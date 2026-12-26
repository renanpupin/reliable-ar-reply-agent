# ADR 0004: One action gateway for every side effect

## Status

Accepted

## Context

Sending emails, pausing reminders and opening dispute cases change the real world. Duplicated webhooks and worker restarts are normal. Operators need a way to stop automation instantly.

## Decision

All side effects go through `ActionGateway`, which provides idempotency keys derived from the inbound message id, an outbox, a kill switch check right before sending, and an audit record for every action. The agent holds only a `ReadOnlyToolbox` and has no reference to the gateway.

## Consequences

- Exactly-once replies from the customer's point of view.
- A compromised or misbehaving model cannot change anything by itself.
- One place to add rate limits, contact-frequency rules or new channels.
