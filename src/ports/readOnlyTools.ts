/**
 * Read-only tools the agent may call.
 *
 * SAFEGUARD BY CONSTRUCTION: the agent receives a `ReadOnlyToolbox`, an object
 * that only exposes lookups. There is no method to send email, change an
 * invoice, pause reminders or record a payment. Those live in the action layer,
 * which only deterministic code can reach. So even a fully compromised model
 * (for example through prompt injection) cannot change anything by itself.
 */

import type {
  ErpInvoiceRecord,
  InvoiceDocument,
  PaymentLookupResult,
  ServiceDeliveryEvidence,
} from "../core/domain/types.ts";

export interface ErpInvoiceLookupTool {
  findInvoice(invoiceNumber: string, customerAccountId: string): Promise<ErpInvoiceRecord | null>;
}

export interface InvoiceDocumentTool {
  findInvoicePdf(invoiceNumber: string): Promise<InvoiceDocument | null>;
}

export interface SupportDeliveryEvidenceTool {
  findServiceDeliveryEvidence(invoiceNumber: string): Promise<ServiceDeliveryEvidence>;
}

export interface PaymentProviderLookupTool {
  /** May legitimately return `unknown`: pending transfers, timeouts, provider outages. */
  lookUpPaymentForInvoice(invoiceNumber: string): Promise<PaymentLookupResult>;
}

/** Everything the agent is allowed to touch. Note: lookups only. */
export interface ReadOnlyToolbox {
  readonly erp: ErpInvoiceLookupTool;
  readonly invoiceDocuments: InvoiceDocumentTool;
  readonly supportSystem: SupportDeliveryEvidenceTool;
  readonly paymentProvider: PaymentProviderLookupTool;
}
