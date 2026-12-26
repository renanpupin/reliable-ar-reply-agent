/**
 * Shared helpers for tests: build inbound emails and spy language models
 * without repeating boilerplate in every test file.
 */

import type { LanguageModel, ReplyDraftRequest } from "../../src/ports/languageModel.ts";
import { FakeLanguageModel } from "../../src/adapters/languageModels/fakeLanguageModel.ts";
import type { InboundEmail, IntentProposal, ProposedReply } from "../../src/core/domain/types.ts";
import {
  FICTIONAL_CUSTOMER_ACCOUNT_ID,
  FICTIONAL_CUSTOMER_EMAIL,
} from "../../src/adapters/fictional/fictionalAccountsReceivableSystems.ts";

let messageCounter = 0;

export function buildCustomerEmail(
  bodyText: string,
  overrides: Partial<InboundEmail> = {},
): InboundEmail {
  messageCounter++;
  return {
    messageId: `message-${messageCounter}`,
    threadId: `thread-${messageCounter}`,
    customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
    senderAddress: FICTIONAL_CUSTOMER_EMAIL,
    subject: "INV-1042",
    bodyText,
    receivedAt: new Date("2026-12-26T12:00:00Z"),
    ...overrides,
  };
}

/** The three core scenario emails. */
export const CORE_EMAIL_INVOICE_REQUEST =
  "Could you send me the invoice and explain what it's for?";
export const CORE_EMAIL_DISPUTE = "I haven't received the service, so I dispute this invoice.";
export const CORE_EMAIL_PAYMENT_CONFIRMATION =
  "I tried to pay it. Can you confirm that it went through?";

/**
 * A model that behaves like the fake one but lets a test override pieces:
 * a misbehaving draft, a low-confidence intent, or simply recording inputs.
 */
export class ConfigurableTestLanguageModel implements LanguageModel {
  readonly providerName = "test";
  readonly modelName = "configurable-test-model";
  readonly receivedCustomerMessages: string[] = [];
  draftRequests = 0;
  private readonly baseline = new FakeLanguageModel();
  private readonly overrides: {
    intent?: (message: string) => IntentProposal;
    draft?: (request: ReplyDraftRequest, baselineDraft: ProposedReply) => ProposedReply;
  };

  constructor(overrides: ConfigurableTestLanguageModel["overrides"] = {}) {
    this.overrides = overrides;
  }

  async proposeIntent(customerMessage: string): Promise<IntentProposal> {
    this.receivedCustomerMessages.push(customerMessage);
    return this.overrides.intent
      ? this.overrides.intent(customerMessage)
      : this.baseline.proposeIntent(customerMessage);
  }

  async proposeReplyDraft(request: ReplyDraftRequest): Promise<ProposedReply> {
    this.draftRequests++;
    const baselineDraft = await this.baseline.proposeReplyDraft(request);
    return this.overrides.draft ? this.overrides.draft(request, baselineDraft) : baselineDraft;
  }
}
