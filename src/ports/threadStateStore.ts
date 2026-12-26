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

import type { ConversationThreadState } from "../core/domain/types.ts";

export interface ThreadStateStore {
  load(threadId: string): ConversationThreadState;
  save(state: ConversationThreadState): void;
}
