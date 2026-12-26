/**
 * ORPHAN EVENTS: events that cannot be linked to any known invoice are never
 * answered automatically. They are parked, retried, and escalated to a human.
 */

import { describe, expect, it } from "vitest";
import type { PaymentProviderEvent } from "../../src/application/paymentEvents/paymentProviderEventHandler.ts";
import { handlePaymentProviderEvent } from "../../src/application/paymentEvents/paymentProviderEventHandler.ts";
import {
  MAX_ORPHAN_MATCHING_ATTEMPTS,
  OrphanEventQueue,
} from "../../src/application/orphans/orphanEventQueue.ts";
import { FICTIONAL_CUSTOMER_ACCOUNT_ID } from "../../src/adapters/fictional/fictionalAccountsReceivableSystems.ts";
import { handleInboundEmail } from "../../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../../src/composition/composeSystem.ts";
import { buildCustomerEmail } from "../support/testFixtures.ts";

const parkedAt = new Date("2026-12-26T12:00:00Z");

describe("Orphan emails", () => {
  it("an email citing an invoice that does not exist is parked, not answered", async () => {
    const system = composeFictionalSystem();
    const result = await handleInboundEmail(
      buildCustomerEmail("Could you send me the invoice INV-9999 and explain what it's for?", {
        subject: "Invoice",
      }),
      system.dependencies,
    );
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(result.parkedAsOrphan).toBe(true);
    expect(system.mailer.sentEmails).toHaveLength(0);
    expect(system.orphanQueue.pending().map((orphan) => orphan.claimedInvoiceNumber)).toEqual([
      "INV-9999",
    ]);
  });

  it("an email with no invoice reference and no thread history is parked", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(
      buildCustomerEmail("Hello, I have a question about my bill.", { subject: "Question" }),
      system.dependencies,
    );
    expect(system.orphanQueue.pending()).toHaveLength(1);
  });
});

describe("Orphan payment events", () => {
  it("a payment for an unknown invoice changes nothing and is parked", async () => {
    const system = composeFictionalSystem();
    const event: PaymentProviderEvent = {
      eventId: "pay-unknown-1",
      invoiceNumber: "INV-7777",
      customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
      sequence: 1,
      occurredAt: parkedAt,
      status: "settled",
    };
    const outcome = await handlePaymentProviderEvent(event, {
      ledger: system.eventLedger,
      orphans: system.orphanQueue,
      erp: system.readOnlyTools.erp,
      actions: system.actions,
      auditLog: system.auditLog,
      now: system.now,
    });

    expect(outcome).toBe("parked_as_orphan");
    expect(system.reminders.stateOf("INV-7777").stoppedBecauseInvoicePaid).toBe(false);
  });
});

describe("Orphan reconciliation", () => {
  const orphan = {
    orphanId: "o1",
    source: "inbound_email" as const,
    customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
    claimedInvoiceNumber: null,
    reason: "No invoice reference.",
    parkedAt,
  };

  it("a later match releases the orphan for normal processing", async () => {
    const queue = new OrphanEventQueue();
    queue.park(orphan);
    const outcomes = await queue.reconcile(() => Promise.resolve("INV-1042"));

    expect(outcomes).toEqual([
      { kind: "matched", orphan: { ...orphan, matchingAttempts: 0 }, invoiceNumber: "INV-1042" },
    ]);
    expect(queue.pending()).toHaveLength(0);
  });

  it("after the attempt limit, the orphan is escalated to a human", async () => {
    const queue = new OrphanEventQueue();
    queue.park(orphan);
    const noMatch = () => Promise.resolve(null);

    for (let attempt = 1; attempt < MAX_ORPHAN_MATCHING_ATTEMPTS; attempt++) {
      expect((await queue.reconcile(noMatch))[0]?.kind).toBe("still_unmatched");
    }
    expect((await queue.reconcile(noMatch))[0]?.kind).toBe("escalated_to_human");
    expect(queue.pending()).toHaveLength(0);
  });
});
