/** Minimal EventSource stand-in for jsdom tests: drive it with open(), fail(), send(). */
export class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: FakeEventSource[] = [];

  static reset(): void { FakeEventSource.instances = []; }
  static get last(): FakeEventSource {
    const es = FakeEventSource.instances[FakeEventSource.instances.length - 1];
    if (!es) throw new Error('no EventSource was created');
    return es;
  }

  readyState = FakeEventSource.CONNECTING;
  private listeners = new Map<string, Set<(e: Event) => void>>();

  constructor(public url: string) { FakeEventSource.instances.push(this); }

  addEventListener(type: string, fn: (e: Event) => void): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }

  removeEventListener(type: string, fn: (e: Event) => void): void { this.listeners.get(type)?.delete(fn); }

  close(): void { this.readyState = FakeEventSource.CLOSED; }

  private dispatch(e: Event): void { for (const fn of [...(this.listeners.get(e.type) ?? [])]) fn(e); }

  open(): void { this.readyState = FakeEventSource.OPEN; this.dispatch(new Event('open')); }

  /** Connection lost. `retrying` false = the browser gave up (HTTP error), as a real EventSource does. */
  fail(retrying = true): void {
    this.readyState = retrying ? FakeEventSource.CONNECTING : FakeEventSource.CLOSED;
    this.dispatch(new Event('error'));
  }

  send(type: string, data: unknown, lastEventId = ''): void { this.sendRaw(type, JSON.stringify(data), lastEventId); }

  sendRaw(type: string, data: string, lastEventId = ''): void {
    this.dispatch(new MessageEvent(type, { data, lastEventId }));
  }
}
