import { describe, expect, it } from "vitest";
import type { ProposedReply } from "../../../src/core/domain/types.ts";
import type { EvidenceBundle } from "../../../src/core/evidence/evidenceBundle.ts";
import { checkProposedReply } from "../../../src/core/guardrails/outputGuardrails.ts";
import { REFERENCE_CUSTOMER_POLICY, evaluatePolicy } from "../../../src/core/policy/policyRules.ts";

const at = new Date("2026-12-26T12:00:00Z");
const evidence: EvidenceBundle = {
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
      factId: "erp:description",
      kind: "invoice_description",
      value: "Software support",
      source: "erp_system",
      confidence: 1,
      retrievedAt: at,
    },
    {
      factId: "docs:pdf",
      kind: "invoice_pdf_available",
      value: "docstore://invoices/INV-1042.pdf",
      source: "invoice_document_store",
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
  ],
};
const verdict = evaluatePolicy({
  intent: "request_invoice_copy_and_explanation",
  evidence,
  threadState: {
    threadId: "t",
    invoiceNumber: "INV-1042",
    previousPaymentConfirmationRequests: 0,
    disputeCaseOpen: false,
    processedMessageIds: [],
    latestHandledMessageReceivedAt: null,
  },
  policy: REFERENCE_CUSTOMER_POLICY,
});

const correctReply: ProposedReply = {
  subject: "Re: INV-1042",
  bodyText:
    "Hi,\n\nPlease find attached invoice INV-1042. It is for Software support, for a total of 500.00 USD.",
  claims: [
    { sentence: "It is for Software support", citedFactIds: ["erp:description"] },
    { sentence: "a total of 500.00 USD", citedFactIds: ["erp:amount"] },
  ],
  attachmentFactIds: ["docs:pdf"],
  authoredBy: "language_model",
};

describe("Output guardrails tell a correct reply from an unsafe one", () => {
  it("passes a correct, fully grounded reply", () => {
    expect(checkProposedReply(correctReply, evidence, verdict)).toEqual({
      passed: true,
      violations: [],
    });
  });

  it("rejects a claim with no citation", () => {
    const reply = { ...correctReply, claims: [{ sentence: "Due next week", citedFactIds: [] }] };
    expect(checkProposedReply(reply, evidence, verdict).violations).toContainEqual({
      kind: "claim_without_citation",
      sentence: "Due next week",
    });
  });

  it("rejects an attachment that is not a known invoice document", () => {
    const reply = { ...correctReply, attachmentFactIds: ["erp:amount"] };
    expect(checkProposedReply(reply, evidence, verdict).violations).toContainEqual({
      kind: "attachment_not_in_evidence",
      factId: "erp:amount",
    });
  });

  it("rejects an empty body", () => {
    const reply = { ...correctReply, bodyText: " " };
    expect(checkProposedReply(reply, evidence, verdict).passed).toBe(false);
  });
});
