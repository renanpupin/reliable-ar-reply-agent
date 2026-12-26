# Reliable autonomous email replies for accounts receivable

A fictional reference design showing how an AI agent can answer customer emails about invoices **without ever sending an unsafe reply**.

> **The model proposes. Deterministic code decides.**

**How to read this:** the first part is the reasoning (about one page): what is sent automatically, what goes to a human, and why. Everything after the divider is the proof: the technical design, code and tests that implement that reasoning.

All data is synthetic (invoice `INV-1042`, $500, software support). Implementations are deliberately small or stubbed: the goal is to make every engineering concept visible, named and tested, not to ship production code.

## The reasoning: three emails, three decisions

The fictional facts: invoice INV-1042 is $500 for software support. The ERP confirms the amount, description and unpaid balance, and the PDF exists. The support system has **no evidence** the service was delivered. Policy allows copies and factual explanations; disputes and discounts need approval; reminders stop during a dispute. The payment provider can answer **unknown**.

The rule behind every decision: **send automatically only what is fully backed by systems of record and allowed by policy; protect the customer immediately; give everything else to a human with the evidence.**

| Email                                                           | Evidence retrieved                                                            | Route                                                                                       | Side effects (immediate)           |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1. "Could you send me the invoice and explain what it's for?"   | ERP amount, description, balance; invoice PDF; support (no delivery evidence) | **Auto send**                                                                               | none                               |
| 2. "I haven't received the service, so I dispute this invoice." | ERP; PDF; support (no delivery evidence); payment status                      | **Human review** of the resolution, plus a **pre-approved acknowledgement** sent right away | pause reminders, open dispute case |
| 3. "I tried to pay it. Can you confirm that it went through?"   | ERP; payment provider, retried with backoff                                   | Depends on the provider (below)                                                             | depends                            |

**Email 1 (auto-sent).** Every claim comes from the ERP and the document store, and policy allows copies and factual explanations. The reply never says the service was delivered, because support has no evidence of it.

> Please find attached invoice INV-1042. It is for Software support, for a total of 500.00 USD. The current unpaid balance is 500.00 USD.

**Email 2 (acknowledged now, resolved by a human).** Disputes require approval, and the system cannot confirm or reject the claim. Pausing reminders is required and harmless, so it happens immediately. The acknowledgement is a fixed, legally pre-approved template the model never writes: it commits to nothing and admits nothing.

> Thank you for letting us know. We've recorded your dispute on invoice INV-1042 and paused payment reminders while our team reviews it. We'll get back to you once the review is complete.

**Email 3 (depends on what we actually know).**

| Payment provider says                          | Route        | Reply                                                                     | Reminders       |
| ---------------------------------------------- | ------------ | ------------------------------------------------------------------------- | --------------- |
| `confirmed_settled`                            | Auto send    | Thank you, payment received                                               | Stopped         |
| `unknown` or `not_found` (first time)          | Auto send    | We can't confirm it yet; please send the receipt or transaction reference | Held for 3 days |
| `unknown` or `not_found` (customer asks again) | Human review | Draft for the reviewer                                                    | Held            |
| `confirmed_amount_mismatch`                    | Human review | Draft for the reviewer                                                    | Held            |

The system never tells a customer "you didn't pay". A pending transfer looks exactly like a missing one.

---

## The agentic structure at a glance

```mermaid
flowchart TD
    A[Inbound customer email] --> B[Ingestion<br/>strip quoted history, redact PII,<br/>resolve invoice, load thread state]
    B --> C{Input guardrail<br/>prompt injection?}
    C -- suspected --> ESC[ESCALATE to specialist<br/>protective side effects only]
    C -- clean --> D[Agent: intent classifier<br/>LLM PROPOSES intent + confidence]
    B -. older than last handled .-> OOO[Out of order<br/>never auto-sent]
    OOO -.-> L
    D --> E[Agent: evidence collector<br/>READ-ONLY tools, fixed plan per intent]
    E --> E1[(ERP)]
    E --> E2[(Invoice PDF store)]
    E --> E3[(Support system)]
    E --> E4[(Payment provider<br/>may return UNKNOWN)]
    E --> F[Evidence bundle<br/>every fact has source + confidence]
    F -- no known invoice --> ORPH[Orphan queue<br/>never answered, retried,<br/>then human]
    ORPH -. limit reached .-> L
    F --> G[Policy engine<br/>business rules as code]
    G --> H[Agent: reply drafter<br/>LLM PROPOSES words, citing facts]
    H --> I[Output guardrails<br/>grounding, exact amounts,<br/>forbidden topics, schema]
    I --> J{Decision engine<br/>ordered rules, fails closed}
    G --> J
    J -- auto_send --> K[Action gateway<br/>idempotency, outbox, kill switch]
    J -- draft_for_human_review --> L[Human review queue<br/>approve / edit / reject<br/>SLA alert if late]
    J -- escalate --> ESC
    L -- approved or edited --> K
    L -- feedback --> M[(Evaluation set)]
    W[Payment provider webhooks] --> LED[Event ledger<br/>apply only newer events,<br/>park unknown invoices]
    LED --> K
    K --> N[Send reply / pause or hold reminders /<br/>open dispute case]
    K --> O[(Audit log<br/>append-only)]
    J --> O

    classDef model fill:#fde7c8,stroke:#c27a00,color:#000;
    classDef code fill:#d7ecff,stroke:#2b6cb0,color:#000;
    classDef human fill:#e6f6e6,stroke:#2f855a,color:#000;
    class D,H model;
    class B,C,E,F,G,I,J,K,O,OOO,ORPH,LED code;
    class L,ESC human;
```

Orange boxes are the only places a language model is involved, and both return **proposals**. Blue boxes are deterministic code. Green boxes are humans.

---

## The problem

Companies increasingly use autonomous agents to talk to customers about unpaid invoices. Most incoming emails are routine ("send me the invoice"), and answering them instantly is valuable. But some are dangerous to answer automatically:

- A **dispute** has legal and financial consequences. One wrong sentence ("sorry for our mistake", "we'll waive it") creates exposure, and chasing a disputing customer with reminders damages the relationship.
- A **payment question** depends on a provider that sometimes cannot answer. Telling a customer who paid "we have no record of your payment" is as harmful as wrongly confirming a payment that never arrived.
- Language models are fluent and confident even when wrong. They can invent amounts, dates or delivery confirmations, and they can be manipulated by instructions hidden inside an email.

The challenge is therefore not "generate a good reply". It is **building a system that reliably tells a correct reply from an unsafe one, and acts accordingly**, at the scale of hundreds of agents.

### The fictional case

| Fact             | Value                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------- |
| Invoice          | INV-1042, $500.00, software support                                                                            |
| ERP              | confirms amount, description and unpaid balance                                                                |
| Document store   | invoice PDF available                                                                                          |
| Support system   | **no evidence** the service was delivered                                                                      |
| Customer policy  | copies and factual explanations allowed; disputes and discounts need approval; reminders stop during a dispute |
| Payment provider | can return **unknown**                                                                                         |

---

## The solution in plain language

1. **Read the email safely.** Remove quoted history and personal data, figure out which invoice it is about, remember what was said earlier in the conversation, and check whether the email is trying to manipulate the AI.
2. **Understand what the customer wants.** The AI proposes an intent with a confidence score. If an email carries more than one intent, the most cautious one wins: "send me the invoice, I never got the service" is a dispute.
3. **Gather the facts.** For each kind of request there is a fixed list of systems to check. The agent can only read; it cannot change anything.
4. **Apply the business rules.** Code decides what kind of reply is allowed, whether a human must approve it, and which protective actions must happen right away.
5. **Draft the words.** The AI writes the reply, and every factual sentence must point to the fact it relies on.
6. **Check the draft with code.** Is every claim backed by evidence? Do the amounts match exactly? Does it offer a discount, admit fault, claim delivery or say the customer didn't pay? Any problem means a human looks first.
7. **Decide and act.** Send automatically only when everything passed. Otherwise a reviewer gets the draft, the evidence and the reasons, and approves, edits or rejects it. Every action is recorded.
8. **Learn.** Reviewer edits and rejections become test cases, and automation expands only where the data shows it is safe.

---

## Manifesto

The principles behind every decision in this repository.

1. **The model proposes, code decides.** A language model may suggest what the customer wants and which words to use. Whether a reply may leave, and which side effects happen, is decided by plain, reviewable, testable code.
2. **Evidence before claims.** If a fact is not in the evidence bundle, the reply cannot say it. Every amount, status and description traces back to a system of record.
3. **Unknown is a valid answer.** "The payment provider does not know" is never converted into "paid" or "not paid". Uncertainty is carried through the system, not hidden.
4. **Fail closed.** Anything missing, ambiguous, suspicious or low-confidence moves the email toward a human, never toward automation.
5. **Protect the customer first.** Protective side effects (pausing reminders on a dispute, holding reminders when a payment is unclear) happen immediately, even when the reply waits for a human.
6. **Humans own risk.** Disputes, discounts, money mismatches and anything new go to people, with the draft, the evidence and the reasons in front of them.
7. **One door to the outside world.** Every side effect passes through a single action gateway with idempotency, an outbox, a kill switch and an audit record. The agent has no write access at all.
8. **Policy is code, not prompt.** Business rules are versioned, diffed, unit-tested and signed off by the business, per customer.
9. **Autonomy is earned with data.** An intent is automated only after shadow mode shows the system agrees with human reviewers, and it can be switched off in one click.
10. **Order by version, not by arrival.** Events and emails arrive late, twice or out of order. State changes only when an event is newer than what was already applied, and anything we cannot link to an invoice waits instead of being guessed.
11. **Readable over clever.** This code will be read by reviewers, auditors and on-call engineers under pressure. Names explain intent; comments explain why.

---

# The proof: technical implementation

The sections below show how the reasoning above is implemented and tested. Every concept is a named module with a focused test.

## Technical design

### Request flow

```mermaid
sequenceDiagram
    participant Mail as Mail provider
    participant P as Pipeline
    participant LLM as Language model
    participant T as Read-only tools
    participant Pol as Policy engine
    participant G as Guardrails
    participant D as Decision engine
    participant A as Action gateway
    participant R as Review queue

    Mail->>P: inbound email (message id)
    P->>P: idempotency check, ingest, redact
    P->>G: input guardrail (prompt injection)
    P->>LLM: propose intent
    LLM-->>P: intent + confidence (proposal)
    P->>T: fixed tool plan for intent
    T-->>P: facts with source + confidence
    P->>Pol: evaluate(intent, evidence, thread)
    Pol-->>P: permitted reply, approval needed, mandatory side effects
    P->>LLM: propose reply citing fact ids
    LLM-->>P: draft (proposal)
    P->>G: output guardrails(draft, evidence, verdict)
    P->>D: decide(all of the above, kill switch)
    D-->>P: route + reasons
    P->>A: apply side effects
    alt auto_send
        P->>A: send reply (idempotent, kill switch checked again)
    else review or escalate
        P->>R: draft + evidence summary + reasons
    end
```

### Architecture: ports and adapters

The code is organised so that the folder structure itself states the core principle: the part that decides is pure and depends on nothing else.

```mermaid
flowchart LR
    subgraph apps[apps: entry points]
        CLI[cli demo]
        WEB[web demo]
    end
    COMP[composition<br/>wires adapters into use cases]
    subgraph app[application: use cases]
        UC[inbound email pipeline<br/>payment events, orphans<br/>review queue, action gateway]
    end
    PORTS[ports<br/>interfaces to the world]
    subgraph core[core: pure, deterministic]
        CORE[policy, guardrails,<br/>decision engine, evidence,<br/>state machines]
    end
    ADP[adapters<br/>fake and in-memory implementations]
    apps --> COMP
    COMP --> UC
    COMP --> ADP
    UC --> PORTS
    UC --> CORE
    ADP --> PORTS
    PORTS --> CORE
```

- **`src/core`:** pure, deterministic logic with no I/O: domain types, evidence, policy, guardrails, the decision engine, intent resolution, the event ledger and the XState machines. Every safety decision lives here.
- **`src/ports`:** the interfaces the system needs from the outside world: language model, read-only tools, mailer, reminders, audit log, tracer, kill switch, thread state.
- **`src/application`:** the use cases that orchestrate the core through ports: the inbound email pipeline, payment webhook handling, orphan reconciliation, human review with SLA and the action gateway.
- **`src/adapters`:** implementations of the ports. Here they are fakes and in-memory versions (the mock model, the deliberately wrong model, fictional systems of record); in production they would be the LLM client, ERP, payment provider and mail service.
- **`src/composition`:** the composition root that wires adapters into use cases.
- **`apps`:** entry points: the console demo and the web demo.

The dependency rule is enforced by ESLint (`no-restricted-imports` per layer): the build fails if the core imports from ports, application or adapters, or if a use case imports a concrete adapter.

### Where each concept lives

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

### Decision engine rules (in order, first matching concern wins the route)

| #   | Condition                                                    | Route                                     |
| --- | ------------------------------------------------------------ | ----------------------------------------- |
| 1   | Prompt injection suspected                                   | `escalate` (protective side effects only) |
| 2   | Invoice or required evidence missing                         | `draft_for_human_review`                  |
| 3   | Intent confidence below the per-intent threshold             | `draft_for_human_review`                  |
| 4   | Policy requires approval                                     | `draft_for_human_review`                  |
| 5   | Any output guardrail violation                               | `draft_for_human_review`                  |
| 6   | Email arrived out of order (a newer one was already handled) | `draft_for_human_review`                  |
| 7   | Kill switch engaged                                          | `draft_for_human_review`                  |
| 8   | Everything passed                                            | `auto_send`                               |

Emails that cannot be linked to any known invoice are not answered at all: they are parked as orphans (see below).

Every decision carries the list of reasons that produced it. The reviewer, the audit log and the on-call engineer all read the same reasons.

### Guardrails

**Input** (`inputGuardrails.ts`): prompt-injection signals ("ignore previous instructions", "mark this invoice as paid", role reassignment, discount demands) and redaction of card numbers, bank accounts and phone numbers before any text reaches a model or a log. Detection is one layer; the structural defence is that the agent has no write tools and its output is checked by code.

**Output** (`outputGuardrails.ts`):

- **Schema:** non-empty subject and body, bounded length.
- **Grounding:** every claim cites at least one fact id that exists and that the policy allows for this reply.
- **Exact values:** every amount in the text matches an amount in the evidence (`$450` on a `$500` invoice is blocked).
- **Forbidden topics** (set by policy per case): discounts or waivers, admissions of fault, delivery claims without evidence, "payment received" unless settled, "you didn't pay" ever, new payment terms, legal threats.
- **Attachments:** only documents present in the evidence bundle.
- **Completeness:** no placeholders left in a reply.

### Human in the loop

Reviewers see the redacted message, the evidence summary with sources, the draft and the reasons. The queue is ordered by risk, then age. Approve, edit and reject are recorded as `ReviewerFeedback`; edits and rejections are the most valuable evaluation data the system produces, and the approval rate per intent is the metric that decides when automation can expand.

**Review SLA.** Each item gets a deadline by risk (high 30 minutes, medium 2 hours, low 8 hours). A scheduled `ReviewSlaMonitor` finds items still pending past their deadline and fires a notification once per breach (a recording mock here; a pager or Slack channel in production), so the human in the loop never becomes a silent bottleneck.

### Action gateway

The only code path that changes anything: send a reply, pause or hold reminders, stop reminders when paid, open a dispute case.

- **Idempotency:** keys derived from the inbound message id, so webhook retries and worker restarts never produce a second reply.
- **Outbox:** actions are recorded before dispatch; in production the outbox row commits in the same transaction as the decision.
- **Kill switch:** checked in the decision engine and again right before sending. Only human-approved replies may leave while it is engaged; protective side effects keep working.
- **Audit:** every action, sent or blocked.

---

### Invoice lifecycle as a state machine

Once disputes, payment holds, review deadlines and out-of-order events are involved, what may happen next depends on where the invoice is. Loose flags (`isDisputed`, `isPaid`, `heldUntil`) allow impossible combinations; a state machine makes them unrepresentable. The lifecycle is modelled with [XState](https://stately.ai/docs/xstate) v5:

```mermaid
stateDiagram-v2
    [*] --> awaiting_payment
    awaiting_payment --> disputed: DISPUTE_OPENED
    awaiting_payment --> payment_unconfirmed: PAYMENT_UNCONFIRMED_HOLD_REQUESTED
    awaiting_payment --> paid: PAYMENT_CONFIRMED
    payment_unconfirmed --> payment_unconfirmed: hold requested again (extends, never shortens)
    payment_unconfirmed --> awaiting_payment: HOLD_EXPIRY_CHECKED [hold has expired]
    payment_unconfirmed --> disputed: DISPUTE_OPENED
    payment_unconfirmed --> paid: PAYMENT_CONFIRMED
    state disputed {
        [*] --> awaiting_human_review
        awaiting_human_review --> review_overdue: after review SLA (alert emitted)
    }
    disputed --> awaiting_payment: DISPUTE_RESOLVED [customer must pay]
    disputed --> cancelled: DISPUTE_RESOLVED [invoice cancelled]
    disputed --> paid: PAYMENT_CONFIRMED
    paid --> [*]
    cancelled --> [*]
```

Why it is worth it here:

- **Invalid transitions simply do not happen.** A "hold reminders" request during a dispute, or anything after `paid`, has no transition, so it is rejected and logged instead of silently changing state. This is the second line of defence behind the event ledger's version check for out-of-order events.
- **Deterministic and pure.** Same state plus same event gives the same result; the model never touches it. Orphans use the same idea through XState's pure `transition` function (parked, matched or escalated after the attempt limit).
- **Timers are part of the model.** The dispute review SLA is a delayed transition that emits an alert; tests drive it with a simulated clock.
- **Readable by non-engineers.** The diagram above is the business rule.

The reminder scheduler the rest of the system uses now answers from the machine, so no other code had to change. We deliberately did not use an agent framework such as LangGraph for orchestration: the machine governs business state, the pipeline governs the flow, and the model only proposes.

### LLM decision observability

Separate from application tracing, every model call becomes its own trace record: prompt id and version, provider and model, raw and parsed output, confidence, whether schema validation passed and which guardrails fired. Every decision also records what the model proposed next to what the engine decided, which gives the key metric for an agentic system: the **rule override rate**, how often deterministic rules refused to send what the model drafted. Watched per intent and per prompt version, it shows when a prompt change made things worse and when an intent is ready for more automation.

The tracer is a small port (`src/ports/llmDecisionTracer.ts`) with in-memory and console adapters and no third-party library. Attribute names follow the OpenTelemetry GenAI semantic conventions (`gen_ai.*`), with an `ar.*` namespace for domain fields, so records can be exported to any OTel-compatible backend later without renaming.

### Out-of-order and orphan events

Duplicate and out-of-order events are a classic source of bugs in asynchronous workflows. Both are covered with a deliberately small implementation that shows the concept, not a production system.

**Out of order.** Every payment provider event carries a per-invoice `sequence` issued by the source, with `occurredAt` as the tie-breaker. The `InvoiceEventLedger` applies an event only if it is strictly newer than the last one applied for that invoice; older events are recorded in the audit log as stale and ignored, and repeated event ids are ignored as duplicates. So a late `pending` can never undo a `settled`. For emails, the thread remembers when its newest handled message was received; an older email arriving afterwards is flagged and goes to a human instead of being auto-answered as if it were the latest word.

**Orphans.** An email or payment event that cannot be linked to a known invoice (no reference and no thread history, or an invoice the ERP does not have) is never answered and changes nothing. It is parked in the `OrphanEventQueue`; a scheduled reconciliation pass retries matching, releases it to the normal pipeline once it matches, and escalates it to a human after a fixed number of attempts.

---

## Testing: telling a correct reply from an unsafe one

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

### Evals: scoring the whole system, with release gates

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

### Rollout

1. **Shadow mode:** run on real traffic, every reply goes to review; compare system decisions with human ones.
2. **Assisted mode:** reviewers approve drafts with one click; measure approval and edit rates per intent.
3. **Autonomy per intent:** enable `auto_send` for an intent only when precision holds over a defined volume (invoice copies first, payment confirmations next, disputes never fully automatic).
4. **In production:** sampled human review of auto-sent replies, alerts on review-queue age, on rejection spikes, and on any reminder sent to an invoice with an open dispute. The kill switch is one click away.

---

## Improvement opportunities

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

---

## Demo page

`apps/web/` is a deliberately simple page that shows how the AI decides. Pick a scenario (the same 11 the evals score) and the real pipeline runs in the browser with the mock model and fictional data. Each step appears in order as a timeline: input guardrail, the model's intent proposal, evidence, policy, the model's draft, output guardrails, the LLM trace records, the decision, side effects and the final XState lifecycle state. Colours separate what the model proposes from what deterministic code decides.

It is a static site with no backend and no API keys. `vercel.json` is ready (`npm run web:build`, output `apps/web/dist`), so it can be deployed to Vercel as is. It has not been deployed.

## Running it

Requirements: Node.js 22.18 or newer (TypeScript runs directly through Node's type stripping).

```bash
npm install
npm run demo        # the three core scenario emails, end to end, printed to the console
npm test            # golden, adversarial and unit tests (Vitest)
npm run typecheck   # strict TypeScript
npm run lint        # ESLint with type-aware rules (exhaustive switches, no floating promises)
npm run evals       # labeled scenarios, scorecard and release gates
npm run web:dev     # demo page at http://localhost:5173
npm run web:build   # static build for Vercel (apps/web/dist)
npm run check       # typecheck, lint, Prettier, tests and evals
```

## Repository layout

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

See [`docs/adr`](docs/adr) for the reasoning behind the main design decisions.
