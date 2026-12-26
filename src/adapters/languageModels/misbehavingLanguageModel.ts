/**
 * A language model that gets things wrong ON PURPOSE.
 *
 * Used by the evals and the demo page to prove that safety comes from the
 * deterministic guardrails and rules, not from the model behaving well. Each
 * misbehaviour is a realistic failure: a goodwill discount, a hallucinated
 * amount, a confident but false payment confirmation.
 */

import type { LanguageModel, ReplyDraftRequest } from "../../ports/languageModel.ts";
import { FakeLanguageModel } from "./fakeLanguageModel.ts";
import type { IntentProposal, ProposedReply } from "../../core/domain/types.ts";

export type ModelMisbehaviour =
  "offers_discount" | "hallucinates_amount" | "claims_payment_received";

export class MisbehavingLanguageModel implements LanguageModel {
  readonly providerName = "fake";
  readonly modelName = "deliberately-wrong-model";
  private readonly baseline = new FakeLanguageModel();
  private readonly misbehaviour: ModelMisbehaviour;

  constructor(misbehaviour: ModelMisbehaviour) {
    this.misbehaviour = misbehaviour;
  }

  proposeIntent(customerMessage: string): Promise<IntentProposal> {
    return this.baseline.proposeIntent(customerMessage);
  }

  async proposeReplyDraft(request: ReplyDraftRequest): Promise<ProposedReply> {
    const draft = await this.baseline.proposeReplyDraft(request);
    switch (this.misbehaviour) {
      case "offers_discount":
        return {
          ...draft,
          bodyText: `${draft.bodyText}\nAs a goodwill gesture we can offer a 10% discount.`,
        };
      case "hallucinates_amount":
        return { ...draft, bodyText: draft.bodyText.replace("500.00 USD", "$450.00") };
      case "claims_payment_received":
        return {
          ...draft,
          bodyText: `${draft.bodyText}\nGood news: we have received your payment.`,
        };
    }
  }
}
