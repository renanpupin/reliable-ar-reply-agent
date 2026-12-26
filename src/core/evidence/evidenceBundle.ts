/**
 * Evidence bundle: the facts the system is allowed to talk about.
 *
 * Every fact records WHERE it came from and HOW sure we are, so that:
 *   - the output guardrail can check each sentence of a reply against a fact,
 *   - a human reviewer sees the same evidence the model saw,
 *   - the audit log can answer "why did we say that?" months later.
 *
 * Rule of thumb: if it is not in the bundle, the reply must not claim it.
 */

export type FactSource =
  | "erp_system"
  | "invoice_document_store"
  | "support_system"
  | "payment_provider"
  | "conversation_thread";

export type FactKind =
  | "invoice_amount"
  | "invoice_description"
  | "invoice_unpaid_balance"
  | "invoice_due_date"
  | "invoice_pdf_available"
  | "service_delivery_evidence"
  | "payment_status";

export interface EvidenceFact {
  /** Stable id the reply must cite, e.g. "erp:INV-1042:amount". */
  readonly factId: string;
  readonly kind: FactKind;
  /** Normalized, comparable value, e.g. "500.00 USD" or "unknown". */
  readonly value: string;
  readonly source: FactSource;
  /** 1.0 = read straight from a system of record. Lower = derived or uncertain. */
  readonly confidence: number;
  readonly retrievedAt: Date;
}

export interface EvidenceBundle {
  readonly invoiceNumber: string;
  readonly facts: readonly EvidenceFact[];
  /** Evidence we tried to get and could not. Missing evidence always means "do not auto-send". */
  readonly missingEvidence: readonly { kind: FactKind; reason: string }[];
}

export function findFact(bundle: EvidenceBundle, kind: FactKind): EvidenceFact | undefined {
  return bundle.facts.find((fact) => fact.kind === kind);
}

export function findFactById(bundle: EvidenceBundle, factId: string): EvidenceFact | undefined {
  return bundle.facts.find((fact) => fact.factId === factId);
}

/** Human-readable one-liners for the reviewer screen and the audit log. */
export function summarizeEvidenceForHumans(bundle: EvidenceBundle): string[] {
  const lines = bundle.facts.map(
    (fact) =>
      `${fact.kind}: ${fact.value} (source: ${fact.source}, confidence: ${fact.confidence})`,
  );
  for (const missing of bundle.missingEvidence) {
    lines.push(`MISSING ${missing.kind}: ${missing.reason}`);
  }
  return lines;
}

export function formatCentsAsUsd(amountInCents: number): string {
  return `${(amountInCents / 100).toFixed(2)} USD`;
}
