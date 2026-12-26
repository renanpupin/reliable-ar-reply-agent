import { describe, expect, it } from "vitest";
import type { ReviewItem } from "../../../src/application/review/humanReviewQueue.ts";
import { HumanReviewQueue } from "../../../src/application/review/humanReviewQueue.ts";
import { RecordingReviewSlaNotifier } from "../../../src/adapters/inMemory/recordingReviewSlaNotifier.ts";
import { ReviewSlaMonitor } from "../../../src/application/review/reviewSla.ts";

const createdAt = new Date("2026-12-26T12:00:00Z");
const minutesLater = (minutes: number) => new Date(createdAt.getTime() + minutes * 60_000);

function reviewItem(id: string, risk: ReviewItem["risk"]): ReviewItem {
  return {
    reviewItemId: id,
    inboundMessageId: `m-${id}`,
    invoiceNumber: "INV-1042",
    route: "draft_for_human_review",
    risk,
    customerMessageRedacted: "...",
    evidenceSummary: [],
    draft: null,
    reasonsForHumanReview: ["Customer policy: disputes require approval."],
    createdAt,
  };
}

describe("Review SLA", () => {
  it("notifies when a high-risk review is still pending after its deadline", async () => {
    const queue = new HumanReviewQueue();
    const notifier = new RecordingReviewSlaNotifier();
    const monitor = new ReviewSlaMonitor({ queue, notifier });
    queue.enqueue(reviewItem("dispute", "high"));
    queue.enqueue(reviewItem("routine", "low"));

    expect(await monitor.checkForBreaches(minutesLater(29))).toHaveLength(0);
    const breaches = await monitor.checkForBreaches(minutesLater(45));

    expect(breaches.map((breach) => breach.reviewItemId)).toEqual(["dispute"]);
    expect(notifier.notifiedBreaches[0]?.minutesOverdue).toBe(15);
  });

  it("notifies each breach only once, and never for items already reviewed", async () => {
    const queue = new HumanReviewQueue();
    const notifier = new RecordingReviewSlaNotifier();
    const monitor = new ReviewSlaMonitor({ queue, notifier });
    queue.enqueue(reviewItem("a", "high"));
    queue.enqueue(reviewItem("b", "high"));
    queue.resolve({
      reviewItemId: "b",
      reviewerId: "ana",
      action: { kind: "approve_as_drafted" },
      now: minutesLater(10),
    });

    await monitor.checkForBreaches(minutesLater(60));
    await monitor.checkForBreaches(minutesLater(61));

    expect(notifier.notifiedBreaches.map((breach) => breach.reviewItemId)).toEqual(["a"]);
  });
});
