/**
 * LLM decision observability: tracing what the AI proposed and what the
 * deterministic engine decided, side by side.
 *
 * This is NOT application tracing (latency, HTTP spans). It answers the
 * questions that matter for an agentic system in production:
 *
 *   - Which prompt version and model produced this output?
 *   - What exactly did the model return, raw and parsed, and how confident was it?
 *   - Did the output pass schema validation? Which guardrails fired?
 *   - What did the model propose, and what did the rules decide instead?
 *
 * The last one is the key metric: the RULE OVERRIDE RATE, how often the
 * decision engine refused to send what the model drafted. Watched per intent
 * and per prompt version, it tells you when a prompt change made things worse,
 * when an intent is ready for more automation, and when to reach for the kill switch.
 *
 * Attribute names follow the OpenTelemetry GenAI semantic conventions
 * (`gen_ai.*`) where one exists, and an `ar.*` namespace for domain fields, so
 * these records can later be exported to any OTel-compatible backend without
 * renaming anything. No library is installed: the tracer is a tiny interface.
 */

export type ModelOperation = "classify_intent" | "draft_reply";

/** One model call, as a flat record of OTel-style attributes. */
export interface ModelCallTrace {
  readonly correlationId: string;
  readonly recordedAt: Date;
  readonly attributes: {
    readonly "gen_ai.operation.name": "chat";
    readonly "gen_ai.provider.name": string;
    readonly "gen_ai.request.model": string;
    readonly "ar.model_call.purpose": ModelOperation;
    readonly "ar.prompt.id": string;
    readonly "ar.prompt.version": string;
    readonly "ar.output.raw": string;
    readonly "ar.output.parsed": unknown;
    readonly "ar.output.confidence": number | null;
    readonly "ar.output.schema_valid": boolean;
    readonly "ar.guardrails.fired": readonly string[];
  };
}

/** What the model proposed next to what the engine decided, for one email. */
export interface DecisionTrace {
  readonly correlationId: string;
  readonly recordedAt: Date;
  readonly modelProposedIntent: string;
  readonly modelIntentConfidence: number;
  readonly effectiveIntent: string;
  /** The model always proposes "send my draft"; true if a draft existed. */
  readonly modelProposedSendingADraft: boolean;
  readonly engineRoute: string;
  /** True when the model drafted a reply and the rules did not let it go out automatically. */
  readonly rulesOverrodeModel: boolean;
  readonly reasons: readonly string[];
}

export interface LlmDecisionTracer {
  recordModelCall(trace: ModelCallTrace): void;
  recordDecision(trace: DecisionTrace): void;
}

/** Keeps traces in memory and computes the override rate. Used by tests and the demo. */
export class InMemoryLlmDecisionTracer implements LlmDecisionTracer {
  readonly modelCalls: ModelCallTrace[] = [];
  readonly decisions: DecisionTrace[] = [];

  recordModelCall(trace: ModelCallTrace): void {
    this.modelCalls.push(trace);
  }

  recordDecision(trace: DecisionTrace): void {
    this.decisions.push(trace);
  }

  /** Share of model drafts the rules refused to auto-send. */
  ruleOverrideRate(): number {
    const withDraft = this.decisions.filter((decision) => decision.modelProposedSendingADraft);
    if (withDraft.length === 0) return 0;
    return withDraft.filter((decision) => decision.rulesOverrodeModel).length / withDraft.length;
  }
}

/** Writes one JSON line per trace: easy to ship to any log pipeline or OTel collector. */
export class ConsoleLlmDecisionTracer implements LlmDecisionTracer {
  recordModelCall(trace: ModelCallTrace): void {
    console.log(JSON.stringify({ type: "llm.model_call", ...trace }));
  }

  recordDecision(trace: DecisionTrace): void {
    console.log(JSON.stringify({ type: "llm.decision", ...trace }));
  }
}
