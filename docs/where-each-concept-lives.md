# Where each concept lives

A map from every concept in the design to the file that implements it.

| Concept                                                                                 | File                                                              |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Domain vocabulary (types, routes, side effects)                                         | `src/core/domain/types.ts`                                        |
| Evidence bundle (facts with source and confidence)                                      | `src/core/evidence/evidenceBundle.ts`                             |
| Policy as code, per-customer config                                                     | `src/core/policy/policyRules.ts`                                  |
| Pre-approved templates                                                                  | `src/core/policy/preApprovedTemplates.ts`                         |
| Input guardrails (prompt injection, PII redaction)                                      | `src/core/guardrails/inputGuardrails.ts`                          |
| Output guardrails (grounding, amounts, forbidden topics, schema)                        | `src/core/guardrails/outputGuardrails.ts`                         |
| Decision engine (ordered, fail-closed rules)                                            | `src/core/decision/decisionEngine.ts`                             |
| Most-restrictive-intent rule                                                            | `src/core/decision/intentResolution.ts`                           |
| Ingestion, quoted-history stripping, invoice resolution                                 | `src/core/ingestion/emailIngestion.ts`                            |
| Out-of-order protection (per-invoice event versions)                                    | `src/core/events/invoiceEventLedger.ts`                           |
| Invoice and orphan lifecycles (XState)                                                  | `src/core/lifecycle/`                                             |
| Language model boundary (proposals only)                                                | `src/ports/languageModel.ts`                                      |
| Read-only tool interfaces (no write methods exist)                                      | `src/ports/readOnlyTools.ts`                                      |
| Other ports (mailer, reminders, audit, tracer, kill switch, thread state, SLA notifier) | `src/ports/`                                                      |
| End-to-end orchestration, read top to bottom                                            | `src/application/inboundEmail/accountsReceivableReplyPipeline.ts` |
| Intent classification and tool plan per intent                                          | `src/application/inboundEmail/`                                   |
| Payment provider webhook handling (orphan + ordering + apply)                           | `src/application/paymentEvents/paymentProviderEventHandler.ts`    |
| Orphan events (park, reconcile, escalate)                                               | `src/application/orphans/orphanEventQueue.ts`                     |
| Human review queue and review SLA                                                       | `src/application/review/`                                         |
| Single action gateway (idempotency, outbox, kill switch)                                | `src/application/actions/actionGateway.ts`                        |
| Lifecycle registry and reminder scheduler backed by the state machine                   | `src/application/lifecycle/invoiceLifecycleRegistry.ts`           |
| Mock model and deliberately wrong model                                                 | `src/adapters/languageModels/`                                    |
| Fictional systems of record (INV-1042)                                                  | `src/adapters/fictional/fictionalAccountsReceivableSystems.ts`    |
| In-memory audit log, thread state, kill switch, SLA notifier                            | `src/adapters/inMemory/`                                          |
| LLM decision tracers (in memory and console)                                            | `src/adapters/observability/llmDecisionTracers.ts`                |
| Composition root                                                                        | `src/composition/composeSystem.ts`                                |

Back to the [README](../README.md).
