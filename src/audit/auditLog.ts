/**
 * Audit log: append-only, structured record of every step.
 *
 * Collections is a regulated, money-moving domain. For every reply we must be
 * able to answer, months later: what did the customer say, what did we know,
 * what did the model propose, what did the rules decide, who approved it, and
 * what exactly was sent. Each event shares the inbound message id as its
 * correlation id, so one query reconstructs the full story.
 */

export type AuditEventType =
  | "email_received"
  | "duplicate_email_ignored"
  | "input_guardrail_checked"
  | "intent_classified"
  | "evidence_collected"
  | "policy_evaluated"
  | "reply_proposed"
  | "output_guardrail_checked"
  | "decision_made"
  | "side_effect_applied"
  | "reply_sent"
  | "reply_blocked_by_kill_switch"
  | "queued_for_human_review"
  | "reviewer_decided"
  | "out_of_order_email_detected"
  | "parked_as_orphan"
  | "stale_event_ignored"
  | "payment_event_applied";

export interface AuditEvent {
  readonly correlationId: string; // The inbound message id.
  readonly type: AuditEventType;
  readonly at: Date;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface AuditLog {
  record(event: AuditEvent): void;
  eventsFor(correlationId: string): readonly AuditEvent[];
}

export class InMemoryAuditLog implements AuditLog {
  private readonly events: AuditEvent[] = [];
  /** Optional live subscriber, e.g. the demo page streaming each step as it happens. */
  private readonly onRecord: ((event: AuditEvent) => void) | undefined;

  constructor(onRecord?: (event: AuditEvent) => void) {
    this.onRecord = onRecord;
  }

  record(event: AuditEvent): void {
    // Frozen copies: an audit log that can be edited after the fact is not an audit log.
    const frozen = Object.freeze({ ...event, details: Object.freeze({ ...event.details }) });
    this.events.push(frozen);
    this.onRecord?.(frozen);
  }

  eventsFor(correlationId: string): readonly AuditEvent[] {
    return this.events.filter((event) => event.correlationId === correlationId);
  }
}
