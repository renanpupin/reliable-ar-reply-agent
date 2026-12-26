/**
 * Kill switch: one operational control that stops ALL automatic sending.
 *
 * When something looks wrong in production (a bad model release, a spike in
 * reviewer rejections, a customer complaint), an on-call engineer or an ops
 * lead flips this, and every reply that would have been auto-sent is routed to
 * human review instead. Pre-approved templates are held too. Protective side
 * effects (pausing or holding reminders) keep working, because they can only help.
 *
 * Checked twice on purpose: in the decision engine and again in the action
 * layer, right before sending (defence in depth).
 */

export interface KillSwitch {
  isEngaged(): boolean;
}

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
