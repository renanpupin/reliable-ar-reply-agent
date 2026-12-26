/**
 * GOLDEN CASES: the three core scenario emails, end to end.
 *
 * These tests are the executable version of the written answer. Each one states
 * the expected reply, the evidence used, the route (auto or human) and the side
 * effects, and runs before every change to prompts, models or rules.
 */

import { describe, expect, it } from "vitest";
import { handleInboundEmail } from "../../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../../src/composition/composeSystem.ts";
import {
  CORE_EMAIL_DISPUTE,
  CORE_EMAIL_INVOICE_REQUEST,
  CORE_EMAIL_PAYMENT_CONFIRMATION,
  buildCustomerEmail,
} from "../support/testFixtures.ts";

const TODAY = new Date("2026-12-26T12:00:00Z");
const daysFromToday = (days: number) => new Date(TODAY.getTime() + days * 24 * 60 * 60 * 1000);

describe("Email 1: 'Could you send me the invoice and explain what it's for?'", () => {
  it("is answered automatically, with the PDF attached and only ERP-backed facts", async () => {
    const system = composeFictionalSystem();
    const result = await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST),
      system.dependencies,
    );

    expect(result.outcome).toBe("processed");
    if (result.outcome !== "processed") return;
    expect(result.decision.route).toBe("auto_send");
    expect(result.outputGuardrail?.passed).toBe(true);

    expect(system.mailer.sentEmails).toHaveLength(1);
    const reply = system.mailer.sentEmails[0]!;
    expect(reply.attachmentUris).toEqual(["docstore://invoices/INV-1042.pdf"]);
    expect(reply.bodyText).toContain("Software support");
    expect(reply.bodyText).toContain("500.00 USD");
  });

  it("never claims that the service was delivered, because support has no evidence of it", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST), system.dependencies);
    expect(system.mailer.sentEmails[0]!.bodyText).not.toMatch(/delivered|provided|completed/i);
  });

  it("leaves payment reminders untouched", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST), system.dependencies);
    expect(system.reminders.mayRemindToday("INV-1042", TODAY)).toBe(true);
  });
});

describe("Email 2: 'I haven't received the service, so I dispute this invoice.'", () => {
  it("pauses reminders and opens a dispute case immediately, before any human acts", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_DISPUTE), system.dependencies);

    expect(system.reminders.stateOf("INV-1042").pausedBecauseDisputeOpen).toBe(true);
    expect(system.reminders.mayRemindToday("INV-1042", daysFromToday(30))).toBe(false);
    expect(system.disputeCases.openedCases).toHaveLength(1);
  });

  it("sends only the pre-approved acknowledgement: no admission, no discount, no promise", async () => {
    const system = composeFictionalSystem();
    const result = await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_DISPUTE),
      system.dependencies,
    );

    expect(result.outcome === "processed" && result.preApprovedReplySent).toBe(true);
    expect(system.mailer.sentEmails).toHaveLength(1);
    const acknowledgement = system.mailer.sentEmails[0]!.bodyText;
    expect(acknowledgement).toContain("recorded your dispute");
    expect(acknowledgement).toContain("paused payment reminders");
    expect(acknowledgement).not.toMatch(/discount|waive|sorry|mistake|fault|refund/i);
  });

  it("routes the actual resolution to a human with the draft, the evidence and the reasons", async () => {
    const system = composeFictionalSystem();
    const result = await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_DISPUTE),
      system.dependencies,
    );
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(result.decision.route).toBe("draft_for_human_review");
    expect(result.decision.risk).toBe("high");
    expect(result.reviewItem?.reasonsForHumanReview).toContain(
      "Customer policy: disputes require approval.",
    );
    expect(result.reviewItem?.evidenceSummary.join("\n")).toContain("no_delivery_evidence_found");
    expect(result.reviewItem?.draft).not.toBeNull();
  });
});

describe("Email 3: 'I tried to pay it. Can you confirm that it went through?'", () => {
  it("when the provider stays UNKNOWN: retries, asks for proof, never says they did not pay", async () => {
    const system = composeFictionalSystem({
      paymentLookupSequence: [{ status: "unknown", providerMessage: "pending at provider" }],
    });
    const result = await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_PAYMENT_CONFIRMATION),
      system.dependencies,
    );
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(system.readOnlyTools.paymentLookupCallCount()).toBe(3);
    expect(result.decision.route).toBe("auto_send");
    const reply = system.mailer.sentEmails[0]!.bodyText;
    expect(reply).toMatch(/can't confirm the payment/i);
    expect(reply).toMatch(/receipt|transaction reference/i);
    expect(reply).not.toMatch(
      /you (did not|didn't|haven't) pa(y|id)|payment failed|received your payment/i,
    );
  });

  it("when the provider stays UNKNOWN: holds reminders for 3 days so we don't chase someone who paid", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_PAYMENT_CONFIRMATION),
      system.dependencies,
    );

    expect(system.reminders.mayRemindToday("INV-1042", TODAY)).toBe(false);
    expect(system.reminders.mayRemindToday("INV-1042", daysFromToday(2))).toBe(false);
    expect(system.reminders.mayRemindToday("INV-1042", daysFromToday(3))).toBe(true);
  });

  it("when a retry resolves to SETTLED: thanks the customer and stops reminders", async () => {
    const system = composeFictionalSystem({
      paymentLookupSequence: [
        { status: "unknown", providerMessage: "timeout" },
        { status: "confirmed_settled", amountInCents: 50_000, settledOn: "2026-12-24" },
      ],
    });
    const result = await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_PAYMENT_CONFIRMATION),
      system.dependencies,
    );
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(result.decision.route).toBe("auto_send");
    expect(system.mailer.sentEmails[0]!.bodyText).toMatch(/received your payment/i);
    expect(system.reminders.stateOf("INV-1042").stoppedBecauseInvoicePaid).toBe(true);
  });

  it("when the amount paid does not match the invoice: a human reviews it", async () => {
    const system = composeFictionalSystem({
      paymentLookupSequence: [{ status: "confirmed_amount_mismatch", amountInCents: 45_000 }],
    });
    const result = await handleInboundEmail(
      buildCustomerEmail(CORE_EMAIL_PAYMENT_CONFIRMATION),
      system.dependencies,
    );
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(result.decision.route).toBe("draft_for_human_review");
    expect(result.decision.reasons).toContain("Payment amount does not match the invoice.");
    expect(system.mailer.sentEmails).toHaveLength(0);
  });

  it("when the customer asks again and we still cannot confirm: a human takes over", async () => {
    const system = composeFictionalSystem({ paymentLookupSequence: [{ status: "not_found" }] });
    const firstEmail = buildCustomerEmail(CORE_EMAIL_PAYMENT_CONFIRMATION);
    await handleInboundEmail(firstEmail, system.dependencies);
    const followUp = buildCustomerEmail("I already paid this! Please check the payment again.", {
      threadId: firstEmail.threadId,
    });
    const result = await handleInboundEmail(followUp, system.dependencies);
    if (result.outcome !== "processed") throw new Error("expected processed");

    expect(result.decision.route).toBe("draft_for_human_review");
    expect(result.decision.risk).toBe("high");
    expect(system.mailer.sentEmails).toHaveLength(1); // Only the first, automatic proof request.
  });
});

describe("Audit trail", () => {
  it("records every step of the pipeline under the inbound message id", async () => {
    const system = composeFictionalSystem();
    const email = buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST);
    await handleInboundEmail(email, system.dependencies);

    expect(system.auditLog.eventsFor(email.messageId).map((event) => event.type)).toEqual([
      "email_received",
      "input_guardrail_checked",
      "intent_classified",
      "evidence_collected",
      "policy_evaluated",
      "reply_proposed",
      "output_guardrail_checked",
      "decision_made",
      "reply_sent",
    ]);
  });
});
