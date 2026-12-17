import type { DashboardState, StreamMessage } from '../shared/types';

/** A hung /api/state must not stall the reconnection checks. */
export const STATE_TIMEOUT_MS = 10_000;

/** Full dashboard snapshot, or 'unauthorized' when the session is missing or expired. */
export async function fetchState(): Promise<DashboardState | 'unauthorized'> {
  const res = await fetch('/api/state', {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(STATE_TIMEOUT_MS),
  });
  if (res.status === 401) return 'unauthorized';
  if (!res.ok) throw new Error(`GET /api/state: HTTP ${res.status}`);
  return (await res.json()) as DashboardState;
}

export type LoginResult = 'ok' | 'invalid' | 'rate-limited' | 'unreachable';

export async function login(password: string, shared: boolean): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password, shared }),
    });
  } catch {
    return 'unreachable';
  }
  if (res.ok) return 'ok';
  if (res.status === 401) return 'invalid';
  if (res.status === 429) return 'rate-limited';
  return 'unreachable';
}

/** Ends this session, or every session when `everywhere`. Throws if the server did not confirm. */
export async function logout(everywhere: boolean): Promise<void> {
  const res = await fetch(everywhere ? '/api/logout-all' : '/api/logout', { method: 'POST' });
  // 401: the session was already gone, which is the outcome we wanted.
  if (!res.ok && res.status !== 401) throw new Error(`logout: HTTP ${res.status}`);
}

export type StreamStatus = 'live' | 'reconnecting';

export interface StreamHandlers {
  onMessage(m: StreamMessage): void;
  /** Fresh snapshot fetched after a reconnection: replaces the whole state. */
  onState(state: DashboardState): void;
  onStatus(s: StreamStatus): void;
  /** The session is gone (expired, revoked): show the login page. */
  onUnauthorized(): void;
}

/** Delay before opening a new stream when the browser stopped retrying on its own (non-200 answer). */
export const STREAM_RETRY_MS = 5000;
/** The server sends a heartbeat every 25 s: three missed ones mean the stream is dead but never errored. */
export const STREAM_SILENCE_MS = 75_000;

const MESSAGE_TYPES: StreamMessage['type'][] = ['agents', 'vps', 'monitors', 'news'];

/**
 * Live updates from `/api/stream`. On a drop: 'reconnecting', and the session is re-checked at once
 * (the server closes the stream when it expires) so a 401 lands on login. When the stream reopens,
 * the snapshot is fetched again — events missed meanwhile are not replayed — and messages received
 * during that fetch are applied after it. A stream silent for 75 s (half-open: no error ever fires)
 * is closed and reopened the same way. Returns a function that closes everything.
 */
export function connectStream(handlers: StreamHandlers): () => void {
  let es: EventSource;
  let stopped = false;
  let dropped = false;
  let checking = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  /** Messages held back while the snapshot is re-fetched; null when not refreshing. */
  let held: StreamMessage[] | null = null;

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    clearTimeout(silence);
    es.close();
  };

  const markDropped = () => {
    if (!dropped) { dropped = true; handlers.onStatus('reconnecting'); }
  };

  /** (Re)armed on open and on every message; disarmed while the stream is down. */
  const watch = () => {
    clearTimeout(silence);
    silence = setTimeout(() => {
      if (stopped) return;
      es.close();
      markDropped();
      open(); // its 'open' runs the usual refresh, its 'error' the usual check
    }, STREAM_SILENCE_MS);
  };

  const unauthorized = () => {
    if (stopped) return;
    stop();
    handlers.onUnauthorized();
  };

  let refreshes = 0;
  async function refresh() {
    const mine = ++refreshes;
    held ??= [];
    let next: DashboardState | 'unauthorized' | null = null;
    try { next = await fetchState(); } catch { /* keep the data on screen; the stream is back anyway */ }
    if (stopped || mine !== refreshes) return; // a newer refresh owns the held messages
    if (next === 'unauthorized') { unauthorized(); return; }
    if (next) handlers.onState(next);
    const pending = held;
    held = null;
    for (const m of pending) handlers.onMessage(m);
    if (!dropped) handlers.onStatus('live');
  }

  async function check(source: EventSource) {
    if (checking) return;
    checking = true;
    const before = refreshes;
    let result: Awaited<ReturnType<typeof fetchState>> | null = null;
    try { result = await fetchState(); } catch { /* server unreachable: keep retrying */ }
    checking = false;
    if (stopped) return;
    if (result === 'unauthorized') { unauthorized(); return; }
    // Fresh data while the stream is down, unless a reconnection already fetched a newer snapshot.
    if (result && dropped && before === refreshes) handlers.onState(result);
    // A real EventSource stops retrying after a non-200 answer (a 502 during a redeploy, say).
    if (source === es && source.readyState === EventSource.CLOSED) {
      clearTimeout(retry);
      retry = setTimeout(() => { if (!stopped) open(); }, STREAM_RETRY_MS);
    }
  }

  function open() {
    const source = new EventSource('/api/stream');
    es = source;
    source.addEventListener('open', () => {
      if (stopped || source !== es) return;
      watch();
      if (dropped) { dropped = false; void refresh(); } else handlers.onStatus('live');
    });
    source.addEventListener('error', () => {
      if (stopped || source !== es) return;
      clearTimeout(silence);
      markDropped();
      void check(source);
    });
    for (const type of MESSAGE_TYPES) {
      source.addEventListener(type, (e) => {
        if (stopped || source !== es) return;
        watch();
        let m: StreamMessage;
        try { m = JSON.parse((e as MessageEvent<string>).data) as StreamMessage; } catch { return; }
        if (held) held.push(m); else handlers.onMessage(m);
      });
    }
  }

  open();
  return stop;
}
