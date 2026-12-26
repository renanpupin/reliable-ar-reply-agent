/**
 * The language model boundary.
 *
 * The model has exactly two jobs, and both return PROPOSALS:
 *   1. proposeIntent: what does the customer want?
 *   2. proposeReplyDraft: what words would answer them, citing evidence?
 *
 * Nothing the model returns is acted on directly. Intent proposals are checked
 * against confidence thresholds; reply drafts are checked by output guardrails;
 * the decision engine (plain code) decides what happens.
 *
 * The deterministic `FakeLanguageModel` (in adapters) keeps tests and the demo so the tests and the demo are
 * reproducible. A real implementation would call an LLM with a structured
 * output schema and validate the response against the same TypeScript types.
 */

import type { IntentProposal, ProposedReply } from "../core/domain/types.ts";
import type { EvidenceBundle } from "../core/evidence/evidenceBundle.ts";
import type { PermittedResponseKind } from "../core/policy/policyRules.ts";

export interface ReplyDraftRequest {
  readonly customerMessage: string;
  readonly responseKind: PermittedResponseKind;
  readonly evidence: EvidenceBundle;
  readonly invoiceNumber: string;
}

/**
 * Versioned prompt identifiers. Every trace records which prompt produced an
 * output, so a regression can be tied to the prompt change that caused it.
 */
export const PROMPT_VERSIONS = {
  classifyIntent: { id: "ar.classify_customer_intent", version: "v1" },
  draftReply: { id: "ar.draft_grounded_reply", version: "v1" },
} as const;

export interface LanguageModel {
  /** Provider and model name, recorded on every trace. */
  readonly providerName: string;
  readonly modelName: string;
  proposeIntent(customerMessage: string): Promise<IntentProposal>;
  proposeReplyDraft(request: ReplyDraftRequest): Promise<ProposedReply>;
}
