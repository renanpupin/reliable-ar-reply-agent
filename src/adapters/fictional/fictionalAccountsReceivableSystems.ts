/**
 * Fictional systems of record for this reference design. Synthetic data only.
 *
 *   - ERP:            INV-1042, $500.00, "Software support", unpaid balance $500.00.
 *   - Document store: the invoice PDF exists.
 *   - Support system: NO evidence that the service was delivered.
 *   - Payment provider: configurable per scenario, including `unknown`.
 *
 * Also includes fake implementations of the write-side systems (mailer,
 * dispute cases) that simply record what they were asked to do.
 */

import type { ReadOnlyToolbox } from "../../ports/readOnlyTools.ts";
import type { DisputeCaseSystem, OutboundMailer } from "../../ports/outboundSystems.ts";
import type { ErpInvoiceRecord, PaymentLookupResult } from "../../core/domain/types.ts";

export const FICTIONAL_CUSTOMER_ACCOUNT_ID = "customer-acme-001";
export const FICTIONAL_CUSTOMER_EMAIL = "ap@acme.example";

export const INVOICE_INV_1042: ErpInvoiceRecord = {
  invoiceNumber: "INV-1042",
  customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
  amountInCents: 50_000,
  currency: "USD",
  lineItemDescription: "Software support",
  unpaidBalanceInCents: 50_000,
  dueDate: "2026-12-31",
};

export function buildFictionalReadOnlyToolbox(options: {
  /** One result per call, so tests can simulate "unknown, unknown, then settled". */
  paymentLookupSequence: readonly PaymentLookupResult[];
  invoicePdfExists?: boolean;
}): ReadOnlyToolbox & { paymentLookupCallCount: () => number } {
  let paymentCalls = 0;
  return {
    erp: {
      findInvoice: (invoiceNumber, customerAccountId) =>
        Promise.resolve(
          invoiceNumber === INVOICE_INV_1042.invoiceNumber &&
            customerAccountId === INVOICE_INV_1042.customerAccountId
            ? INVOICE_INV_1042
            : null,
        ),
    },
    invoiceDocuments: {
      findInvoicePdf: (invoiceNumber) =>
        Promise.resolve(
          (options.invoicePdfExists ?? true) && invoiceNumber === "INV-1042"
            ? {
                invoiceNumber,
                fileName: "INV-1042.pdf",
                documentStoreUri: "docstore://invoices/INV-1042.pdf",
              }
            : null,
        ),
    },
    supportSystem: {
      findServiceDeliveryEvidence: () => Promise.resolve({ kind: "no_delivery_evidence_found" }),
    },
    paymentProvider: {
      lookUpPaymentForInvoice: () => {
        const result =
          options.paymentLookupSequence[
            Math.min(paymentCalls, options.paymentLookupSequence.length - 1)
          ] ?? ({ status: "unknown", providerMessage: "no scenario configured" } as const);
        paymentCalls++;
        return Promise.resolve(result);
      },
    },
    paymentLookupCallCount: () => paymentCalls,
  };
}

export class RecordingOutboundMailer implements OutboundMailer {
  readonly sentEmails: {
    to: string;
    subject: string;
    bodyText: string;
    attachmentUris: readonly string[];
  }[] = [];

  send(email: {
    to: string;
    subject: string;
    bodyText: string;
    attachmentUris: readonly string[];
  }): Promise<void> {
    this.sentEmails.push(email);
    return Promise.resolve();
  }
}

export class RecordingDisputeCaseSystem implements DisputeCaseSystem {
  readonly openedCases: { invoiceNumber: string; summary: string; sourceMessageId: string }[] = [];

  openCase(params: {
    invoiceNumber: string;
    summary: string;
    sourceMessageId: string;
  }): Promise<string> {
    this.openedCases.push(params);
    return Promise.resolve(`DISPUTE-${this.openedCases.length}`);
  }
}
