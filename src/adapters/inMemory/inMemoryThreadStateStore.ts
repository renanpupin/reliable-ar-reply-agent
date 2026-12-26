/** In-memory thread state. Production: a database table keyed by thread id. */

import type { ConversationThreadState } from "../../core/domain/types.ts";
import type { ThreadStateStore } from "../../ports/threadStateStore.ts";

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
