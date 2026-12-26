# ADR 0001: The language model proposes, deterministic code decides

## Status

Accepted

## Context

Replies about invoices carry financial and legal weight. Language models are fluent but can be wrong with confidence and can be manipulated by text inside the emails they read.

## Decision

The model has two jobs, both returning proposals: classify intent and draft wording. Everything that determines safety (which facts are true, what is allowed, whether a reply is sent, which side effects happen) is decided by deterministic code: the policy engine, the output guardrails and the decision engine.

## Consequences

- Safety does not depend on prompt quality or model version; swapping models changes wording quality, not what can happen.
- Every decision is reproducible and explainable from its inputs.
- Some replies a human would consider fine still go to review. We accept lower automation in exchange for a near-zero unsafe-send rate, and recover automation with data (shadow mode, approval rates).
