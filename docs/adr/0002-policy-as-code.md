# ADR 0002: Business policy is code, configured per customer

## Status

Accepted

## Context

Rules such as "disputes require approval" and "reminders stop during a dispute" could be written into the prompt. Prompts are suggestions to a probabilistic system and are hard to review, diff and test.

## Decision

Rules live in `src/core/policy/policyRules.ts` as typed functions driven by a per-customer `CustomerCollectionsPolicy` object. Each rule has a unit test that reads like the sentence in the written policy.

## Consequences

- Finance and compliance can review and sign off a config object and a list of tests.
- Changing a rule is a versioned, audited change.
- At scale, a dedicated policy engine (OPA, Cedar) can replace the functions without changing the pipeline contract.
