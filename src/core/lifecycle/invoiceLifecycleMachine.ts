/**
 * Invoice lifecycle as an explicit, deterministic state machine (XState v5).
 *
 * WHY A STATE MACHINE
 *   Once disputes, payment holds, review deadlines and out-of-order events
 *   enter the picture, "what is allowed to happen next" depends on where the
 *   invoice is. Scattered booleans (isDisputed, isPaid, heldUntil...) let
 *   impossible combinations exist. A state machine makes them unrepresentable:
 *
 *   - Every state and every allowed transition is written down and drawn.
 *   - A transition that makes no sense in the current state simply does not
 *     happen (a late "hold reminders" after a dispute, anything after "paid").
 *     That is a second line of defence behind the event ledger's version check.
 *   - It is pure and deterministic: same state + same event = same result.
 *     The language model never touches it.
 *
 *   We deliberately do NOT use an agent framework (e.g. LangGraph) for the
 *   orchestration: the machine governs business state, the pipeline governs
 *   the flow, and the model only proposes.
 *
 * STATES
 *   awaiting_payment        reminders active
 *   payment_unconfirmed     customer says they paid, we can't confirm: reminders held until a date
 *   disputed                reminders paused; a human must resolve it
 *     .awaiting_human_review   within the review SLA
 *     .review_overdue          SLA passed: an alert is emitted
 *   paid                    final: reminders stopped
 *   cancelled               final: dispute resolved in the customer's favour
 */

import { assign, emit, setup } from "xstate";

export interface InvoiceLifecycleContext {
  readonly invoiceNumber: string;
  readonly remindersHeldUntil: Date | null;
  readonly reviewSlaMilliseconds: number;
}

export interface InvoiceLifecycleInput {
  readonly invoiceNumber: string;
  readonly reviewSlaMilliseconds: number;
}

export type InvoiceLifecycleEvent =
  /** Customer disputes the invoice. Reminders pause until a human resolves it. */
  | { readonly type: "DISPUTE_OPENED" }
  /** A reviewer closed the dispute. */
  | {
      readonly type: "DISPUTE_RESOLVED";
      readonly outcome: "customer_must_pay" | "invoice_cancelled";
    }
  /** Customer says they paid but the provider can't confirm: hold reminders until a date. */
  | { readonly type: "PAYMENT_UNCONFIRMED_HOLD_REQUESTED"; readonly holdUntil: Date }
  /** The reminder job checks whether a payment hold has run out. */
  | { readonly type: "HOLD_EXPIRY_CHECKED"; readonly now: Date }
  /** The payment provider confirmed a settled payment. */
  | { readonly type: "PAYMENT_CONFIRMED" };

export type InvoiceLifecycleEmitted = {
  readonly type: "review_overdue";
  readonly invoiceNumber: string;
};

export const invoiceLifecycleMachine = setup({
  types: {
    context: {} as InvoiceLifecycleContext,
    input: {} as InvoiceLifecycleInput,
    events: {} as InvoiceLifecycleEvent,
    emitted: {} as InvoiceLifecycleEmitted,
  },
  guards: {
    holdHasExpired: ({ context, event }) =>
      event.type === "HOLD_EXPIRY_CHECKED" &&
      context.remindersHeldUntil !== null &&
      event.now.getTime() >= context.remindersHeldUntil.getTime(),
    reviewerCancelledInvoice: ({ event }) =>
      event.type === "DISPUTE_RESOLVED" && event.outcome === "invoice_cancelled",
  },
  actions: {
    /** Never shortens an existing hold: a later, shorter request keeps the longer one. */
    holdRemindersUntilRequestedDate: assign({
      remindersHeldUntil: ({ context, event }) => {
        if (event.type !== "PAYMENT_UNCONFIRMED_HOLD_REQUESTED") return context.remindersHeldUntil;
        const current = context.remindersHeldUntil;
        return current && current > event.holdUntil ? current : event.holdUntil;
      },
    }),
    clearReminderHold: assign({ remindersHeldUntil: null }),
    emitReviewOverdueAlert: emit(({ context }) => ({
      type: "review_overdue" as const,
      invoiceNumber: context.invoiceNumber,
    })),
  },
  delays: {
    reviewSla: ({ context }) => context.reviewSlaMilliseconds,
  },
}).createMachine({
  id: "invoiceLifecycle",
  initial: "awaiting_payment",
  context: ({ input }) => ({
    invoiceNumber: input.invoiceNumber,
    remindersHeldUntil: null,
    reviewSlaMilliseconds: input.reviewSlaMilliseconds,
  }),
  states: {
    awaiting_payment: {
      on: {
        DISPUTE_OPENED: { target: "disputed" },
        PAYMENT_UNCONFIRMED_HOLD_REQUESTED: {
          target: "payment_unconfirmed",
          actions: "holdRemindersUntilRequestedDate",
        },
        PAYMENT_CONFIRMED: { target: "paid" },
      },
    },

    payment_unconfirmed: {
      on: {
        // Asking again extends the hold, it never shortens it.
        PAYMENT_UNCONFIRMED_HOLD_REQUESTED: { actions: "holdRemindersUntilRequestedDate" },
        HOLD_EXPIRY_CHECKED: {
          guard: "holdHasExpired",
          target: "awaiting_payment",
          actions: "clearReminderHold",
        },
        DISPUTE_OPENED: { target: "disputed", actions: "clearReminderHold" },
        PAYMENT_CONFIRMED: { target: "paid", actions: "clearReminderHold" },
      },
    },

    disputed: {
      initial: "awaiting_human_review",
      states: {
        awaiting_human_review: {
          after: { reviewSla: { target: "review_overdue" } },
        },
        review_overdue: {
          entry: "emitReviewOverdueAlert",
        },
      },
      on: {
        DISPUTE_RESOLVED: [
          { guard: "reviewerCancelledInvoice", target: "cancelled" },
          { target: "awaiting_payment" },
        ],
        // A customer may still pay while disputing; that closes the matter.
        PAYMENT_CONFIRMED: { target: "paid" },
        // Note what is NOT here: PAYMENT_UNCONFIRMED_HOLD_REQUESTED and
        // HOLD_EXPIRY_CHECKED. While a dispute is open, reminders stay paused,
        // so those events are rejected by construction.
      },
    },

    paid: { type: "final" },
    cancelled: { type: "final" },
  },
});

export type InvoiceLifecycleStateName =
  "awaiting_payment" | "payment_unconfirmed" | "disputed" | "paid" | "cancelled";
