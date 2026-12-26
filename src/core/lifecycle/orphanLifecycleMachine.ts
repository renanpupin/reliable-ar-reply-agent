/**
 * Orphan event lifecycle as a tiny state machine.
 *
 *   parked --MATCH_FOUND--------------------------> matched (final)
 *   parked --MATCH_ATTEMPT_FAILED (under limit)----> parked (attempts + 1)
 *   parked --MATCH_ATTEMPT_FAILED (limit reached)--> escalated_to_human (final)
 *
 * Used through XState's pure `initialTransition` / `transition` functions: no
 * running actor, no timers, just "given this state and this event, what next?".
 * The reconciliation job stores the snapshot and calls it once per pass.
 */

import { assign, setup } from "xstate";

export const orphanLifecycleMachine = setup({
  types: {
    context: {} as { readonly matchingAttempts: number; readonly maxAttempts: number },
    input: {} as { readonly maxAttempts: number },
    events: {} as { readonly type: "MATCH_FOUND" } | { readonly type: "MATCH_ATTEMPT_FAILED" },
  },
  guards: {
    thisFailureReachesTheLimit: ({ context }) =>
      context.matchingAttempts + 1 >= context.maxAttempts,
  },
  actions: {
    countFailedAttempt: assign({ matchingAttempts: ({ context }) => context.matchingAttempts + 1 }),
  },
}).createMachine({
  id: "orphanLifecycle",
  initial: "parked",
  context: ({ input }) => ({ matchingAttempts: 0, maxAttempts: input.maxAttempts }),
  states: {
    parked: {
      on: {
        MATCH_FOUND: { target: "matched" },
        MATCH_ATTEMPT_FAILED: [
          {
            guard: "thisFailureReachesTheLimit",
            target: "escalated_to_human",
            actions: "countFailedAttempt",
          },
          { actions: "countFailedAttempt" },
        ],
      },
    },
    matched: { type: "final" },
    escalated_to_human: { type: "final" },
  },
});
