/**
 * Decision engine: the single place where "what happens to this email" is decided.
 *
 * It is plain, ordered, deterministic code. Given the same inputs it always
 * returns the same decision, and every decision carries the list of reasons
 * that produced it, so a reviewer, an auditor or an engineer on call can read
 * exactly why an email was auto-sent, drafted or escalated.
 *
 * The rules are ordered from "most dangerous" to "least dangerous", and the
 * system FAILS CLOSED: whenever anything is uncertain, missing or suspicious,
 * the route moves toward a human, never toward automation.
 *
 *   1. Prompt injection suspected      -> escalate
 *   2. Invoice or evidence missing     -> human review
 *   3. Intent confidence too low       -> human review
 *   4. Policy requires approval        -> human review
 *   5. Output guardrails failed        -> human review
 *   6. Email arrived out of order      -> human review
 *   7. Kill switch engaged             -> human review
 *   8. Everything passed               -> auto send
 */

import type {
  CustomerIntent,
  DecisionRoute,
  ProposedReply,
  RiskLevel,
  SideEffect,
} from "../domain/types.ts";
import type { ClassifiedIntent } from "../agent/intentClassifier.ts";
import type { EvidenceBundle } from "../evidence/evidenceBundle.ts";
import type { InputGuardrailResult } from "../guardrails/inputGuardrails.ts";
import type { OutputGuardrailResult } from "../guardrails/outputGuardrails.ts";
import type { PolicyVerdict } from "../policy/policyRules.ts";

/**
 * Minimum classifier confidence before an intent may lead to an AUTOMATIC reply.
 * Disputes have no threshold on purpose: a suspected dispute is always handled as
 * one, because the protective action (pausing reminders) is cheap and safe.
 */
export const MINIMUM_CONFIDENCE_FOR_AUTOMATION: Record<CustomerIntent, number> = {
  request_invoice_copy_and_explanation: 0.85,
  ask_payment_confirmation: 0.9,
  dispute_invoice: 0,
  request_discount_or_waiver: 0,
  unknown_or_other: 1.01, // Never automated.
};

export interface DecisionInputs {
  readonly classifiedIntent: ClassifiedIntent;
  readonly inputGuardrail: InputGuardrailResult;
  readonly evidence: EvidenceBundle | null;
  readonly policyVerdict: PolicyVerdict | null;
  readonly proposedReply: ProposedReply | null;
  readonly outputGuardrail: OutputGuardrailResult | null;
  readonly killSwitchEngaged: boolean;
  /** True when a newer message in the same thread was already handled. */
  readonly arrivedOutOfOrder: boolean;
}

export interface Decision {
  readonly route: DecisionRoute;
  readonly risk: RiskLevel;
  readonly reasons: readonly string[];
  /** Applied right away by the action layer, regardless of route. */
  readonly sideEffectsToApply: readonly SideEffect[];
  /** Pre-approved template that may be sent immediately (e.g. dispute acknowledgement). */
  readonly immediatePreApprovedReply: PolicyVerdict["immediatePreApprovedReply"];
  /** Present only when route is auto_send. */
  readonly replyToSendAutomatically: ProposedReply | null;
  /** Present when a human must look: the draft they start from (may be null on escalation). */
  readonly draftForReviewer: ProposedReply | null;
}

export function decide(inputs: DecisionInputs): Decision {
  const {
    classifiedIntent,
    inputGuardrail,
    evidence,
    policyVerdict,
    proposedReply,
    outputGuardrail,
  } = inputs;
  const reasons: string[] = [];
  const mandatorySideEffects = policyVerdict?.mandatorySideEffects ?? [];

  // 1. Prompt injection: escalate, apply only PROTECTIVE side effects, send nothing automatic.
  if (inputGuardrail.promptInjectionSuspected) {
    return {
      route: "escalate",
      risk: "high",
      reasons: [
        `Prompt injection suspected (${inputGuardrail.matchedInjectionSignals.join(", ")}).`,
      ],
      sideEffectsToApply: mandatorySideEffects.filter(isProtectiveSideEffect),
      immediatePreApprovedReply: null,
      replyToSendAutomatically: null,
      draftForReviewer: null,
    };
  }

  // 2. Without an invoice and its evidence we cannot say anything factual.
  if (!evidence || !policyVerdict || !proposedReply || !outputGuardrail) {
    return humanReview(
      ["Invoice could not be identified; no factual reply is possible."],
      "medium",
      [],
      null,
      null,
    );
  }
  if (evidence.missingEvidence.length > 0) {
    reasons.push(
      ...evidence.missingEvidence.map((m) => `Missing evidence: ${m.kind} (${m.reason})`),
    );
  }

  // 3. Confidence of the model's intent proposal.
  const threshold = MINIMUM_CONFIDENCE_FOR_AUTOMATION[classifiedIntent.effectiveIntent];
  if (classifiedIntent.proposal.confidence < threshold) {
    reasons.push(
      `Intent confidence ${classifiedIntent.proposal.confidence} is below the automation threshold ${threshold}.`,
    );
  }

  // 4. Business policy.
  if (!policyVerdict.autoSendPermittedByPolicy) reasons.push(...policyVerdict.humanApprovalReasons);

  // 5. Deterministic checks of the model's draft.
  if (!outputGuardrail.passed) {
    reasons.push(
      ...outputGuardrail.violations.map((v) => `Output guardrail: ${describeViolation(v)}`),
    );
  }

  // 6. Out-of-order arrival: a newer message was already answered, so replying to
  //    this one automatically could contradict what the customer has since said.
  if (inputs.arrivedOutOfOrder) {
    reasons.push("Email arrived out of order: a newer message in this thread was already handled.");
  }

  // 7. Operational kill switch: humans can stop all automatic sending in one click.
  if (inputs.killSwitchEngaged)
    reasons.push("Kill switch engaged: all automatic sending is paused.");

  if (reasons.length > 0) {
    return humanReview(
      reasons,
      raiseRisk(policyVerdict.baselineRisk, outputGuardrail.passed ? "low" : "high"),
      mandatorySideEffects,
      policyVerdict.immediatePreApprovedReply,
      proposedReply,
    );
  }

  // 8. Everything passed.
  return {
    route: "auto_send",
    risk: policyVerdict.baselineRisk,
    reasons: ["All policy rules and guardrails passed."],
    sideEffectsToApply: mandatorySideEffects,
    immediatePreApprovedReply: policyVerdict.immediatePreApprovedReply,
    replyToSendAutomatically: proposedReply,
    draftForReviewer: null,
  };
}

function humanReview(
  reasons: string[],
  risk: RiskLevel,
  sideEffects: readonly SideEffect[],
  immediatePreApprovedReply: PolicyVerdict["immediatePreApprovedReply"],
  draft: ProposedReply | null,
): Decision {
  return {
    route: "draft_for_human_review",
    risk,
    reasons,
    sideEffectsToApply: sideEffects,
    immediatePreApprovedReply,
    replyToSendAutomatically: null,
    draftForReviewer: draft,
  };
}

/** Pausing or holding reminders can never hurt a customer; stopping them as "paid" could hurt us. */
function isProtectiveSideEffect(effect: SideEffect): boolean {
  return (
    effect.kind === "pause_reminders_while_dispute_open" ||
    effect.kind === "hold_reminders_for_days"
  );
}

const RISK_ORDER: readonly RiskLevel[] = ["low", "medium", "high"];
function raiseRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return RISK_ORDER.indexOf(a) >= RISK_ORDER.indexOf(b) ? a : b;
}

function describeViolation(violation: OutputGuardrailResult["violations"][number]): string {
  switch (violation.kind) {
    case "schema_invalid":
      return `invalid reply (${violation.detail})`;
    case "claim_without_citation":
      return `claim without evidence: "${violation.sentence}"`;
    case "citation_to_unknown_fact":
      return `cites unknown fact ${violation.factId}`;
    case "claim_uses_disallowed_fact_kind":
      return `uses a fact the policy does not allow here: ${violation.factId}`;
    case "amount_not_backed_by_evidence":
      return `amount ${violation.amountInText} does not match the evidence`;
    case "forbidden_topic":
      return `forbidden topic ${violation.topic} ("${violation.matchedText}")`;
    case "attachment_not_in_evidence":
      return `attachment not in evidence: ${violation.factId}`;
    case "unfinished_placeholder":
      return `unfinished placeholder ${violation.matchedText}`;
  }
}
