import type { StreamMessage } from '../../shared/types.js';

type Listener = (m: StreamMessage) => void;

/** In-process pub/sub feeding the SSE stream. */
export class Hub {
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  publish(m: StreamMessage): void {
    for (const fn of [...this.listeners]) {
      try { fn(m); } catch { /* one broken subscriber must not affect the others */ }
    }
  }
}
