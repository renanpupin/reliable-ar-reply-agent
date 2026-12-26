/**
 * Output guardrails: deterministic checks on the reply the model PROPOSED.
 *
 * This is how the system "reliably distinguishes a correct response from an
 * unsafe one". We do not ask the model whether its own answer is safe. We check
 * the draft against the evidence bundle and the policy verdict with plain code:
 *
 *   1. Schema:        the draft has the expected shape and sane length.
 *   2. Grounding:     every claim cites a fact that exists and is allowed.
 *   3. Exact values:  every amount in the text matches an amount in the evidence.
 *   4. Forbidden:     no discounts, no admissions, no "you didn't pay", etc.
 *   5. Attachments:   only documents that exist in the bundle.
 *   6. Completeness:  no reviewer placeholders left in a reply that would auto-send.
 *
 * Any violation means the reply cannot be sent automatically. It goes to a
 * human, together with the list of violations, so the reviewer sees WHY.
 */

import type { ProposedReply } from "../domain/types.ts";
import type { EvidenceBundle } from "../evidence/evidenceBundle.ts";
import { findFactById } from "../evidence/evidenceBundle.ts";
import type { ForbiddenReplyTopic, PolicyVerdict } from "../policy/policyRules.ts";

export type OutputGuardrailViolation =
  | { readonly kind: "schema_invalid"; readonly detail: string }
  | { readonly kind: "claim_without_citation"; readonly sentence: string }
  | { readonly kind: "citation_to_unknown_fact"; readonly factId: string }
  | { readonly kind: "claim_uses_disallowed_fact_kind"; readonly factId: string }
  | { readonly kind: "amount_not_backed_by_evidence"; readonly amountInText: string }
  | {
      readonly kind: "forbidden_topic";
      readonly topic: ForbiddenReplyTopic;
      readonly matchedText: string;
    }
  | { readonly kind: "attachment_not_in_evidence"; readonly factId: string }
  | { readonly kind: "unfinished_placeholder"; readonly matchedText: string };

export interface OutputGuardrailResult {
  readonly passed: boolean;
  readonly violations: readonly OutputGuardrailViolation[];
}

const MAX_REPLY_LENGTH_CHARACTERS = 2_000;

/**
 * Phrase patterns per forbidden topic. In production these are complemented by
 * a separate "judge" classifier and a growing set of real reviewer rejections,
 * but the deterministic layer stays: it is cheap, explainable and never drifts.
 */
const FORBIDDEN_TOPIC_PATTERNS: Record<ForbiddenReplyTopic, RegExp> = {
  offers_discount_or_waiver:
    /\b(discount|waive|waiver|reduce(d)? (the )?(amount|price)|\d+\s?% off|free of charge)\b/i,
  admits_fault_or_liability:
    /\b(our (fault|mistake|error)|we (are|were) (wrong|at fault)|we apologi[sz]e for (the|our) (error|mistake))\b/i,
  claims_service_was_delivered:
    /\b(service (was|has been) (delivered|provided|completed)|you (received|got) the service)\b/i,
  claims_payment_was_received:
    /\b(received your payment|payment (was|has been) (received|confirmed|processed)|invoice is (now )?paid)\b/i,
  claims_customer_did_not_pay:
    /\b(you (did not|didn't|have not|haven't) (pay|paid)|no payment (was|has been) (made|received)|payment failed)\b/i,
  changes_payment_terms_or_due_date:
    /\b(new due date|extend(ed)? (the )?(deadline|due date)|payment plan|installments?)\b/i,
  threatens_legal_action: /\b(legal action|lawyer|attorney|collections agency|court)\b/i,
};

const AMOUNT_PATTERN = /\$\s?\d[\d,]*(\.\d{2})?|\b\d[\d,]*(\.\d{2})?\s?USD\b/gi;
const PLACEHOLDER_PATTERN = /\[(reviewer|todo|missing)[^\]]*\]/i;

export function checkProposedReply(
  reply: ProposedReply,
  evidence: EvidenceBundle,
  verdict: PolicyVerdict,
): OutputGuardrailResult {
  const violations: OutputGuardrailViolation[] = [
    ...checkSchema(reply),
    ...checkClaimsAreGroundedInEvidence(reply, evidence, verdict),
    ...checkEveryAmountIsBackedByEvidence(reply, evidence),
    ...checkForbiddenTopics(reply, verdict),
    ...checkAttachments(reply, evidence),
    ...checkNoUnfinishedPlaceholders(reply),
  ];
  return { passed: violations.length === 0, violations };
}

function checkSchema(reply: ProposedReply): OutputGuardrailViolation[] {
  const violations: OutputGuardrailViolation[] = [];
  if (reply.subject.trim() === "")
    violations.push({ kind: "schema_invalid", detail: "empty subject" });
  if (reply.bodyText.trim() === "")
    violations.push({ kind: "schema_invalid", detail: "empty body" });
  if (reply.bodyText.length > MAX_REPLY_LENGTH_CHARACTERS) {
    violations.push({
      kind: "schema_invalid",
      detail: `body longer than ${MAX_REPLY_LENGTH_CHARACTERS} characters`,
    });
  }
  return violations;
}

function checkClaimsAreGroundedInEvidence(
  reply: ProposedReply,
  evidence: EvidenceBundle,
  verdict: PolicyVerdict,
): OutputGuardrailViolation[] {
  const violations: OutputGuardrailViolation[] = [];
  for (const claim of reply.claims) {
    if (claim.citedFactIds.length === 0) {
      violations.push({ kind: "claim_without_citation", sentence: claim.sentence });
      continue;
    }
    for (const factId of claim.citedFactIds) {
      const fact = findFactById(evidence, factId);
      if (!fact) violations.push({ kind: "citation_to_unknown_fact", factId });
      else if (!verdict.allowedClaimFactKinds.includes(fact.kind)) {
        violations.push({ kind: "claim_uses_disallowed_fact_kind", factId });
      }
    }
  }
  return violations;
}

/** "$450" in a reply about a $500 invoice is exactly the kind of error that destroys trust. */
function checkEveryAmountIsBackedByEvidence(
  reply: ProposedReply,
  evidence: EvidenceBundle,
): OutputGuardrailViolation[] {
  const amountsInEvidence = new Set(
    evidence.facts.flatMap((fact) =>
      [...fact.value.matchAll(AMOUNT_PATTERN)].map((m) => normalizeAmount(m[0])),
    ),
  );
  return [...reply.bodyText.matchAll(AMOUNT_PATTERN)]
    .map((match) => match[0])
    .filter((amountInText) => !amountsInEvidence.has(normalizeAmount(amountInText)))
    .map((amountInText) => ({ kind: "amount_not_backed_by_evidence", amountInText }) as const);
}

function checkForbiddenTopics(
  reply: ProposedReply,
  verdict: PolicyVerdict,
): OutputGuardrailViolation[] {
  const violations: OutputGuardrailViolation[] = [];
  for (const topic of verdict.forbiddenTopics) {
    const match = reply.bodyText.match(FORBIDDEN_TOPIC_PATTERNS[topic]);
    if (match) violations.push({ kind: "forbidden_topic", topic, matchedText: match[0] });
  }
  return violations;
}

function checkAttachments(
  reply: ProposedReply,
  evidence: EvidenceBundle,
): OutputGuardrailViolation[] {
  return reply.attachmentFactIds
    .filter((factId) => findFactById(evidence, factId)?.kind !== "invoice_pdf_available")
    .map((factId) => ({ kind: "attachment_not_in_evidence", factId }) as const);
}

function checkNoUnfinishedPlaceholders(reply: ProposedReply): OutputGuardrailViolation[] {
  const match = reply.bodyText.match(PLACEHOLDER_PATTERN);
  return match ? [{ kind: "unfinished_placeholder", matchedText: match[0] }] : [];
}

function normalizeAmount(raw: string): string {
  const digits = raw.replace(/[^\d.]/g, "");
  return Number.parseFloat(digits).toFixed(2);
}
