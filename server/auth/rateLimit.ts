export class LoginLimiter {
  private failures = new Map<string, number[]>();

  constructor(
    private max = 5,
    private windowMs = 15 * 60_000,
    private now: () => number = Date.now,
  ) {}

  private recent(ip: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const list = (this.failures.get(ip) ?? []).filter((t) => t > cutoff);
    if (list.length > 0) this.failures.set(ip, list);
    else this.failures.delete(ip);
    return list;
  }

  blocked(ip: string): boolean {
    return this.recent(ip).length >= this.max;
  }

  fail(ip: string): void {
    const list = this.recent(ip);
    list.push(this.now());
    this.failures.set(ip, list);
  }

  reset(ip: string): void {
    this.failures.delete(ip);
  }

  /** Drops IPs whose failures have all left the window (otherwise only a returning IP is cleaned). */
  sweep(): void {
    for (const ip of [...this.failures.keys()]) this.recent(ip);
  }

  /** Number of IPs currently tracked (for tests and diagnostics). */
  get size(): number {
    return this.failures.size;
  }
}
