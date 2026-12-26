/**
 * Policy as code means policy is unit-tested like any other code.
 * Each test reads as one business rule from the customer policy.
 */

import { describe, expect, it } from "vitest";
import type { ConversationThreadState } from "../../../src/core/domain/types.ts";
import type { EvidenceBundle } from "../../../src/core/evidence/evidenceBundle.ts";
import { REFERENCE_CUSTOMER_POLICY, evaluatePolicy } from "../../../src/core/policy/policyRules.ts";

const freshThread: ConversationThreadState = {
  threadId: "t",
  invoiceNumber: "INV-1042",
  previousPaymentConfirmationRequests: 0,
  disputeCaseOpen: false,
  processedMessageIds: [],
  latestHandledMessageReceivedAt: null,
};

function evidenceWith(paymentStatus?: string): EvidenceBundle {
  const at = new Date("2026-12-26T12:00:00Z");
  return {
    invoiceNumber: "INV-1042",
    missingEvidence: [],
    facts: [
      {
        factId: "erp:amount",
        kind: "invoice_amount",
        value: "500.00 USD",
        source: "erp_system",
        confidence: 1,
        retrievedAt: at,
      },
      {
        factId: "support:delivery",
        kind: "service_delivery_evidence",
        value: "no_delivery_evidence_found",
        source: "support_system",
        confidence: 1,
        retrievedAt: at,
      },
      ...(paymentStatus
        ? [
            {
              factId: "pay:status",
              kind: "payment_status" as const,
              value: paymentStatus,
              source: "payment_provider" as const,
              confidence: 1,
              retrievedAt: at,
            },
          ]
        : []),
    ],
  };
}

const evaluate = (
  intent: Parameters<typeof evaluatePolicy>[0]["intent"],
  evidence = evidenceWith(),
  threadState = freshThread,
) => evaluatePolicy({ intent, evidence, threadState, policy: REFERENCE_CUSTOMER_POLICY });

describe("Customer policy rules", () => {
  it("invoice copies and factual explanations are allowed automatically", () => {
    expect(evaluate("request_invoice_copy_and_explanation").autoSendPermittedByPolicy).toBe(true);
  });

  it("disputes require approval", () => {
    expect(evaluate("dispute_invoice").autoSendPermittedByPolicy).toBe(false);
  });

  it("discounts require approval", () => {
    expect(evaluate("request_discount_or_waiver").autoSendPermittedByPolicy).toBe(false);
  });

  it("reminders must stop while a dispute is open", () => {
    expect(evaluate("dispute_invoice").mandatorySideEffects.map((e) => e.kind)).toContain(
      "pause_reminders_while_dispute_open",
    );
  });

  it("without delivery evidence, a reply may never claim the service was delivered", () => {
    expect(evaluate("request_invoice_copy_and_explanation").forbiddenTopics).toContain(
      "claims_service_was_delivered",
    );
  });

  it("an UNKNOWN payment status never allows saying the payment was received, nor that it was not", () => {
    const verdict = evaluate("ask_payment_confirmation", evidenceWith("unknown"));
    expect(verdict.forbiddenTopics).toEqual(
      expect.arrayContaining(["claims_payment_was_received", "claims_customer_did_not_pay"]),
    );
    expect(verdict.responseKind).toBe("payment_pending_request_proof_of_payment");
  });

  it("a confirmed settlement is the only case where 'payment received' is allowed", () => {
    const verdict = evaluate(
      "ask_payment_confirmation",
      evidenceWith("confirmed_settled 500.00 USD on 2026-12-24"),
    );
    expect(verdict.forbiddenTopics).not.toContain("claims_payment_was_received");
    expect(verdict.mandatorySideEffects.map((e) => e.kind)).toEqual([
      "stop_reminders_invoice_paid",
    ]);
  });

  it("unknown intents are never answered automatically", () => {
    expect(evaluate("unknown_or_other").autoSendPermittedByPolicy).toBe(false);
  });
});
