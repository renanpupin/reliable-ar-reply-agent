/**
 * Conversation thread state.
 *
 * Replies must not be decided one email at a time. A customer who asks
 * "did my payment go through?" for the third time is a different situation
 * from the first time, and a dispute opened yesterday still matters today.
 *
 * In production this is a database table keyed by thread id. Here it is an
 * in-memory map, because the concept matters, not the storage.
 */

import type { ConversationThreadState } from "../domain/types.ts";

export interface ThreadStateStore {
  load(threadId: string): ConversationThreadState;
  save(state: ConversationThreadState): void;
}

export class InMemoryThreadStateStore implements ThreadStateStore {
  private readonly statesByThreadId = new Map<string, ConversationThreadState>();

  load(threadId: string): ConversationThreadState {
    return (
      this.statesByThreadId.get(threadId) ?? {
        threadId,
        invoiceNumber: null,
        previousPaymentConfirmationRequests: 0,
        disputeCaseOpen: false,
        processedMessageIds: [],
        latestHandledMessageReceivedAt: null,
      }
    );
  }

  save(state: ConversationThreadState): void {
    this.statesByThreadId.set(state.threadId, state);
  }
}
