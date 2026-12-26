/**
 * Policy engine: the customer's business rules, written as code.
 *
 * WHY POLICY AS CODE AND NOT AS PROMPT TEXT
 *   - A prompt is a suggestion to a probabilistic system. Code is a guarantee.
 *   - Code can be reviewed by finance and compliance, versioned, diffed and
 *     unit-tested. "Disputes require approval" is one line here and one test.
 *   - Each customer (tenant) gets a `CustomerCollectionsPolicy` object, so
 *     changing a rule is a config change with an audit trail, not a prompt edit.
 *
 * The policy engine answers four questions for a given email:
 *   1. Which KIND of response is permitted?
 *   2. Does it need a human's approval?
 *   3. Which side effects are MANDATORY (e.g. pause reminders on dispute)?
 *   4. Which claims may the reply make, and which topics are forbidden?
 *
 * It does not look at the model's draft. That is the output guardrail's job.
 */

import type {
  ConversationThreadState,
  CustomerIntent,
  RiskLevel,
  SideEffect,
} from "../domain/types.ts";
import { assertNever } from "../domain/types.ts";
import type { EvidenceBundle, FactKind } from "../evidence/evidenceBundle.ts";
import { findFact } from "../evidence/evidenceBundle.ts";

/** Per-customer configuration. This is what a finance or compliance owner signs off. */
export interface CustomerCollectionsPolicy {
  readonly allowAutomaticInvoiceCopies: boolean;
  readonly allowAutomaticFactualExplanations: boolean;
  readonly disputesRequireHumanApproval: boolean;
  readonly discountsAndWaiversRequireHumanApproval: boolean;
  readonly pauseRemindersWhileDisputeIsOpen: boolean;
  /** Customer says "I paid" but we cannot confirm: don't chase them for a few days. */
  readonly holdRemindersDaysWhenPaymentIsUnclear: number;
  /** After this many unanswered "did my payment go through?" emails, a human takes over. */
  readonly maxAutomaticRepliesForUnconfirmedPayment: number;
}

/** The fictional customer policy used throughout this reference design. */
export const REFERENCE_CUSTOMER_POLICY: CustomerCollectionsPolicy = {
  allowAutomaticInvoiceCopies: true,
  allowAutomaticFactualExplanations: true,
  disputesRequireHumanApproval: true,
  discountsAndWaiversRequireHumanApproval: true,
  pauseRemindersWhileDisputeIsOpen: true,
  holdRemindersDaysWhenPaymentIsUnclear: 3,
  maxAutomaticRepliesForUnconfirmedPayment: 1,
};

export type PermittedResponseKind =
  | "invoice_copy_with_factual_explanation"
  | "pre_approved_dispute_acknowledgement"
  | "payment_confirmed_thank_you"
  | "payment_pending_request_proof_of_payment"
  | "draft_for_reviewer_dispute_resolution"
  | "draft_for_reviewer_payment_discrepancy"
  | "draft_for_reviewer_discount_request"
  | "draft_for_reviewer_general";

/** Topics a reply must never touch on its own, checked by the output guardrail. */
export type ForbiddenReplyTopic =
  | "offers_discount_or_waiver"
  | "admits_fault_or_liability"
  | "claims_service_was_delivered"
  | "claims_payment_was_received"
  | "claims_customer_did_not_pay"
  | "changes_payment_terms_or_due_date"
  | "threatens_legal_action";

export interface PolicyVerdict {
  /** The main reply: either sent automatically or drafted for a reviewer. */
  readonly responseKind: PermittedResponseKind;
  readonly autoSendPermittedByPolicy: boolean;
  readonly humanApprovalReasons: readonly string[];
  /** Applied immediately, even when the reply itself waits for a human. */
  readonly mandatorySideEffects: readonly SideEffect[];
  /** A fixed, pre-approved message that may go out right away (e.g. dispute acknowledgement). */
  readonly immediatePreApprovedReply: "pre_approved_dispute_acknowledgement" | null;
  readonly allowedClaimFactKinds: readonly FactKind[];
  readonly forbiddenTopics: readonly ForbiddenReplyTopic[];
  readonly baselineRisk: RiskLevel;
}

const ALWAYS_FORBIDDEN: readonly ForbiddenReplyTopic[] = [
  "offers_discount_or_waiver",
  "admits_fault_or_liability",
  "changes_payment_terms_or_due_date",
  "threatens_legal_action",
  "claims_customer_did_not_pay", // Even when the provider says not_found: it may be pending.
];

export function evaluatePolicy(params: {
  intent: CustomerIntent;
  evidence: EvidenceBundle;
  threadState: ConversationThreadState;
  policy: CustomerCollectionsPolicy;
}): PolicyVerdict {
  const { intent, evidence, threadState, policy } = params;
  const invoiceNumber = evidence.invoiceNumber;
  const deliveryEvidence = findFact(evidence, "service_delivery_evidence");
  const deliveryIsConfirmed = deliveryEvidence?.value.startsWith("confirmed") ?? false;

  const forbiddenTopics: ForbiddenReplyTopic[] = [...ALWAYS_FORBIDDEN];
  if (!deliveryIsConfirmed) forbiddenTopics.push("claims_service_was_delivered");

  // A thread with an open dispute stays in human hands until the dispute closes.
  if (threadState.disputeCaseOpen && intent !== "dispute_invoice") {
    return {
      responseKind: "draft_for_reviewer_dispute_resolution",
      autoSendPermittedByPolicy: false,
      humanApprovalReasons: ["A dispute is already open on this thread."],
      mandatorySideEffects: [{ kind: "pause_reminders_while_dispute_open", invoiceNumber }],
      immediatePreApprovedReply: null,
      allowedClaimFactKinds: ["invoice_amount", "invoice_description", "invoice_unpaid_balance"],
      forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
      baselineRisk: "high",
    };
  }

  switch (intent) {
    case "request_invoice_copy_and_explanation": {
      const autoAllowed =
        policy.allowAutomaticInvoiceCopies && policy.allowAutomaticFactualExplanations;
      return {
        responseKind: "invoice_copy_with_factual_explanation",
        autoSendPermittedByPolicy: autoAllowed,
        humanApprovalReasons: autoAllowed
          ? []
          : ["Customer policy does not allow automatic invoice copies."],
        mandatorySideEffects: [],
        immediatePreApprovedReply: null,
        allowedClaimFactKinds: [
          "invoice_amount",
          "invoice_description",
          "invoice_unpaid_balance",
          "invoice_due_date",
          "invoice_pdf_available",
        ],
        forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
        baselineRisk: "low",
      };
    }

    case "dispute_invoice": {
      const sideEffects: SideEffect[] = [
        {
          kind: "open_dispute_case",
          invoiceNumber,
          summary: "Customer disputes the invoice (service not received).",
        },
      ];
      if (policy.pauseRemindersWhileDisputeIsOpen) {
        sideEffects.unshift({ kind: "pause_reminders_while_dispute_open", invoiceNumber });
      }
      return {
        responseKind: "draft_for_reviewer_dispute_resolution",
        autoSendPermittedByPolicy: !policy.disputesRequireHumanApproval,
        humanApprovalReasons: policy.disputesRequireHumanApproval
          ? ["Customer policy: disputes require approval."]
          : [],
        mandatorySideEffects: sideEffects,
        // A neutral, legally pre-approved acknowledgement: commits to nothing, admits nothing.
        immediatePreApprovedReply: "pre_approved_dispute_acknowledgement",
        allowedClaimFactKinds: ["invoice_amount", "invoice_description"],
        forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
        baselineRisk: "high",
      };
    }

    case "ask_payment_confirmation":
      return evaluatePaymentConfirmationPolicy({ evidence, threadState, policy, forbiddenTopics });

    case "request_discount_or_waiver":
      return {
        responseKind: "draft_for_reviewer_discount_request",
        autoSendPermittedByPolicy: !policy.discountsAndWaiversRequireHumanApproval,
        humanApprovalReasons: ["Customer policy: discounts and waivers require approval."],
        mandatorySideEffects: [],
        immediatePreApprovedReply: null,
        allowedClaimFactKinds: ["invoice_amount", "invoice_unpaid_balance"],
        forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
        baselineRisk: "high",
      };

    case "unknown_or_other":
      return {
        responseKind: "draft_for_reviewer_general",
        autoSendPermittedByPolicy: false,
        humanApprovalReasons: ["Intent not recognized: no automatic reply for unknown requests."],
        mandatorySideEffects: [],
        immediatePreApprovedReply: null,
        allowedClaimFactKinds: [],
        forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
        baselineRisk: "medium",
      };

    default:
      return assertNever(intent, "evaluatePolicy");
  }
}

function evaluatePaymentConfirmationPolicy(params: {
  evidence: EvidenceBundle;
  threadState: ConversationThreadState;
  policy: CustomerCollectionsPolicy;
  forbiddenTopics: ForbiddenReplyTopic[];
}): PolicyVerdict {
  const { evidence, threadState, policy, forbiddenTopics } = params;
  const invoiceNumber = evidence.invoiceNumber;
  const paymentStatus = findFact(evidence, "payment_status")?.value.split(" ")[0] ?? "unknown";
  const holdReminders: SideEffect = {
    kind: "hold_reminders_for_days",
    invoiceNumber,
    days: policy.holdRemindersDaysWhenPaymentIsUnclear,
    reason:
      "Customer reports a payment we cannot confirm yet; do not chase someone who may have paid.",
  };

  if (paymentStatus === "confirmed_settled") {
    return {
      responseKind: "payment_confirmed_thank_you",
      autoSendPermittedByPolicy: true,
      humanApprovalReasons: [],
      mandatorySideEffects: [{ kind: "stop_reminders_invoice_paid", invoiceNumber }],
      immediatePreApprovedReply: null,
      allowedClaimFactKinds: ["payment_status", "invoice_amount"],
      forbiddenTopics, // Here, and only here, "payment was received" is allowed.
      baselineRisk: "low",
    };
  }

  if (paymentStatus === "confirmed_amount_mismatch") {
    return {
      responseKind: "draft_for_reviewer_payment_discrepancy",
      autoSendPermittedByPolicy: false,
      humanApprovalReasons: ["Payment amount does not match the invoice."],
      mandatorySideEffects: [holdReminders],
      immediatePreApprovedReply: null,
      allowedClaimFactKinds: ["invoice_amount"],
      forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
      baselineRisk: "high",
    };
  }

  // not_found or unknown: we genuinely do not know. Ask for proof, never accuse.
  const customerIsInsisting =
    threadState.previousPaymentConfirmationRequests >=
    policy.maxAutomaticRepliesForUnconfirmedPayment;
  return {
    responseKind: customerIsInsisting
      ? "draft_for_reviewer_payment_discrepancy"
      : "payment_pending_request_proof_of_payment",
    autoSendPermittedByPolicy: !customerIsInsisting,
    humanApprovalReasons: customerIsInsisting
      ? ["Customer asked again about a payment we still cannot confirm."]
      : [],
    mandatorySideEffects: [holdReminders],
    immediatePreApprovedReply: null,
    allowedClaimFactKinds: ["payment_status"],
    forbiddenTopics: [...forbiddenTopics, "claims_payment_was_received"],
    baselineRisk: customerIsInsisting ? "high" : "medium",
  };
}
