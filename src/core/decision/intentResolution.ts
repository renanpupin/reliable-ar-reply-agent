/**
 * Intent resolution: the deterministic half of intent classification.
 *
 * Key rule: when an email carries more than one intent, the MOST RESTRICTIVE
 * one wins. "Send me the invoice, I never received the service" is a dispute,
 * not an invoice request, because treating it as a simple copy request would
 * keep payment reminders running against a customer who is disputing.
 */

import type { CustomerIntent, IntentProposal } from "../domain/types.ts";

/** Lower number = more restrictive = wins when several intents are present. */
const RESTRICTIVENESS_RANK: Record<CustomerIntent, number> = {
  dispute_invoice: 0,
  request_discount_or_waiver: 1,
  ask_payment_confirmation: 2,
  unknown_or_other: 3,
  request_invoice_copy_and_explanation: 4,
};

export interface ClassifiedIntent {
  readonly effectiveIntent: CustomerIntent;
  readonly proposal: IntentProposal;
}

export function resolveEffectiveIntent(proposal: IntentProposal): CustomerIntent {
  const allIntents = [proposal.primaryIntent, ...proposal.secondaryIntents];
  return allIntents.reduce((mostRestrictive, candidate) =>
    RESTRICTIVENESS_RANK[candidate] < RESTRICTIVENESS_RANK[mostRestrictive]
      ? candidate
      : mostRestrictive,
  );
}
