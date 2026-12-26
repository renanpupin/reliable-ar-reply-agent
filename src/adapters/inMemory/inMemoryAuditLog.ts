/** In-memory, append-only audit log. Production: an append-only table or event store. */

import type { AuditEvent, AuditLog } from "../../ports/auditLog.ts";

export class InMemoryAuditLog implements AuditLog {
  private readonly events: AuditEvent[] = [];
  /** Optional live subscriber, e.g. the demo page streaming each step as it happens. */
  private readonly onRecord: ((event: AuditEvent) => void) | undefined;

  constructor(onRecord?: (event: AuditEvent) => void) {
    this.onRecord = onRecord;
  }

  record(event: AuditEvent): void {
    // Frozen copies: an audit log that can be edited after the fact is not an audit log.
    const frozen = Object.freeze({ ...event, details: Object.freeze({ ...event.details }) });
    this.events.push(frozen);
    this.onRecord?.(frozen);
  }

  eventsFor(correlationId: string): readonly AuditEvent[] {
    return this.events.filter((event) => event.correlationId === correlationId);
  }
}
