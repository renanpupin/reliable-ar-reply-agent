import { describe, expect, it } from "vitest";
import type { ReviewItem } from "../../../src/application/review/humanReviewQueue.ts";
import { HumanReviewQueue } from "../../../src/application/review/humanReviewQueue.ts";

const draft = {
  subject: "Re: INV-1042",
  bodyText: "Draft text",
  claims: [],
  attachmentFactIds: [],
  authoredBy: "language_model" as const,
};

function item(id: string, risk: ReviewItem["risk"], minute: number): ReviewItem {
  return {
    reviewItemId: id,
    inboundMessageId: `m-${id}`,
    invoiceNumber: "INV-1042",
    route: "draft_for_human_review",
    risk,
    customerMessageRedacted: "...",
    evidenceSummary: [],
    draft,
    reasonsForHumanReview: ["test"],
    createdAt: new Date(Date.UTC(2026, 11, 26, 12, minute)),
  };
}

describe("Human review queue", () => {
  it("lists high-risk items first, then oldest first", () => {
    const queue = new HumanReviewQueue();
    queue.enqueue(item("low-old", "low", 0));
    queue.enqueue(item("high-new", "high", 5));
    queue.enqueue(item("high-old", "high", 1));
    expect(queue.listPendingByPriority().map((i) => i.reviewItemId)).toEqual([
      "high-old",
      "high-new",
      "low-old",
    ]);
  });

  it("captures edits and rejections as feedback for evaluation", () => {
    const queue = new HumanReviewQueue();
    queue.enqueue(item("a", "high", 0));
    queue.enqueue(item("b", "high", 1));
    const now = new Date();

    const edited = queue.resolve({
      reviewItemId: "a",
      reviewerId: "ana",
      action: { kind: "edit_and_send", editedBodyText: "Better text" },
      now,
    });
    const rejected = queue.resolve({
      reviewItemId: "b",
      reviewerId: "ana",
      action: { kind: "reject", note: "Needs legal" },
      now,
    });

    expect(edited.replyToSend?.bodyText).toBe("Better text");
    expect(rejected.replyToSend).toBeNull();
    expect(queue.exportFeedbackForEvaluation().every((f) => f.modelDraftWasCorrected)).toBe(true);
  });
});
