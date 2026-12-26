/**
 * OUT-OF-ORDER EVENTS: ordering is decided by the event's own version,
 * never by the order in which it happens to arrive.
 */

import { describe, expect, it } from "vitest";
import { InvoiceEventLedger } from "../../src/core/events/invoiceEventLedger.ts";
import type { PaymentProviderEvent } from "../../src/application/paymentEvents/paymentProviderEventHandler.ts";
import { handlePaymentProviderEvent } from "../../src/application/paymentEvents/paymentProviderEventHandler.ts";
import { FICTIONAL_CUSTOMER_ACCOUNT_ID } from "../../src/adapters/fictional/fictionalAccountsReceivableSystems.ts";
import { handleInboundEmail } from "../../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../../src/composition/composeSystem.ts";
import { CORE_EMAIL_INVOICE_REQUEST, buildCustomerEmail } from "../support/testFixtures.ts";

function paymentEvent(
  eventId: string,
  sequence: number,
  status: PaymentProviderEvent["status"],
  invoiceNumber = "INV-1042",
): PaymentProviderEvent {
  return {
    eventId,
    invoiceNumber,
    customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
    sequence,
    occurredAt: new Date(Date.UTC(2026, 11, 24, 10, sequence)),
    status,
  };
}

function handlerDeps(system: ReturnType<typeof composeFictionalSystem>) {
  return {
    ledger: system.eventLedger,
    orphans: system.orphanQueue,
    erp: system.readOnlyTools.erp,
    actions: system.actions,
    auditLog: system.auditLog,
    now: system.now,
  };
}

describe("Invoice event ledger", () => {
  it("applies newer events, ignores older ones and duplicates", () => {
    const ledger = new InvoiceEventLedger();
    const first = paymentEvent("e1", 1, "pending");
    const second = paymentEvent("e2", 2, "settled");

    expect(ledger.evaluate(second).verdict).toBe("apply");
    ledger.markApplied(second);
    expect(ledger.evaluate(first).verdict).toBe("ignore_stale");
    expect(ledger.evaluate(second).verdict).toBe("ignore_duplicate");
  });
});

describe("Payment provider events arriving out of order", () => {
  it("a late 'pending' event cannot undo a newer 'settled' event", async () => {
    const system = composeFictionalSystem();
    const deps = handlerDeps(system);

    expect(await handlePaymentProviderEvent(paymentEvent("e2", 2, "settled"), deps)).toBe(
      "applied",
    );
    expect(await handlePaymentProviderEvent(paymentEvent("e1", 1, "pending"), deps)).toBe(
      "ignored_stale",
    );

    expect(system.reminders.stateOf("INV-1042").stoppedBecauseInvoicePaid).toBe(true);
    expect(system.auditLog.eventsFor("e1").map((event) => event.type)).toEqual([
      "stale_event_ignored",
    ]);
  });

  it("the same webhook delivered twice is applied once", async () => {
    const system = composeFictionalSystem();
    const deps = handlerDeps(system);
    const settled = paymentEvent("e7", 7, "settled");

    expect(await handlePaymentProviderEvent(settled, deps)).toBe("applied");
    expect(await handlePaymentProviderEvent(settled, deps)).toBe("ignored_duplicate");
  });
});

describe("Customer emails arriving out of order", () => {
  it("an older email that arrives after a newer one is not auto-answered", async () => {
    const system = composeFictionalSystem();
    const newer = buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST, {
      receivedAt: new Date("2026-12-26T12:00:00Z"),
    });
    const older = buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST, {
      threadId: newer.threadId,
      receivedAt: new Date("2026-12-26T09:00:00Z"),
    });

    await handleInboundEmail(newer, system.dependencies);
    const result = await handleInboundEmail(older, system.dependencies);
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(result.arrivedOutOfOrder).toBe(true);
    expect(result.decision.route).toBe("draft_for_human_review");
    expect(result.decision.reasons).toContain(
      "Email arrived out of order: a newer message in this thread was already handled.",
    );
    expect(system.mailer.sentEmails).toHaveLength(1); // Only the reply to the newer email.
  });
});
