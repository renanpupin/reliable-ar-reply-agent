import type { ReviewSlaBreach, ReviewSlaNotifier } from "../../ports/reviewSlaNotifier.ts";

/** Mock notifier: records breaches so tests and the demo can see them. */
export class RecordingReviewSlaNotifier implements ReviewSlaNotifier {
  readonly notifiedBreaches: ReviewSlaBreach[] = [];

  notifyBreach(breach: ReviewSlaBreach): Promise<void> {
    this.notifiedBreaches.push(breach);
    return Promise.resolve();
  }
}
