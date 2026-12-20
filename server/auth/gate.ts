/**
 * Bounds concurrent CPU-heavy work (argon2 verifies): at most `maxActive` run at once, at most
 * `maxQueued` wait for a slot; beyond that `run` resolves to `busy` without running anything.
 */
export class Gate {
  private active = 0;
  private waiting: (() => void)[] = [];

  constructor(private readonly maxActive = 2, private readonly maxQueued = 8) {}

  async run<T>(fn: () => Promise<T>): Promise<{ busy: true } | { busy: false; value: T }> {
    if (this.active >= this.maxActive) {
      if (this.waiting.length >= this.maxQueued) return { busy: true };
      await new Promise<void>((resolve) => { this.waiting.push(resolve); });
    } else {
      this.active++;
    }
    // Holding a slot here: either taken above, or handed over by the finishing task below.
    try {
      return { busy: false, value: await fn() };
    } finally {
      const next = this.waiting.shift();
      if (next) next(); // pass the slot on: `active` stays the same
      else this.active--;
    }
  }
}
