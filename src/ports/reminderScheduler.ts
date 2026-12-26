/**
 * Payment reminder scheduler (the existing dunning system, seen from our side).
 *
 * The customer policy says: "Reminders must stop while a dispute is open." That rule is
 * enforced at the source, not only in the reply pipeline: the scheduler is
 * backed by the invoice lifecycle state machine, where a disputed invoice
 * simply has no transition that resumes reminders. The reminder
 * job reads this state before every send, so a dispute pauses reminders even
 * if the reply itself is still waiting in the human review queue.
 */

export interface ReminderState {
  readonly pausedBecauseDisputeOpen: boolean;
  readonly heldUntil: Date | null;
  readonly stoppedBecauseInvoicePaid: boolean;
}

export interface ReminderScheduler {
  pauseWhileDisputeOpen(invoiceNumber: string): void;
  holdUntil(invoiceNumber: string, until: Date): void;
  stopBecausePaid(invoiceNumber: string): void;
  stateOf(invoiceNumber: string): ReminderState;
  /** What the nightly reminder job asks before emailing a customer. */
  mayRemindToday(invoiceNumber: string, today: Date): boolean;
}

// The implementation lives in src/application/lifecycle/invoiceLifecycleRegistry.ts
// (LifecycleBackedReminderScheduler): reminder state is derived from the
// invoice lifecycle state machine instead of loose flags.
