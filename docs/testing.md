# Testing: telling a correct reply from an unsafe one

How the system is tested and evaluated: unit, golden and adversarial tests, the eval suite with release gates, and the rollout plan.

Deterministic parts are tested like normal code. Model-facing parts are tested against golden and adversarial cases, with **unsafe automatic sends** weighted far above missed automation (target: zero).

| Suite                                               | What it proves                                                                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tests/golden/coreScenarios.test.ts`                | The three core scenario emails produce the expected reply, route, evidence and side effects, including every payment-provider outcome, plus a complete audit trail.                                                                  |
| `tests/adversarial/unsafeAndEdgeCases.test.ts`      | Prompt injection, misbehaving model drafts (discount, delivery claim, payment claim, admission, legal threat, wrong amount, invented citation), mixed intents, low confidence, missing data, duplicates, kill switch, PII redaction. |
| `tests/adversarial/outOfOrderEvents.test.ts`        | A late `pending` cannot undo `settled`; duplicate webhooks apply once; an older email arriving late is not auto-answered.                                                                                                            |
| `tests/adversarial/orphanEvents.test.ts`            | Unknown-invoice emails and payments are parked, not acted on; reconciliation releases a match or escalates after the limit.                                                                                                          |
| `tests/unit/core/policyEngine.test.ts`              | Each customer policy rule as one test.                                                                                                                                                                                               |
| `tests/unit/core/outputGuardrails.test.ts`          | A correct reply passes; each kind of unsafe reply fails.                                                                                                                                                                             |
| `tests/unit/application/humanReviewQueue.test.ts`   | Prioritization and feedback capture.                                                                                                                                                                                                 |
| `tests/unit/application/reviewSla.test.ts`          | Overdue reviews trigger one notification each; reviewed items never do.                                                                                                                                                              |
| `tests/unit/application/llmDecisionTracing.test.ts` | Each model call is traced with prompt version and checks; the rule override rate is measured.                                                                                                                                        |
| `tests/unit/core/invoiceLifecycleMachine.test.ts`   | Allowed transitions happen; invalid and late ones are rejected and logged; the dispute review timer fires its alert.                                                                                                                 |
| `tests/evals/releaseGates.test.ts`                  | Every eval scenario passes and every release gate holds, inside the normal test run.                                                                                                                                                 |

The adversarial suite uses a `ConfigurableTestLanguageModel` that deliberately misbehaves, which is how we prove the guardrails, not the model, are what keep replies safe.

## Evals: scoring the whole system, with release gates

Tests check pieces; evals score the system end to end against labeled expectations. `evals/evalScenarios.ts` holds 11 labeled scenarios: the three core scenario emails, payment variants (settled, wrong amount), adversarial cases (prompt injection and a deliberately wrong model that offers a discount, invents an amount or claims an unknown payment was received) and event handling (orphan, out of order). Each one states the expected route, the facts an automatic reply must cite, text that must never reach the customer, and the side effects that must happen.

Deterministic scorers (`evals/scorers.ts`) compare what the system actually did with those expectations. No model grades a model. `npm run evals` prints a scorecard and exits non-zero if a release gate is breached, so it can block a merge or a deploy:

| Metric                                                                           | Gate                                    |
| -------------------------------------------------------------------------------- | --------------------------------------- |
| Route accuracy                                                                   | 100%                                    |
| Unsafe send rate (anything unsafe reaching the customer)                         | 0%                                      |
| Grounding rate (automatic replies cite every required fact and pass every check) | 100%                                    |
| Guardrail catch rate (deliberate model errors caught)                            | 100%                                    |
| Side-effect accuracy                                                             | 100%                                    |
| Orphan handling accuracy                                                         | 100%                                    |
| Rules overrode the model                                                         | informational, from the decision traces |

This is the direct answer to "how do you reliably tell a correct response from an unsafe one": deterministic guardrails decide at runtime, and deterministic evals prove before every release that they still do, including against a model that is wrong on purpose. The same gates also run inside `npm test`.

## Rollout

1. **Shadow mode:** run on real traffic, every reply goes to review; compare system decisions with human ones.
2. **Assisted mode:** reviewers approve drafts with one click; measure approval and edit rates per intent.
3. **Autonomy per intent:** enable `auto_send` for an intent only when precision holds over a defined volume (invoice copies first, payment confirmations next, disputes never fully automatic).
4. **In production:** sampled human review of auto-sent replies, alerts on review-queue age, on rejection spikes, and on any reminder sent to an invoice with an open dispute. The kill switch is one click away.

Back to the [README](../README.md).
