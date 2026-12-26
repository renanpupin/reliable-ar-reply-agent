/**
 * The invoice lifecycle state machine: allowed transitions happen, everything
 * else is rejected by construction, including late and out-of-order events.
 */

import { SimulatedClock } from "xstate";
import { describe, expect, it } from "vitest";
import { InvoiceLifecycleRegistry } from "../../../src/application/lifecycle/invoiceLifecycleRegistry.ts";
import { handleInboundEmail } from "../../../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../../../src/composition/composeSystem.ts";
import { CORE_EMAIL_DISPUTE, buildCustomerEmail } from "../../support/testFixtures.ts";

const INVOICE = "INV-1042";
const day = (n: number) => new Date(Date.UTC(2026, 11, 26 + n, 12));

function newRegistry(options: { onReviewOverdue?: (invoiceNumber: string) => void } = {}) {
  const clock = new SimulatedClock();
  const registry = new InvoiceLifecycleRegistry({
    clock,
    reviewSlaMilliseconds: 30 * 60_000,
    ...options,
  });
  return { clock, registry };
}

describe("Invoice lifecycle: allowed transitions", () => {
  it("starts awaiting payment and moves to disputed when a dispute opens", () => {
    const { registry } = newRegistry();
    expect(registry.stateOf(INVOICE)).toBe("awaiting_payment");
    expect(registry.send(INVOICE, { type: "DISPUTE_OPENED" })).toBe("applied");
    expect(registry.stateOf(INVOICE)).toBe("disputed");
  });

  it("a payment hold is extended by a later request, never shortened, and expires back to normal", () => {
    const { registry } = newRegistry();
    registry.send(INVOICE, { type: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED", holdUntil: day(3) });
    registry.send(INVOICE, { type: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED", holdUntil: day(1) });
    expect(registry.remindersHeldUntil(INVOICE)).toEqual(day(3));

    expect(registry.send(INVOICE, { type: "HOLD_EXPIRY_CHECKED", now: day(2) })).toBe("rejected");
    expect(registry.send(INVOICE, { type: "HOLD_EXPIRY_CHECKED", now: day(3) })).toBe("applied");
    expect(registry.stateOf(INVOICE)).toBe("awaiting_payment");
  });

  it("a reviewer can resolve a dispute either way", () => {
    const { registry } = newRegistry();
    registry.send(INVOICE, { type: "DISPUTE_OPENED" });
    registry.send(INVOICE, { type: "DISPUTE_RESOLVED", outcome: "customer_must_pay" });
    expect(registry.stateOf(INVOICE)).toBe("awaiting_payment");

    registry.send("INV-2000", { type: "DISPUTE_OPENED" });
    registry.send("INV-2000", { type: "DISPUTE_RESOLVED", outcome: "invoice_cancelled" });
    expect(registry.stateOf("INV-2000")).toBe("cancelled");
  });
});

describe("Invoice lifecycle: invalid and out-of-order transitions are rejected", () => {
  it("a payment hold cannot resume reminders while a dispute is open", () => {
    const { registry } = newRegistry();
    registry.send(INVOICE, { type: "DISPUTE_OPENED" });

    expect(
      registry.send(INVOICE, { type: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED", holdUntil: day(1) }),
    ).toBe("rejected");
    expect(registry.stateOf(INVOICE)).toBe("disputed");
    expect(registry.rejectedTransitions).toEqual([
      {
        invoiceNumber: INVOICE,
        stateAtRejection: "disputed",
        eventType: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED",
      },
    ]);
  });

  it("nothing can happen to a paid invoice: late holds and disputes are rejected", () => {
    const { registry } = newRegistry();
    registry.send(INVOICE, { type: "PAYMENT_CONFIRMED" });

    expect(
      registry.send(INVOICE, { type: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED", holdUntil: day(1) }),
    ).toBe("rejected");
    expect(registry.send(INVOICE, { type: "DISPUTE_OPENED" })).toBe("rejected");
    expect(registry.stateOf(INVOICE)).toBe("paid");
  });

  it("a dispute cannot be resolved if none is open", () => {
    const { registry } = newRegistry();
    expect(registry.send(INVOICE, { type: "DISPUTE_RESOLVED", outcome: "invoice_cancelled" })).toBe(
      "rejected",
    );
  });
});

describe("Invoice lifecycle: review SLA timer", () => {
  it("an unreviewed dispute becomes overdue after the SLA and emits an alert", () => {
    const alerts: string[] = [];
    const { clock, registry } = newRegistry({
      onReviewOverdue: (invoiceNumber) => alerts.push(invoiceNumber),
    });
    registry.send(INVOICE, { type: "DISPUTE_OPENED" });

    clock.increment(29 * 60_000);
    expect(registry.isReviewOverdue(INVOICE)).toBe(false);
    clock.increment(2 * 60_000);
    expect(registry.isReviewOverdue(INVOICE)).toBe(true);
    expect(alerts).toEqual([INVOICE]);
  });

  it("works end to end: the dispute email starts the clock and the alert fires when it runs out", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_DISPUTE), system.dependencies);
    expect(system.lifecycles.stateOf(INVOICE)).toBe("disputed");

    system.lifecycleClock.increment(31 * 60_000);
    expect(system.reviewSlaNotifier.notifiedBreaches.map((breach) => breach.reviewItemId)).toEqual([
      `dispute-${INVOICE}`,
    ]);
  });
});
