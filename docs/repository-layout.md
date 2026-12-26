# Repository layout

Where everything lives. The `src` folders follow the ports and adapters layers described in the README.

```
src/
  core/              pure, deterministic logic: every safety decision lives here
    domain/          shared types: intents, routes, side effects, replies
    evidence/        evidence bundle: facts with source and confidence
    policy/          policy as code and pre-approved templates
    guardrails/      input and output guardrails
    decision/        decision engine and intent resolution
    ingestion/       email normalization and invoice resolution
    events/          out-of-order protection (event ledger)
    lifecycle/       invoice and orphan lifecycles as XState state machines
  ports/             interfaces to the world: model, tools, mailer, reminders, audit, tracer
  application/       use cases orchestrating the core through ports
    inboundEmail/    the end-to-end email pipeline, intent classification, evidence collection
    paymentEvents/   payment provider webhook handling
    orphans/         orphan queue and reconciliation
    review/          human review queue and review SLA
    actions/         single action gateway (idempotency, outbox, kill switch)
    lifecycle/       running lifecycle machines and the reminder scheduler backed by them
  adapters/          implementations of the ports (fakes and in-memory here)
    languageModels/  mock model and deliberately wrong model
    fictional/       synthetic systems of record for INV-1042
    inMemory/        audit log, thread state, kill switch, SLA notifier
    observability/   LLM decision tracers
  composition/       composition root
apps/
  cli/               console demo of the three emails
  web/               static demo page (Vite), deployable to Vercel
evals/               labeled scenarios, deterministic scorers, eval runner with release gates
tests/
  golden/            the three core scenario emails
  adversarial/       unsafe and edge cases
  unit/core/         policy, guardrails, state machines
  unit/application/  review queue, SLA, tracing
  evals/             release gates also enforced inside npm test
docs/adr/            architecture decision records
```

See [`docs/adr`](adr) for the reasoning behind the main design decisions.

Back to the [README](../README.md).
