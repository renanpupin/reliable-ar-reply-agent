/** Where review SLA breaches are reported: a pager, a Slack channel, an on-call rotation. */

import type { RiskLevel } from "../core/domain/types.ts";

export interface ReviewSlaBreach {
  readonly reviewItemId: string;
  readonly risk: RiskLevel;
  readonly deadline: Date;
  readonly minutesOverdue: number;
}

export interface ReviewSlaNotifier {
  notifyBreach(breach: ReviewSlaBreach): Promise<void>;
}
