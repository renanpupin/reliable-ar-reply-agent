/**
 * Payment provider webhook handler: where out-of-order and orphan protection
 * meet a real event stream.
 *
 * For every incoming payment event:
 *   1. Orphan check:   unknown invoice -> park it, change nothing.
 *   2. Order check:    duplicate or older than what we already applied -> ignore,
 *                      record it in the audit log.
 *   3. Apply:          only a newer event may change state, and only through the
 *                      action gateway (idempotent, audited).
 */

import type { ActionGateway } from "../actions/actionGateway.ts";
import type { ErpInvoiceLookupTool } from "../../ports/readOnlyTools.ts";
import type { AuditLog } from "../../ports/auditLog.ts";
import type {
  InvoiceEventLedger,
  VersionedInvoiceEvent,
} from "../../core/events/invoiceEventLedger.ts";
import type { OrphanEventQueue } from "../orphans/orphanEventQueue.ts";

export interface PaymentProviderEvent extends VersionedInvoiceEvent {
  readonly customerAccountId: string;
  readonly status: "pending" | "settled" | "failed";
}

export type PaymentEventOutcome =
  "applied" | "ignored_duplicate" | "ignored_stale" | "parked_as_orphan";

export async function handlePaymentProviderEvent(
  event: PaymentProviderEvent,
  deps: {
    ledger: InvoiceEventLedger;
    orphans: OrphanEventQueue;
    erp: ErpInvoiceLookupTool;
    actions: ActionGateway;
    auditLog: AuditLog;
    now: () => Date;
  },
): Promise<PaymentEventOutcome> {
  const audit = (
    type: "parked_as_orphan" | "stale_event_ignored" | "payment_event_applied",
    details: Record<string, unknown>,
  ): void => {
    deps.auditLog.record({ correlationId: event.eventId, type, at: deps.now(), details });
  };

  // 1. Orphan: we never act on a payment for an invoice we cannot find.
  const invoice = await deps.erp.findInvoice(event.invoiceNumber, event.customerAccountId);
  if (!invoice) {
    deps.orphans.park({
      orphanId: event.eventId,
      source: "payment_provider_event",
      customerAccountId: event.customerAccountId,
      claimedInvoiceNumber: event.invoiceNumber,
      reason: "Payment event for an invoice not found in the ERP.",
      parkedAt: deps.now(),
    });
    audit("parked_as_orphan", { invoiceNumber: event.invoiceNumber });
    return "parked_as_orphan";
  }

  // 2. Ordering: only strictly newer events may change state.
  const decision = deps.ledger.evaluate(event);
  if (decision.verdict === "ignore_duplicate") return "ignored_duplicate";
  if (decision.verdict === "ignore_stale") {
    deps.ledger.markSeen(event);
    audit("stale_event_ignored", {
      invoiceNumber: event.invoiceNumber,
      staleSequence: event.sequence,
      newestAppliedSequence: decision.newestAppliedSequence,
      status: event.status,
    });
    return "ignored_stale";
  }

  // 3. Apply through the single action gateway.
  if (event.status === "settled") {
    await deps.actions.applySideEffect(
      { kind: "stop_reminders_invoice_paid", invoiceNumber: event.invoiceNumber },
      event.eventId,
    );
  }
  deps.ledger.markApplied(event);
  audit("payment_event_applied", {
    invoiceNumber: event.invoiceNumber,
    sequence: event.sequence,
    status: event.status,
  });
  return "applied";
}
