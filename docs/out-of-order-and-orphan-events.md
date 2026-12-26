# Out-of-order and orphan events

How events that arrive late, twice or without a known invoice are handled.

Duplicate and out-of-order events are a classic source of bugs in asynchronous workflows. Both are covered with a deliberately small implementation that shows the concept, not a production system.

**Out of order.** Every payment provider event carries a per-invoice `sequence` issued by the source, with `occurredAt` as the tie-breaker. The `InvoiceEventLedger` applies an event only if it is strictly newer than the last one applied for that invoice; older events are recorded in the audit log as stale and ignored, and repeated event ids are ignored as duplicates. So a late `pending` can never undo a `settled`. For emails, the thread remembers when its newest handled message was received; an older email arriving afterwards is flagged and goes to a human instead of being auto-answered as if it were the latest word.

**Orphans.** An email or payment event that cannot be linked to a known invoice (no reference and no thread history, or an invoice the ERP does not have) is never answered and changes nothing. It is parked in the `OrphanEventQueue`; a scheduled reconciliation pass retries matching, releases it to the normal pipeline once it matches, and escalates it to a human after a fixed number of attempts.

---

Back to the [README](../README.md).
