/** In-memory kill switch. Production: a feature flag or config service with an audit trail. */

import type { KillSwitch } from "../../ports/killSwitch.ts";

export class InMemoryKillSwitch implements KillSwitch {
  private engaged = false;

  engage(reason: string): void {
    this.engaged = true;
    this.lastReason = reason;
  }

  release(): void {
    this.engaged = false;
  }

  isEngaged(): boolean {
    return this.engaged;
  }

  lastReason: string | null = null;
}
