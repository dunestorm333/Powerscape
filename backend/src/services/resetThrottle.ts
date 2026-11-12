/**
 * Limits how often a password-reset email goes to one address (§Phase 6.10). The reset request
 * endpoint is also rate-limited per IP by Fastify; this is the second, per-address guard so one
 * account cannot be mailed more than once every few minutes, whatever IP the asks come from.
 * In memory and per instance, like the login throttle.
 */
export class ResetMailThrottle {
  private lastSent = new Map<string, number>();

  /** Seconds until this address can be mailed again, or 0 when it can be mailed now. */
  waitSeconds(email: string): number {
    const at = this.lastSent.get(email);
    if (at === undefined) return 0;
    const elapsed = (Date.now() - at) / 1000;
    return elapsed >= this.windowSeconds ? 0 : Math.ceil(this.windowSeconds - elapsed);
  }

  markSent(email: string): void {
    this.lastSent.set(email, Date.now());
  }

  constructor(private readonly windowSeconds = 300) {}
}
