# Improvement opportunities

Beyond the scope of this reference design, these are the next steps I would consider for a production system at scale.

**Agent quality and evaluation**

- An evaluation harness that replays thousands of labelled emails on every prompt, model or policy change, reporting unsafe-send rate, intent accuracy and approval rate as release gates in CI.
- A second, independent "judge" model as an additional output check, calibrated against reviewer decisions, never replacing the deterministic layer.
- Structured outputs with constrained decoding, so drafts are always schema-valid and claims always reference fact ids.
- Confidence calibration (for example temperature scaling or conformal prediction) so thresholds mean the same thing across models.
- Active learning: reviewer edits become fine-tuning or few-shot data; disagreement clusters drive new test cases.
- A continuous red-team program for prompt injection, with canary emails in production.

**Architecture and reliability**

- Durable workflow execution (for example Temporal) so each email is a resumable workflow and the state machine's timers ("hold reminders for 3 days", "review overdue") survive restarts.
- Payment provider webhooks as the primary source of truth (the handler here is the seed), with periodic reconciliation against provider reports, so `unknown` resolves itself and triggers a follow-up automatically.
- Orphan matching beyond invoice numbers: amount, payer reference and fuzzy customer matching, with a reviewer UI for suggested matches.
- Event sourcing for invoice and conversation state, giving a complete, replayable history for audits and debugging.
- A policy engine such as OPA or Cedar, with policies versioned per tenant and every decision recording the policy version used.
- Per-tenant autonomy ladders and budgets, with automatic de-escalation when quality metrics drift.

**Operations and governance**

- Export the decision traces through an OpenTelemetry collector to an LLM observability backend, adding token cost, latency and drift dashboards, and linking them to application traces for each email, tool call and action.
- Statistical process control on rejection rates and complaint signals, wired to the kill switch.
- PII tokenization through a vault, data retention policies, and access controls on the review queue.
- Compliance by design: contact-frequency limits and time-of-day rules for outreach, and consumer-debt regulations (for example FDCPA and Regulation F in the US) if the product ever serves consumer accounts.

**Product**

- Multilingual replies with language detection, and tone adapted to the customer relationship.
- Richer context: CRM history, contract terms and previous disputes in the evidence bundle.
- Experiments on reply wording measured against time-to-payment and customer satisfaction, within the same guardrails.
- Agent-to-agent handling when the customer's accounts payable is itself automated.

Back to the [README](../README.md).
