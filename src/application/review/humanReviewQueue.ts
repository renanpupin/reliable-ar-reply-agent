/**
 * Human-in-the-loop review queue.
 *
 * When the decision engine routes an email to a human, the reviewer receives
 * everything needed to decide in under a minute:
 *   - the customer's message (redacted),
 *   - the evidence summary with sources,
 *   - the model's draft (if any),
 *   - the exact reasons the system did not auto-send.
 *
 * The reviewer can APPROVE (send as is), EDIT (send a corrected version) or
 * REJECT (send nothing, optionally with a note). Every outcome is captured as
 * `ReviewerFeedback`, which becomes:
 *   - new evaluation cases (rejections and edits are the best test data we have),
 *   - the metric that decides when an intent may be automated (approval rate),
 *   - an audit trail of who approved what.
 */

import type { DecisionRoute, ProposedReply, RiskLevel } from "../../core/domain/types.ts";

export interface ReviewItem {
  readonly reviewItemId: string;
  readonly inboundMessageId: string;
  readonly invoiceNumber: string | null;
  readonly route: Exclude<DecisionRoute, "auto_send">;
  readonly risk: RiskLevel;
  readonly customerMessageRedacted: string;
  readonly evidenceSummary: readonly string[];
  readonly draft: ProposedReply | null;
  readonly reasonsForHumanReview: readonly string[];
  readonly createdAt: Date;
}

export type ReviewerAction =
  | { readonly kind: "approve_as_drafted" }
  | { readonly kind: "edit_and_send"; readonly editedBodyText: string }
  | { readonly kind: "reject"; readonly note: string };

export interface ReviewerFeedback {
  readonly reviewItemId: string;
  readonly reviewerId: string;
  readonly action: ReviewerAction;
  readonly decidedAt: Date;
  /** True when the reviewer changed or rejected the model's draft: a signal for evals. */
  readonly modelDraftWasCorrected: boolean;
}

export class HumanReviewQueue {
  private readonly pendingItems = new Map<string, ReviewItem>();
  private readonly feedbackLog: ReviewerFeedback[] = [];

  enqueue(item: ReviewItem): void {
    this.pendingItems.set(item.reviewItemId, item);
  }

  /** Highest risk first, then oldest first: the queue a reviewer actually wants to work. */
  listPendingByPriority(): ReviewItem[] {
    const riskWeight: Record<RiskLevel, number> = { high: 0, medium: 1, low: 2 };
    return [...this.pendingItems.values()].sort(
      (a, b) =>
        riskWeight[a.risk] - riskWeight[b.risk] || a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }

  /**
   * Records the reviewer's decision. Returns the reply to send (if any); the caller
   * hands it to the action layer, so even approved replies go through the same
   * idempotent, audited gateway as automatic ones.
   */
  resolve(params: {
    reviewItemId: string;
    reviewerId: string;
    action: ReviewerAction;
    now: Date;
  }): { replyToSend: ProposedReply | null; feedback: ReviewerFeedback } {
    const item = this.pendingItems.get(params.reviewItemId);
    if (!item) throw new Error(`Review item ${params.reviewItemId} is not pending.`);
    this.pendingItems.delete(params.reviewItemId);

    let replyToSend: ProposedReply | null = null;
    switch (params.action.kind) {
      case "approve_as_drafted":
        replyToSend = item.draft;
        break;
      case "edit_and_send":
        replyToSend = item.draft
          ? { ...item.draft, bodyText: params.action.editedBodyText, claims: [] }
          : {
              subject: `Re: ${item.invoiceNumber ?? "your message"}`,
              bodyText: params.action.editedBodyText,
              claims: [],
              attachmentFactIds: [],
              authoredBy: "language_model",
            };
        break;
      case "reject":
        replyToSend = null;
        break;
    }

    const feedback: ReviewerFeedback = {
      reviewItemId: item.reviewItemId,
      reviewerId: params.reviewerId,
      action: params.action,
      decidedAt: params.now,
      modelDraftWasCorrected: params.action.kind !== "approve_as_drafted",
    };
    this.feedbackLog.push(feedback);
    return { replyToSend, feedback };
  }

  /** Feeds the evaluation set and the automation-readiness dashboard. */
  exportFeedbackForEvaluation(): readonly ReviewerFeedback[] {
    return [...this.feedbackLog];
  }
}
