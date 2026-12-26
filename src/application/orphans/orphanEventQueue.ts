/**
 * Orphan event queue: events we cannot link to any known invoice.
 *
 * Examples: a customer email that names no invoice and has no thread history,
 * an email citing "INV-9999" that does not exist in the ERP, or a payment
 * provider event for an invoice we have never issued.
 *
 * Rules:
 *   - An orphan is NEVER answered automatically: we have no facts to stand on.
 *   - It is parked here, not dropped. Data often arrives late (the ERP sync
 *     runs every few minutes, a new invoice is created after the email).
 *   - A reconciliation job retries matching on a schedule.
 *   - After a fixed number of attempts, a human gets it in the review queue.
 *
 * The rules above are a small state machine (orphanLifecycleMachine.ts).
 */

import { initialTransition, transition } from "xstate";
import { orphanLifecycleMachine } from "../../core/lifecycle/orphanLifecycleMachine.ts";

export type OrphanSource = "inbound_email" | "payment_provider_event";

export interface OrphanEvent {
  readonly orphanId: string;
  readonly source: OrphanSource;
  readonly customerAccountId: string | null;
  /** The invoice reference we were given, if any (it may not exist). */
  readonly claimedInvoiceNumber: string | null;
  readonly reason: string;
  readonly parkedAt: Date;
  readonly matchingAttempts: number;
}

export type ReconciliationOutcome =
  | { readonly kind: "matched"; readonly orphan: OrphanEvent; readonly invoiceNumber: string }
  | { readonly kind: "still_unmatched"; readonly orphan: OrphanEvent }
  | { readonly kind: "escalated_to_human"; readonly orphan: OrphanEvent };

/** Tries to find the invoice an orphan belongs to. Real versions query the ERP and payment references. */
export type OrphanMatcher = (orphan: OrphanEvent) => Promise<string | null>;

export const MAX_ORPHAN_MATCHING_ATTEMPTS = 3;

type OrphanSnapshot = ReturnType<typeof initialTransition<typeof orphanLifecycleMachine>>[0];

export class OrphanEventQueue {
  private readonly parked = new Map<string, { orphan: OrphanEvent; lifecycle: OrphanSnapshot }>();
  private readonly maxAttempts: number;

  constructor(maxAttempts = MAX_ORPHAN_MATCHING_ATTEMPTS) {
    this.maxAttempts = maxAttempts;
  }

  park(orphan: Omit<OrphanEvent, "matchingAttempts">): void {
    if (this.parked.has(orphan.orphanId)) return; // Idempotent: parking twice is harmless.
    const [lifecycle] = initialTransition(orphanLifecycleMachine, {
      maxAttempts: this.maxAttempts,
    });
    this.parked.set(orphan.orphanId, { orphan: { ...orphan, matchingAttempts: 0 }, lifecycle });
  }

  pending(): readonly OrphanEvent[] {
    return [...this.parked.values()].map(({ orphan }) => orphan);
  }

  /**
   * One reconciliation pass (run by a scheduled job). Each orphan moves through
   * its small state machine: matched orphans leave the queue and are returned
   * so the caller can re-process them through the normal pipeline; orphans that
   * reach the attempt limit leave the queue for a human.
   */
  async reconcile(matcher: OrphanMatcher): Promise<ReconciliationOutcome[]> {
    const outcomes: ReconciliationOutcome[] = [];
    for (const [orphanId, entry] of [...this.parked.entries()]) {
      const invoiceNumber = await matcher(entry.orphan);
      const [next] = transition(orphanLifecycleMachine, entry.lifecycle, {
        type: invoiceNumber ? "MATCH_FOUND" : "MATCH_ATTEMPT_FAILED",
      });
      const orphan = { ...entry.orphan, matchingAttempts: next.context.matchingAttempts };

      if (next.value === "matched" && invoiceNumber) {
        this.parked.delete(orphanId);
        outcomes.push({ kind: "matched", orphan, invoiceNumber });
      } else if (next.value === "escalated_to_human") {
        this.parked.delete(orphanId);
        outcomes.push({ kind: "escalated_to_human", orphan });
      } else {
        this.parked.set(orphanId, { orphan, lifecycle: next });
        outcomes.push({ kind: "still_unmatched", orphan });
      }
    }
    return outcomes;
  }
}
