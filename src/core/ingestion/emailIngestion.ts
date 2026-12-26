/**
 * Email ingestion: the first, fully deterministic step.
 *
 * Responsibilities:
 *   1. Strip quoted history so the model only reads what the customer wrote now.
 *   2. Redact personal data (card numbers, bank accounts, phones) before any
 *      text reaches a language model or a log.
 *   3. Resolve which invoice the email is about, using deterministic parsing
 *      first and the thread state second. The model never "guesses" an invoice.
 */

import type { ConversationThreadState, InboundEmail, NormalizedEmail } from "../domain/types.ts";
import { redactPersonalData } from "../guardrails/inputGuardrails.ts";

const INVOICE_NUMBER_PATTERN = /\bINV-\d{3,}\b/i;

/** Lines like "On Tue, Alex wrote:" and everything quoted with ">" are history, not the new message. */
export function stripQuotedHistory(bodyText: string): string {
  const keptLines: string[] = [];
  for (const line of bodyText.split("\n")) {
    if (/^On .+ wrote:\s*$/i.test(line.trim())) break;
    if (line.trimStart().startsWith(">")) continue;
    keptLines.push(line);
  }
  return keptLines.join("\n").trim();
}

export function resolveReferencedInvoiceNumber(
  email: InboundEmail,
  threadState: ConversationThreadState,
): string | null {
  const fromSubjectOrBody = `${email.subject}\n${email.bodyText}`.match(INVOICE_NUMBER_PATTERN);
  if (fromSubjectOrBody) return fromSubjectOrBody[0].toUpperCase();
  return threadState.invoiceNumber;
}

export function normalizeInboundEmail(
  email: InboundEmail,
  threadState: ConversationThreadState,
): NormalizedEmail {
  const newContentOnly = stripQuotedHistory(email.bodyText);
  const { redactedText, redactedKinds } = redactPersonalData(newContentOnly);
  return {
    original: email,
    bodyForLanguageModel: redactedText,
    referencedInvoiceNumber: resolveReferencedInvoiceNumber(email, threadState),
    redactedPersonalDataKinds: redactedKinds,
  };
}
