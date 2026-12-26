# ADR 0003: Fail closed, and treat "unknown" as a first-class answer

## Status

Accepted

## Context

The payment provider can return an unknown status. Tools can time out. The invoice may not be identifiable. The classifier may be unsure.

## Decision

- Uncertainty always moves an email toward a human, never toward automation.
- `unknown` is carried through the system as its own value. It is never mapped to "paid" or "not paid", and replies may neither confirm nor deny a payment that is unknown.
- Errors from tools are converted to `unknown`, not to a negative answer.
- Protective side effects (pause or hold reminders) still apply, because they cannot harm the customer.

## Consequences

- No customer is told "you didn't pay" because a transfer was pending.
- No customer is chased by reminders while their payment is being checked or their dispute reviewed.
