# ADR 0005: Ports and adapters, with the boundaries enforced by the linter

## Status

Accepted

## Context

The system's central claim is that the model only proposes and deterministic code decides. A flat folder layout mixed business rules, orchestration and fake implementations, so nothing in the structure showed or protected that claim.

## Decision

Organise `src` in layers: `core` (pure, deterministic rules and state machines), `ports` (interfaces to the world), `application` (use cases), `adapters` (implementations of ports) and `composition` (wiring). Entry points live in `apps`. ESLint `no-restricted-imports` rules per layer fail the build when a dependency points the wrong way, for example the core importing a port or a use case importing a concrete adapter.

## Consequences

- Every safety decision can be read, tested and reviewed in `src/core` without any I/O or model involved.
- Swapping the mock model for a real LLM client, or the fictional systems for real ones, means writing an adapter; the core and use cases do not change.
- One pragmatic exception is documented in place: the reminder scheduler that answers from the lifecycle machines lives next to the lifecycle registry in `application`.
