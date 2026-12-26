/**
 * Invoice event ledger: protection against OUT-OF-ORDER events.
 *
 * In a distributed system, events do not arrive in the order they happened.
 * A payment provider can deliver "pending" AFTER "settled" (retries, parallel
 * webhook workers, network delays). If we simply applied events as they come,
 * an older "pending" would overwrite a newer "settled" and reminders would
 * start chasing a customer who already paid.
 *
 * The fix is simple and standard: every event carries a per-invoice, monotonic
 * `sequence` issued by its source (with `occurredAt` as the tie-breaker). The
 * ledger remembers the newest event applied per invoice and only applies
 * events that are strictly newer. Older ones are recorded as stale and ignored.
 *
 * Rule: ordering is decided by the event's own version, never by arrival time.
 */

export interface VersionedInvoiceEvent {
  readonly eventId: string;
  readonly invoiceNumber: string;
  /** Monotonic per invoice, issued by the source system. Higher = newer. */
  readonly sequence: number;
  /** When it happened at the source. Used only to break sequence ties. */
  readonly occurredAt: Date;
}

export type LedgerDecision =
  | { readonly verdict: "apply" }
  | { readonly verdict: "ignore_duplicate" }
  | { readonly verdict: "ignore_stale"; readonly newestAppliedSequence: number };

export class InvoiceEventLedger {
  private readonly newestAppliedByInvoice = new Map<string, VersionedInvoiceEvent>();
  private readonly seenEventIds = new Set<string>();

  /** Decides whether an event may change state. Call `markApplied` after applying it. */
  evaluate(event: VersionedInvoiceEvent): LedgerDecision {
    if (this.seenEventIds.has(event.eventId)) return { verdict: "ignore_duplicate" };
    const newest = this.newestAppliedByInvoice.get(event.invoiceNumber);
    if (newest && !isStrictlyNewer(event, newest)) {
      return { verdict: "ignore_stale", newestAppliedSequence: newest.sequence };
    }
    return { verdict: "apply" };
  }

  markApplied(event: VersionedInvoiceEvent): void {
    this.seenEventIds.add(event.eventId);
    this.newestAppliedByInvoice.set(event.invoiceNumber, event);
  }

  markSeen(event: VersionedInvoiceEvent): void {
    this.seenEventIds.add(event.eventId);
  }
}

function isStrictlyNewer(candidate: VersionedInvoiceEvent, newest: VersionedInvoiceEvent): boolean {
  if (candidate.sequence !== newest.sequence) return candidate.sequence > newest.sequence;
  return candidate.occurredAt.getTime() > newest.occurredAt.getTime();
}
