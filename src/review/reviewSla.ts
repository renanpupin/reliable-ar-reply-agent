/**
 * Review SLA: a human in the loop must not become a silent bottleneck.
 *
 * Every review item gets a deadline based on its risk. A scheduled check finds
 * items still pending past their deadline and fires a notification (here a
 * mock that records it; in production a pager, Slack channel or on-call
 * rotation). Each breach is notified once, so the check can run every minute.
 *
 * Why it matters here: a dispute acknowledgement goes out in minutes, but the
 * customer is waiting for the real answer. The SLA makes that wait visible and owned.
 */

import type { RiskLevel } from "../domain/types.ts";
import type { HumanReviewQueue, ReviewItem } from "./humanReviewQueue.ts";

/** Minutes a reviewer has before the item is considered late. */
export const REVIEW_SLA_MINUTES_BY_RISK: Record<RiskLevel, number> = {
  high: 30,
  medium: 120,
  low: 480,
};

export interface ReviewSlaBreach {
  readonly reviewItemId: string;
  readonly risk: RiskLevel;
  readonly deadline: Date;
  readonly minutesOverdue: number;
}

export interface ReviewSlaNotifier {
  notifyBreach(breach: ReviewSlaBreach): Promise<void>;
}

/** Mock notifier: records breaches so tests and the demo can see them. */
export class RecordingReviewSlaNotifier implements ReviewSlaNotifier {
  readonly notifiedBreaches: ReviewSlaBreach[] = [];

  notifyBreach(breach: ReviewSlaBreach): Promise<void> {
    this.notifiedBreaches.push(breach);
    return Promise.resolve();
  }
}

export function reviewDeadlineFor(
  item: ReviewItem,
  slaMinutesByRisk = REVIEW_SLA_MINUTES_BY_RISK,
): Date {
  return new Date(item.createdAt.getTime() + slaMinutesByRisk[item.risk] * 60_000);
}

export class ReviewSlaMonitor {
  private readonly alreadyNotified = new Set<string>();
  private readonly queue: HumanReviewQueue;
  private readonly notifier: ReviewSlaNotifier;
  private readonly slaMinutesByRisk: Record<RiskLevel, number>;

  constructor(params: {
    queue: HumanReviewQueue;
    notifier: ReviewSlaNotifier;
    slaMinutesByRisk?: Record<RiskLevel, number>;
  }) {
    this.queue = params.queue;
    this.notifier = params.notifier;
    this.slaMinutesByRisk = params.slaMinutesByRisk ?? REVIEW_SLA_MINUTES_BY_RISK;
  }

  /** Run on a schedule (e.g. every minute). Notifies each overdue item once. */
  async checkForBreaches(now: Date): Promise<readonly ReviewSlaBreach[]> {
    const newBreaches: ReviewSlaBreach[] = [];
    for (const item of this.queue.listPendingByPriority()) {
      const deadline = reviewDeadlineFor(item, this.slaMinutesByRisk);
      if (now <= deadline || this.alreadyNotified.has(item.reviewItemId)) continue;
      const breach: ReviewSlaBreach = {
        reviewItemId: item.reviewItemId,
        risk: item.risk,
        deadline,
        minutesOverdue: Math.floor((now.getTime() - deadline.getTime()) / 60_000),
      };
      await this.notifier.notifyBreach(breach);
      this.alreadyNotified.add(item.reviewItemId);
      newBreaches.push(breach);
    }
    return newBreaches;
  }
}
