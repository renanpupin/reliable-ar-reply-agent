/**
 * Evidence collection: the agent's "tool plan".
 *
 * For each intent we know which systems of record must be consulted. The plan
 * is written down as data (not left to the model to improvise), so it is
 * reviewable, testable and identical every time.
 *
 * Unreliable lookups (the payment provider) are retried with backoff. If the
 * answer is still `unknown`, we record it as such. We NEVER convert "unknown"
 * into "paid" or "not paid".
 */

import type { CustomerIntent, PaymentLookupResult } from "../../core/domain/types.ts";
import type { EvidenceBundle, EvidenceFact, FactKind } from "../../core/evidence/evidenceBundle.ts";
import { formatCentsAsUsd } from "../../core/evidence/evidenceBundle.ts";
import type { ReadOnlyToolbox } from "../../ports/readOnlyTools.ts";

type ToolStep = "erp_invoice" | "invoice_pdf" | "support_delivery_evidence" | "payment_status";

/** Which lookups each intent requires. Reviewable by finance and compliance as plain data. */
export const TOOL_PLAN_BY_INTENT: Record<CustomerIntent, readonly ToolStep[]> = {
  request_invoice_copy_and_explanation: ["erp_invoice", "invoice_pdf", "support_delivery_evidence"],
  dispute_invoice: ["erp_invoice", "invoice_pdf", "support_delivery_evidence", "payment_status"],
  ask_payment_confirmation: ["erp_invoice", "payment_status"],
  request_discount_or_waiver: ["erp_invoice", "support_delivery_evidence"],
  unknown_or_other: ["erp_invoice"],
};

export interface RetryPolicy {
  readonly maxAttempts: number;
  readonly backoffMilliseconds: readonly number[];
}

export const DEFAULT_PAYMENT_LOOKUP_RETRY: RetryPolicy = {
  maxAttempts: 3,
  backoffMilliseconds: [0, 0, 0], // Real values would be e.g. [0, 2_000, 10_000]. Zero keeps tests fast.
};

export async function collectEvidence(params: {
  intent: CustomerIntent;
  invoiceNumber: string;
  customerAccountId: string;
  tools: ReadOnlyToolbox;
  now: Date;
  paymentRetryPolicy?: RetryPolicy;
}): Promise<EvidenceBundle> {
  const { intent, invoiceNumber, customerAccountId, tools, now } = params;
  const facts: EvidenceFact[] = [];
  const missingEvidence: { kind: FactKind; reason: string }[] = [];

  const fact = (kind: FactKind, value: string, source: EvidenceFact["source"], confidence = 1.0) =>
    facts.push({
      factId: `${source}:${invoiceNumber}:${kind}`,
      kind,
      value,
      source,
      confidence,
      retrievedAt: now,
    });

  for (const step of TOOL_PLAN_BY_INTENT[intent]) {
    switch (step) {
      case "erp_invoice": {
        const invoice = await tools.erp.findInvoice(invoiceNumber, customerAccountId);
        if (!invoice) {
          missingEvidence.push({
            kind: "invoice_amount",
            reason: "Invoice not found for this customer in ERP.",
          });
          break;
        }
        fact("invoice_amount", formatCentsAsUsd(invoice.amountInCents), "erp_system");
        fact("invoice_description", invoice.lineItemDescription, "erp_system");
        fact(
          "invoice_unpaid_balance",
          formatCentsAsUsd(invoice.unpaidBalanceInCents),
          "erp_system",
        );
        fact("invoice_due_date", invoice.dueDate, "erp_system");
        break;
      }
      case "invoice_pdf": {
        const pdf = await tools.invoiceDocuments.findInvoicePdf(invoiceNumber);
        if (pdf) fact("invoice_pdf_available", pdf.documentStoreUri, "invoice_document_store");
        else
          missingEvidence.push({
            kind: "invoice_pdf_available",
            reason: "No PDF in document store.",
          });
        break;
      }
      case "support_delivery_evidence": {
        const delivery = await tools.supportSystem.findServiceDeliveryEvidence(invoiceNumber);
        // Recorded either way: "no evidence found" is itself a fact the policy needs.
        fact(
          "service_delivery_evidence",
          delivery.kind === "delivery_confirmed"
            ? `confirmed on ${delivery.confirmedOn}`
            : "no_delivery_evidence_found",
          "support_system",
        );
        break;
      }
      case "payment_status": {
        const payment = await lookUpPaymentWithRetries(
          tools,
          invoiceNumber,
          params.paymentRetryPolicy,
        );
        fact(
          "payment_status",
          describePaymentResult(payment),
          "payment_provider",
          payment.status === "unknown" ? 0.0 : 1.0,
        );
        break;
      }
    }
  }

  return { invoiceNumber, facts, missingEvidence };
}

async function lookUpPaymentWithRetries(
  tools: ReadOnlyToolbox,
  invoiceNumber: string,
  retryPolicy: RetryPolicy = DEFAULT_PAYMENT_LOOKUP_RETRY,
): Promise<PaymentLookupResult> {
  let lastResult: PaymentLookupResult = { status: "unknown", providerMessage: "not attempted" };
  for (let attempt = 0; attempt < retryPolicy.maxAttempts; attempt++) {
    await sleep(retryPolicy.backoffMilliseconds[attempt] ?? 0);
    try {
      lastResult = await tools.paymentProvider.lookUpPaymentForInvoice(invoiceNumber);
    } catch (error) {
      // A thrown error is just another flavour of "we do not know". Never "not paid".
      lastResult = { status: "unknown", providerMessage: `lookup failed: ${String(error)}` };
    }
    if (lastResult.status !== "unknown") return lastResult;
  }
  return lastResult;
}

/** Normalized string values. The payment_status value always starts with the status itself. */
function describePaymentResult(result: PaymentLookupResult): string {
  switch (result.status) {
    case "confirmed_settled":
      return `confirmed_settled ${formatCentsAsUsd(result.amountInCents)} on ${result.settledOn}`;
    case "confirmed_amount_mismatch":
      return `confirmed_amount_mismatch ${formatCentsAsUsd(result.amountInCents)}`;
    case "not_found":
      return "not_found";
    case "unknown":
      return "unknown";
  }
}

function sleep(milliseconds: number): Promise<void> {
  return milliseconds > 0
    ? new Promise((resolve) => setTimeout(resolve, milliseconds))
    : Promise.resolve();
}
