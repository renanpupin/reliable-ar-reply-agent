/**
 * Audit log: append-only, structured record of every step.
 *
 * Collections is a regulated, money-moving domain. For every reply we must be
 * able to answer, months later: what did the customer say, what did we know,
 * what did the model propose, what did the rules decide, who approved it, and
 * what exactly was sent. Each event shares the inbound message id as its
 * correlation id, so one query reconstructs the full story.
 */

export type AuditEventType =
  | "email_received"
  | "duplicate_email_ignored"
  | "input_guardrail_checked"
  | "intent_classified"
  | "evidence_collected"
  | "policy_evaluated"
  | "reply_proposed"
  | "output_guardrail_checked"
  | "decision_made"
  | "side_effect_applied"
  | "reply_sent"
  | "reply_blocked_by_kill_switch"
  | "queued_for_human_review"
  | "reviewer_decided"
  | "out_of_order_email_detected"
  | "parked_as_orphan"
  | "stale_event_ignored"
  | "payment_event_applied";

export interface AuditEvent {
  readonly correlationId: string; // The inbound message id.
  readonly type: AuditEventType;
  readonly at: Date;
  readonly details: Readonly<Record<string, unknown>>;
}

export interface AuditLog {
  record(event: AuditEvent): void;
  eventsFor(correlationId: string): readonly AuditEvent[];
}
