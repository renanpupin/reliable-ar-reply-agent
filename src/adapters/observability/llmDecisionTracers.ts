/** Tracer implementations: in memory (tests, demo, override rate) and console (JSON lines). */

import type {
  DecisionTrace,
  LlmDecisionTracer,
  ModelCallTrace,
} from "../../ports/llmDecisionTracer.ts";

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
