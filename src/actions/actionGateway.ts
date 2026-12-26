/**
 * Action gateway: the ONLY code path that changes anything in the world.
 *
 * Sending an email, pausing reminders, opening a dispute case: all of it goes
 * through this single class. That gives us, in one place:
 *
 *   - Idempotency: every action has a key derived from the inbound message id.
 *     If the same email is delivered twice (webhooks retry, workers crash and
 *     restart), the customer still gets exactly one reply.
 *   - Kill switch: checked right before any automatic send.
 *   - Outbox: actions are written to an outbox first and dispatched after. In
 *     production the outbox row is committed in the same transaction as the
 *     decision, so a crash can never leave "decided but not sent" or
 *     "sent but not recorded".
 *   - Audit: every action, sent or blocked, is recorded.
 *
 * The agent (model + tools) has no reference to this class. Only the pipeline does.
 */

import type { ProposedReply, SideEffect } from "../domain/types.ts";
import { assertNever } from "../domain/types.ts";
import type { AuditLog } from "../audit/auditLog.ts";
import type { KillSwitch } from "./killSwitch.ts";
import type { ReminderScheduler } from "./reminderScheduler.ts";

export interface OutboundMailer {
  send(params: {
    to: string;
    subject: string;
    bodyText: string;
    attachmentUris: readonly string[];
  }): Promise<void>;
}

export interface DisputeCaseSystem {
  openCase(params: {
    invoiceNumber: string;
    summary: string;
    sourceMessageId: string;
  }): Promise<string>;
}

export type OutboxEntryStatus = "pending" | "dispatched" | "blocked_by_kill_switch";

export interface OutboxEntry {
  readonly idempotencyKey: string;
  readonly description: string;
  status: OutboxEntryStatus;
}

export interface ActionGatewayDependencies {
  readonly mailer: OutboundMailer;
  readonly reminders: ReminderScheduler;
  readonly disputeCases: DisputeCaseSystem;
  readonly killSwitch: KillSwitch;
  readonly auditLog: AuditLog;
  readonly now: () => Date;
}

export type SendOrigin = "automatic" | "human_approved" | "pre_approved_template";

export class ActionGateway {
  private readonly completedIdempotencyKeys = new Set<string>();
  private readonly outbox: OutboxEntry[] = [];

  private readonly dependencies: ActionGatewayDependencies;

  constructor(dependencies: ActionGatewayDependencies) {
    this.dependencies = dependencies;
  }

  async applySideEffect(effect: SideEffect, sourceMessageId: string): Promise<void> {
    const key = `${sourceMessageId}:${effect.kind}`;
    if (this.alreadyDone(key)) return;
    const entry = this.writeToOutbox(key, `side effect ${effect.kind} on ${effect.invoiceNumber}`);

    const { reminders, disputeCases } = this.dependencies;
    switch (effect.kind) {
      case "pause_reminders_while_dispute_open":
        reminders.pauseWhileDisputeOpen(effect.invoiceNumber);
        break;
      case "hold_reminders_for_days": {
        const until = new Date(
          this.dependencies.now().getTime() + effect.days * 24 * 60 * 60 * 1000,
        );
        reminders.holdUntil(effect.invoiceNumber, until);
        break;
      }
      case "stop_reminders_invoice_paid":
        reminders.stopBecausePaid(effect.invoiceNumber);
        break;
      case "open_dispute_case":
        await disputeCases.openCase({
          invoiceNumber: effect.invoiceNumber,
          summary: effect.summary,
          sourceMessageId,
        });
        break;
      default:
        assertNever(effect, "ActionGateway.applySideEffect");
    }

    this.markDispatched(entry, key);
    this.audit(sourceMessageId, "side_effect_applied", { effect });
  }

  /**
   * Sends a reply. While the kill switch is engaged, only replies a human has
   * approved may leave. Automatic replies AND pre-approved templates are held,
   * because "stop everything automatic" must mean exactly that.
   */
  async sendReply(params: {
    reply: ProposedReply;
    to: string;
    sourceMessageId: string;
    origin: SendOrigin;
    attachmentUris: readonly string[];
  }): Promise<"sent" | "duplicate_skipped" | "blocked_by_kill_switch"> {
    const key = `${params.sourceMessageId}:reply:${params.origin}`;
    if (this.alreadyDone(key)) return "duplicate_skipped";
    const entry = this.writeToOutbox(key, `reply (${params.origin}) to ${params.to}`);

    if (params.origin !== "human_approved" && this.dependencies.killSwitch.isEngaged()) {
      entry.status = "blocked_by_kill_switch";
      this.audit(params.sourceMessageId, "reply_blocked_by_kill_switch", { origin: params.origin });
      return "blocked_by_kill_switch";
    }

    await this.dependencies.mailer.send({
      to: params.to,
      subject: params.reply.subject,
      bodyText: params.reply.bodyText,
      attachmentUris: params.attachmentUris,
    });
    this.markDispatched(entry, key);
    this.audit(params.sourceMessageId, "reply_sent", {
      origin: params.origin,
      authoredBy: params.reply.authoredBy,
      bodyText: params.reply.bodyText,
    });
    return "sent";
  }

  outboxSnapshot(): readonly OutboxEntry[] {
    return this.outbox.map((entry) => ({ ...entry }));
  }

  private alreadyDone(idempotencyKey: string): boolean {
    return this.completedIdempotencyKeys.has(idempotencyKey);
  }

  private writeToOutbox(idempotencyKey: string, description: string): OutboxEntry {
    const entry: OutboxEntry = { idempotencyKey, description, status: "pending" };
    this.outbox.push(entry);
    return entry;
  }

  private markDispatched(entry: OutboxEntry, idempotencyKey: string): void {
    entry.status = "dispatched";
    this.completedIdempotencyKeys.add(idempotencyKey);
  }

  private audit(
    correlationId: string,
    type: "side_effect_applied" | "reply_sent" | "reply_blocked_by_kill_switch",
    details: Record<string, unknown>,
  ): void {
    this.dependencies.auditLog.record({
      correlationId,
      type,
      at: this.dependencies.now(),
      details,
    });
  }
}
