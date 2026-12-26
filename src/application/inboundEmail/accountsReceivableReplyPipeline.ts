/**
 * The pipeline: one inbound email in, one decision and its actions out.
 *
 * Read this file top to bottom to understand the whole system. Each step is a
 * named function call into a module that does one thing:
 *
 *    ingest -> input guardrail -> classify intent -> collect evidence
 *           -> evaluate policy -> draft reply -> output guardrail
 *           -> decide -> act (side effects, send or queue) -> remember
 *
 * Where the model is involved (classify, draft) its result is a PROPOSAL.
 * Every other step is deterministic.
 */

import type { ActionGateway } from "../actions/actionGateway.ts";
import type { KillSwitch } from "../../ports/killSwitch.ts";
import { collectEvidence } from "./evidenceCollector.ts";
import type { ClassifiedIntent } from "../../core/decision/intentResolution.ts";
import { classifyCustomerIntent } from "./intentClassifier.ts";
import type { LanguageModel } from "../../ports/languageModel.ts";
import { PROMPT_VERSIONS } from "../../ports/languageModel.ts";
import type { ReadOnlyToolbox } from "../../ports/readOnlyTools.ts";
import type { AuditEventType, AuditLog } from "../../ports/auditLog.ts";
import type { Decision } from "../../core/decision/decisionEngine.ts";
import { decide } from "../../core/decision/decisionEngine.ts";
import type { InboundEmail, ProposedReply } from "../../core/domain/types.ts";
import type { EvidenceBundle } from "../../core/evidence/evidenceBundle.ts";
import { findFactById, summarizeEvidenceForHumans } from "../../core/evidence/evidenceBundle.ts";
import { inspectInboundEmailForPromptInjection } from "../../core/guardrails/inputGuardrails.ts";
import type { OutputGuardrailResult } from "../../core/guardrails/outputGuardrails.ts";
import { checkProposedReply } from "../../core/guardrails/outputGuardrails.ts";
import { normalizeInboundEmail } from "../../core/ingestion/emailIngestion.ts";
import type { ThreadStateStore } from "../../ports/threadStateStore.ts";
import type { CustomerCollectionsPolicy, PolicyVerdict } from "../../core/policy/policyRules.ts";
import { evaluatePolicy } from "../../core/policy/policyRules.ts";
import { buildPreApprovedDisputeAcknowledgement } from "../../core/policy/preApprovedTemplates.ts";
import type { HumanReviewQueue, ReviewItem } from "../review/humanReviewQueue.ts";
import type { OrphanEventQueue } from "../orphans/orphanEventQueue.ts";
import type { LlmDecisionTracer, ModelCallTrace } from "../../ports/llmDecisionTracer.ts";

export interface PipelineDependencies {
  readonly languageModel: LanguageModel;
  readonly readOnlyTools: ReadOnlyToolbox;
  readonly policy: CustomerCollectionsPolicy;
  readonly threadStates: ThreadStateStore;
  readonly actions: ActionGateway;
  readonly reviewQueue: HumanReviewQueue;
  readonly orphanQueue: OrphanEventQueue;
  readonly decisionTracer: LlmDecisionTracer;
  readonly killSwitch: KillSwitch;
  readonly auditLog: AuditLog;
  readonly now: () => Date;
}

export type PipelineResult =
  | { readonly outcome: "duplicate_ignored"; readonly messageId: string }
  | {
      readonly outcome: "processed";
      readonly messageId: string;
      readonly classifiedIntent: ClassifiedIntent;
      readonly evidence: EvidenceBundle | null;
      readonly policyVerdict: PolicyVerdict | null;
      readonly outputGuardrail: OutputGuardrailResult | null;
      readonly decision: Decision;
      readonly automaticReplySent: boolean;
      readonly preApprovedReplySent: boolean;
      readonly reviewItem: ReviewItem | null;
      readonly arrivedOutOfOrder: boolean;
      readonly parkedAsOrphan: boolean;
    };

export async function handleInboundEmail(
  email: InboundEmail,
  deps: PipelineDependencies,
): Promise<PipelineResult> {
  const audit = (type: AuditEventType, details: Record<string, unknown>): void => {
    deps.auditLog.record({ correlationId: email.messageId, type, at: deps.now(), details });
  };

  // --- Idempotency: the same email delivered twice must be handled once. -----
  const threadState = deps.threadStates.load(email.threadId);
  if (threadState.processedMessageIds.includes(email.messageId)) {
    audit("duplicate_email_ignored", { threadId: email.threadId });
    return { outcome: "duplicate_ignored", messageId: email.messageId };
  }
  audit("email_received", { threadId: email.threadId, subject: email.subject });

  // --- Ordering: an email older than one we already handled arrived out of order.
  const arrivedOutOfOrder =
    threadState.latestHandledMessageReceivedAt !== null &&
    email.receivedAt.getTime() < threadState.latestHandledMessageReceivedAt.getTime();
  if (arrivedOutOfOrder) {
    audit("out_of_order_email_detected", {
      receivedAt: email.receivedAt.toISOString(),
      latestHandledMessageReceivedAt: threadState.latestHandledMessageReceivedAt.toISOString(),
    });
  }

  // --- 1. Ingest: strip history, redact personal data, resolve the invoice. ---
  const normalized = normalizeInboundEmail(email, threadState);

  // --- 2. Input guardrail: is the email trying to instruct the model? --------
  const inputGuardrail = inspectInboundEmailForPromptInjection(normalized.bodyForLanguageModel);
  audit("input_guardrail_checked", {
    ...inputGuardrail,
    redactedPersonalData: normalized.redactedPersonalDataKinds,
  });

  // --- 3. Intent: the model PROPOSES, the most restrictive intent wins. ------
  const classifiedIntent = await classifyCustomerIntent(
    deps.languageModel,
    normalized.bodyForLanguageModel,
  );
  audit("intent_classified", { ...classifiedIntent });
  const proposal = classifiedIntent.proposal;
  traceModelCall(deps, email.messageId, {
    purpose: "classify_intent",
    prompt: PROMPT_VERSIONS.classifyIntent,
    parsedOutput: proposal,
    confidence: proposal.confidence,
    schemaValid: proposal.confidence >= 0 && proposal.confidence <= 1,
    guardrailsFired: inputGuardrail.matchedInjectionSignals.map((signal) => `input:${signal}`),
  });

  let evidence: EvidenceBundle | null = null;
  let policyVerdict: PolicyVerdict | null = null;
  let proposedReply: ProposedReply | null = null;
  let outputGuardrail: OutputGuardrailResult | null = null;

  const invoiceNumber = normalized.referencedInvoiceNumber;
  if (invoiceNumber) {
    // --- 4. Evidence: fixed tool plan per intent, read-only tools only. ------
    evidence = await collectEvidence({
      intent: classifiedIntent.effectiveIntent,
      invoiceNumber,
      customerAccountId: email.customerAccountId,
      tools: deps.readOnlyTools,
      now: deps.now(),
    });
    audit("evidence_collected", { facts: summarizeEvidenceForHumans(evidence) });

    // --- 5. Policy: what is allowed, what needs approval, what must happen. --
    policyVerdict = evaluatePolicy({
      intent: classifiedIntent.effectiveIntent,
      evidence,
      threadState,
      policy: deps.policy,
    });
    audit("policy_evaluated", { ...policyVerdict });

    // --- 6. Draft: the model PROPOSES words. Skipped for suspicious emails. ---
    if (!inputGuardrail.promptInjectionSuspected) {
      proposedReply = await deps.languageModel.proposeReplyDraft({
        customerMessage: normalized.bodyForLanguageModel,
        responseKind: policyVerdict.responseKind,
        evidence,
        invoiceNumber,
      });
      audit("reply_proposed", { bodyText: proposedReply.bodyText, claims: proposedReply.claims });

      // --- 7. Output guardrail: deterministic checks of the draft. -----------
      outputGuardrail = checkProposedReply(proposedReply, evidence, policyVerdict);
      traceModelCall(deps, email.messageId, {
        purpose: "draft_reply",
        prompt: PROMPT_VERSIONS.draftReply,
        parsedOutput: proposedReply,
        confidence: null,
        schemaValid: !outputGuardrail.violations.some(
          (violation) => violation.kind === "schema_invalid",
        ),
        guardrailsFired: outputGuardrail.violations.map((violation) =>
          violation.kind === "forbidden_topic"
            ? `output:${violation.topic}`
            : `output:${violation.kind}`,
        ),
      });
      audit("output_guardrail_checked", { ...outputGuardrail });
    }
  }

  // --- 8. Decide: plain, ordered rules. Fails closed. ------------------------
  const decision = decide({
    classifiedIntent,
    inputGuardrail,
    evidence,
    policyVerdict,
    proposedReply,
    outputGuardrail,
    killSwitchEngaged: deps.killSwitch.isEngaged(),
    arrivedOutOfOrder,
  });
  audit("decision_made", { route: decision.route, risk: decision.risk, reasons: decision.reasons });
  deps.decisionTracer.recordDecision({
    correlationId: email.messageId,
    recordedAt: deps.now(),
    modelProposedIntent: proposal.primaryIntent,
    modelIntentConfidence: proposal.confidence,
    effectiveIntent: classifiedIntent.effectiveIntent,
    modelProposedSendingADraft: proposedReply !== null,
    engineRoute: decision.route,
    rulesOverrodeModel: proposedReply !== null && decision.route !== "auto_send",
    reasons: decision.reasons,
  });

  // --- 9. Act: side effects first, then replies, all through one gateway. ----
  for (const effect of decision.sideEffectsToApply) {
    await deps.actions.applySideEffect(effect, email.messageId);
  }

  let preApprovedReplySent = false;
  if (
    decision.immediatePreApprovedReply === "pre_approved_dispute_acknowledgement" &&
    invoiceNumber
  ) {
    const outcome = await deps.actions.sendReply({
      reply: buildPreApprovedDisputeAcknowledgement(invoiceNumber),
      to: email.senderAddress,
      sourceMessageId: email.messageId,
      origin: "pre_approved_template",
      attachmentUris: [],
    });
    preApprovedReplySent = outcome === "sent";
  }

  // Orphan: no invoice we can stand on. Park it for reconciliation instead of
  // asking a human to answer without facts. Suspicious emails still escalate.
  const invoiceFoundInErp = evidence?.facts.some((fact) => fact.kind === "invoice_amount") ?? false;
  const parkedAsOrphan = !invoiceFoundInErp && !inputGuardrail.promptInjectionSuspected;
  if (parkedAsOrphan) {
    deps.orphanQueue.park({
      orphanId: email.messageId,
      source: "inbound_email",
      customerAccountId: email.customerAccountId,
      claimedInvoiceNumber: invoiceNumber,
      reason: invoiceNumber
        ? `Invoice ${invoiceNumber} not found in the ERP.`
        : "No invoice reference and no thread history.",
      parkedAt: deps.now(),
    });
    audit("parked_as_orphan", { claimedInvoiceNumber: invoiceNumber });
  }

  let automaticReplySent = false;
  let reviewItem: ReviewItem | null = null;
  if (parkedAsOrphan) {
    // Nothing is sent and nothing is queued yet: the reconciliation job owns it now.
  } else if (decision.route === "auto_send" && decision.replyToSendAutomatically && evidence) {
    const outcome = await deps.actions.sendReply({
      reply: decision.replyToSendAutomatically,
      to: email.senderAddress,
      sourceMessageId: email.messageId,
      origin: "automatic",
      attachmentUris: attachmentUrisFor(decision.replyToSendAutomatically, evidence),
    });
    automaticReplySent = outcome === "sent";
    if (outcome === "blocked_by_kill_switch") {
      // The kill switch was flipped between deciding and sending: hand it to a human.
      reviewItem = queueForReview(
        deps,
        email,
        normalized.bodyForLanguageModel,
        evidence,
        decision.replyToSendAutomatically,
        {
          ...decision,
          route: "draft_for_human_review",
          reasons: [...decision.reasons, "Kill switch engaged right before sending."],
        },
      );
    }
  } else if (decision.route !== "auto_send") {
    reviewItem = queueForReview(
      deps,
      email,
      normalized.bodyForLanguageModel,
      evidence,
      decision.draftForReviewer,
      decision,
    );
  }
  if (reviewItem)
    audit("queued_for_human_review", {
      reviewItemId: reviewItem.reviewItemId,
      route: reviewItem.route,
    });

  // --- 10. Remember: update the thread so the next email has context. --------
  const paymentStillUnconfirmed =
    classifiedIntent.effectiveIntent === "ask_payment_confirmation" &&
    !decision.sideEffectsToApply.some((effect) => effect.kind === "stop_reminders_invoice_paid");
  deps.threadStates.save({
    ...threadState,
    invoiceNumber: invoiceNumber ?? threadState.invoiceNumber,
    previousPaymentConfirmationRequests:
      threadState.previousPaymentConfirmationRequests + (paymentStillUnconfirmed ? 1 : 0),
    disputeCaseOpen:
      threadState.disputeCaseOpen ||
      decision.sideEffectsToApply.some((effect) => effect.kind === "open_dispute_case"),
    processedMessageIds: [...threadState.processedMessageIds, email.messageId],
    // Keep the newest timestamp: an out-of-order email never moves it backwards.
    latestHandledMessageReceivedAt: arrivedOutOfOrder
      ? threadState.latestHandledMessageReceivedAt
      : email.receivedAt,
  });

  return {
    outcome: "processed",
    messageId: email.messageId,
    classifiedIntent,
    evidence,
    policyVerdict,
    outputGuardrail,
    decision,
    automaticReplySent,
    preApprovedReplySent,
    reviewItem,
    arrivedOutOfOrder,
    parkedAsOrphan,
  };
}

function queueForReview(
  deps: PipelineDependencies,
  email: InboundEmail,
  customerMessageRedacted: string,
  evidence: EvidenceBundle | null,
  draft: ProposedReply | null,
  decision: Decision,
): ReviewItem {
  const item: ReviewItem = {
    reviewItemId: `review-${email.messageId}`,
    inboundMessageId: email.messageId,
    invoiceNumber: evidence?.invoiceNumber ?? null,
    route: decision.route === "escalate" ? "escalate" : "draft_for_human_review",
    risk: decision.risk,
    customerMessageRedacted,
    evidenceSummary: evidence ? summarizeEvidenceForHumans(evidence) : [],
    draft,
    reasonsForHumanReview: decision.reasons,
    createdAt: deps.now(),
  };
  deps.reviewQueue.enqueue(item);
  return item;
}

function attachmentUrisFor(reply: ProposedReply, evidence: EvidenceBundle): string[] {
  return reply.attachmentFactIds.flatMap((factId) => {
    const fact = findFactById(evidence, factId);
    return fact ? [fact.value] : [];
  });
}

/** One trace record per model call: prompt version, model, raw and parsed output, checks. */
function traceModelCall(
  deps: PipelineDependencies,
  correlationId: string,
  call: {
    purpose: ModelCallTrace["attributes"]["ar.model_call.purpose"];
    prompt: { readonly id: string; readonly version: string };
    parsedOutput: unknown;
    confidence: number | null;
    schemaValid: boolean;
    guardrailsFired: readonly string[];
  },
): void {
  deps.decisionTracer.recordModelCall({
    correlationId,
    recordedAt: deps.now(),
    attributes: {
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": deps.languageModel.providerName,
      "gen_ai.request.model": deps.languageModel.modelName,
      "ar.model_call.purpose": call.purpose,
      "ar.prompt.id": call.prompt.id,
      "ar.prompt.version": call.prompt.version,
      "ar.output.raw": JSON.stringify(call.parsedOutput),
      "ar.output.parsed": call.parsedOutput,
      "ar.output.confidence": call.confidence,
      "ar.output.schema_valid": call.schemaValid,
      "ar.guardrails.fired": call.guardrailsFired,
    },
  });
}
