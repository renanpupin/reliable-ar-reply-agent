/**
 * One running lifecycle machine per invoice, plus a reminder scheduler that is
 * backed by those machines.
 *
 * `send` checks `snapshot.can(event)` first: a transition the machine does not
 * allow is REJECTED and recorded, never silently applied. That rejection log is
 * where out-of-order or nonsensical events become visible.
 *
 * Time: the fictional system passes a `SimulatedClock` so tests can move time
 * forward (e.g. past a review SLA). In production this would be the real clock,
 * or better, durable timers in a workflow engine so deadlines survive restarts.
 */

import { createActor } from "xstate";
import type { Actor, ActorOptions } from "xstate";
import type { ReminderScheduler, ReminderState } from "../../ports/reminderScheduler.ts";
import type {
  InvoiceLifecycleEvent,
  InvoiceLifecycleStateName,
} from "../../core/lifecycle/invoiceLifecycleMachine.ts";
import { invoiceLifecycleMachine } from "../../core/lifecycle/invoiceLifecycleMachine.ts";

export const DEFAULT_DISPUTE_REVIEW_SLA_MILLISECONDS = 30 * 60 * 1000;

export type TransitionOutcome = "applied" | "rejected";

export interface RejectedTransition {
  readonly invoiceNumber: string;
  readonly stateAtRejection: InvoiceLifecycleStateName;
  readonly eventType: InvoiceLifecycleEvent["type"];
}

type InvoiceLifecycleActor = Actor<typeof invoiceLifecycleMachine>;
/** XState's clock type (real timers by default, SimulatedClock in tests). */
type LifecycleClock = NonNullable<ActorOptions<typeof invoiceLifecycleMachine>["clock"]>;

export class InvoiceLifecycleRegistry {
  readonly rejectedTransitions: RejectedTransition[] = [];
  private readonly actorsByInvoice = new Map<string, InvoiceLifecycleActor>();
  private readonly clock: LifecycleClock | undefined;
  private readonly reviewSlaMilliseconds: number;
  private readonly onReviewOverdue: (invoiceNumber: string) => void;

  constructor(
    options: {
      clock?: LifecycleClock;
      reviewSlaMilliseconds?: number;
      onReviewOverdue?: (invoiceNumber: string) => void;
    } = {},
  ) {
    this.clock = options.clock;
    this.reviewSlaMilliseconds =
      options.reviewSlaMilliseconds ?? DEFAULT_DISPUTE_REVIEW_SLA_MILLISECONDS;
    this.onReviewOverdue = options.onReviewOverdue ?? (() => undefined);
  }

  send(invoiceNumber: string, event: InvoiceLifecycleEvent): TransitionOutcome {
    const actor = this.actorFor(invoiceNumber);
    if (!actor.getSnapshot().can(event)) {
      this.rejectedTransitions.push({
        invoiceNumber,
        stateAtRejection: this.stateOf(invoiceNumber),
        eventType: event.type,
      });
      return "rejected";
    }
    actor.send(event);
    return "applied";
  }

  /** Top-level state name, e.g. "disputed" (sub-states are hidden from callers). */
  stateOf(invoiceNumber: string): InvoiceLifecycleStateName {
    const value = this.actorFor(invoiceNumber).getSnapshot().value;
    return (typeof value === "string" ? value : Object.keys(value)[0]) as InvoiceLifecycleStateName;
  }

  isReviewOverdue(invoiceNumber: string): boolean {
    return this.actorFor(invoiceNumber).getSnapshot().matches({ disputed: "review_overdue" });
  }

  remindersHeldUntil(invoiceNumber: string): Date | null {
    return this.actorFor(invoiceNumber).getSnapshot().context.remindersHeldUntil;
  }

  private actorFor(invoiceNumber: string): InvoiceLifecycleActor {
    let actor = this.actorsByInvoice.get(invoiceNumber);
    if (!actor) {
      actor = createActor(invoiceLifecycleMachine, {
        input: { invoiceNumber, reviewSlaMilliseconds: this.reviewSlaMilliseconds },
        ...(this.clock ? { clock: this.clock } : {}),
      });
      actor.on("review_overdue", (emitted) => {
        this.onReviewOverdue(emitted.invoiceNumber);
      });
      actor.start();
      this.actorsByInvoice.set(invoiceNumber, actor);
    }
    return actor;
  }
}

/**
 * The reminder scheduler the rest of the system already uses, now answering
 * from the lifecycle machine instead of loose flags. Same interface, stricter
 * semantics: e.g. a hold request during a dispute is rejected by the machine.
 */
export class LifecycleBackedReminderScheduler implements ReminderScheduler {
  private readonly lifecycles: InvoiceLifecycleRegistry;

  constructor(lifecycles: InvoiceLifecycleRegistry) {
    this.lifecycles = lifecycles;
  }

  pauseWhileDisputeOpen(invoiceNumber: string): void {
    this.lifecycles.send(invoiceNumber, { type: "DISPUTE_OPENED" });
  }

  holdUntil(invoiceNumber: string, until: Date): void {
    this.lifecycles.send(invoiceNumber, {
      type: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED",
      holdUntil: until,
    });
  }

  stopBecausePaid(invoiceNumber: string): void {
    this.lifecycles.send(invoiceNumber, { type: "PAYMENT_CONFIRMED" });
  }

  stateOf(invoiceNumber: string): ReminderState {
    const state = this.lifecycles.stateOf(invoiceNumber);
    return {
      pausedBecauseDisputeOpen: state === "disputed",
      heldUntil: this.lifecycles.remindersHeldUntil(invoiceNumber),
      stoppedBecauseInvoicePaid: state === "paid",
    };
  }

  /** Asked by the nightly reminder job. Lets an expired hold return to normal first. */
  mayRemindToday(invoiceNumber: string, today: Date): boolean {
    const heldUntil = this.lifecycles.remindersHeldUntil(invoiceNumber);
    if (
      this.lifecycles.stateOf(invoiceNumber) === "payment_unconfirmed" &&
      heldUntil &&
      today >= heldUntil
    ) {
      this.lifecycles.send(invoiceNumber, { type: "HOLD_EXPIRY_CHECKED", now: today });
    }
    return this.lifecycles.stateOf(invoiceNumber) === "awaiting_payment";
  }
}
