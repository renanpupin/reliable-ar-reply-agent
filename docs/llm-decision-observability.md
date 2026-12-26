# LLM decision observability

How every model call and every decision is traced, and why the rule override rate is the key metric.

Separate from application tracing, every model call becomes its own trace record: prompt id and version, provider and model, raw and parsed output, confidence, whether schema validation passed and which guardrails fired. Every decision also records what the model proposed next to what the engine decided, which gives the key metric for an agentic system: the **rule override rate**, how often deterministic rules refused to send what the model drafted. Watched per intent and per prompt version, it shows when a prompt change made things worse and when an intent is ready for more automation.

The tracer is a small port (`src/ports/llmDecisionTracer.ts`) with in-memory and console adapters and no third-party library. Attribute names follow the OpenTelemetry GenAI semantic conventions (`gen_ai.*`), with an `ar.*` namespace for domain fields, so records can be exported to any OTel-compatible backend later without renaming.

Back to the [README](../README.md).
