import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';
import { hashPassword } from '../../server/auth/password.js';
import { SessionStore } from '../../server/auth/sessions.js';
import { EventStore } from '../../server/agents/store.js';
import { Hub } from '../../server/agents/hub.js';
import { ACTIVITY_LIMIT } from '../../server/stream.js';
import type { DashboardState } from '../../shared/types.js';

const PASSWORD = 'correct horse battery staple';
const TOKEN = 'test-agent-token';
let hash: string;
let db: Database;
let hub: Hub;
let store: EventStore;
let app: ReturnType<typeof createApp>;
let cookie: string;

beforeAll(async () => { hash = await hashPassword(PASSWORD); });
beforeEach(async () => {
  db = openDb(':memory:');
  hub = new Hub();
  store = new EventStore(db);
  app = createApp({
    config: { ...loadConfig({ NODE_ENV: 'test', AGENT_TOKEN: TOKEN }), loginPasswordHash: hash },
    db, hub, events: store,
  });
  const res = await app.request('/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': '1.1.1.1' },
    body: JSON.stringify({ password: PASSWORD }),
  });
  cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
});
afterEach(() => { vi.useRealTimers(); db.close(); });

const postEvent = (over: Record<string, unknown> = {}) =>
  app.request('/api/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      session_id: 's1', event: 'UserPromptSubmit', ts: Date.now(), project: 'WebHome', cwd: '/x',
      prompt: 'do it', ...over,
    }),
  });

/** Reads decoded chunks until `done(text)` is true (or the stream ends). */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, done: (t: string) => boolean) {
  const dec = new TextDecoder();
  let text = '';
  while (!done(text)) {
    const { value, done: end } = await reader.read();
    if (end) break;
    text += dec.decode(value);
  }
  return text;
}

describe('auth', () => {
  it('401 on /api/state and /api/stream without a session', async () => {
    expect((await app.request('/api/state')).status).toBe(401);
    expect((await app.request('/api/stream')).status).toBe(401);
  });
});

describe('GET /api/state', () => {
  it('returns the DashboardState shape with stub providers', async () => {
    const res = await app.request('/api/state', { headers: { cookie } });
    expect(res.status).toBe(200);
    const s = (await res.json()) as DashboardState;
    expect(s).toMatchObject({
      agents: [], activity: [], monitors: null, vps: null,
      news: { devweb: [], cyber: [] }, une: [], feedErrors: [], links: [],
    });
    expect(typeof s.now).toBe('number');
  });

  it('uses injected providers', async () => {
    const custom = createApp({
      config: { ...loadConfig({ NODE_ENV: 'test' }), loginPasswordHash: hash }, db, hub, events: store,
      providers: {
        vps: () => null, monitors: () => [{ name: 'a', up: true }],
        news: () => ({ news: { devweb: [], cyber: [] }, une: ['t1'], feedErrors: [{ source: 'X', category: 'cyber' }] }),
        links: () => [{ title: 'T', links: [] }],
      },
    });
    const login = await custom.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }),
    });
    const c = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
    const s = (await (await custom.request('/api/state', { headers: { cookie: c } })).json()) as DashboardState;
    expect(s.monitors).toEqual([{ name: 'a', up: true }]);
    expect(s.feedErrors).toEqual([{ source: 'X', category: 'cyber' }]);
    expect(s.une).toEqual(['t1']);
    expect(s.links).toEqual([{ title: 'T', links: [] }]);
  });

  it('lists live agents and activity (newest first, only for listed sessions, max ACTIVITY_LIMIT)', async () => {
    expect(ACTIVITY_LIMIT).toBe(200); // the page shows 50 visible lines and hides PostToolUse & co.
    const now = Date.now();
    await postEvent({ session_id: 'live', ts: now - 300_000 });
    for (let i = 0; i < ACTIVITY_LIMIT + 10; i++) {
      await postEvent({ session_id: 'live', event: 'PreToolUse', ts: now - 250_000 + i, tool: 'Bash', target: `c${i}`, tool_use_id: `t${i}`, prompt: undefined });
    }
    // An ended session is not in `agents`, so its events stay out of `activity`.
    await postEvent({ session_id: 'gone', ts: now - 30_000 });
    await postEvent({ session_id: 'gone', event: 'SessionEnd', ts: now - 20_000, prompt: undefined });

    const s = (await (await app.request('/api/state', { headers: { cookie } })).json()) as DashboardState;
    expect(s.agents.map((a) => a.sessionId)).toEqual(['live']);
    expect(s.agents[0]!.status).toBe('working');
    expect(s.activity).toHaveLength(ACTIVITY_LIMIT);
    expect(new Set(s.activity.map((e) => e.sessionId))).toEqual(new Set(['live']));
    const ts = s.activity.map((e) => e.ts);
    expect(ts).toEqual([...ts].sort((a, b) => b - a));
    expect(s.activity[0]!.target).toBe(`c${ACTIVITY_LIMIT + 9}`);
  });
});

describe('GET /api/stream session lifetime', () => {
  const open = async (opts: { shared?: boolean } = {}) => {
    let now = Date.now();
    const sessions = new SessionStore(db, () => now);
    const { id } = sessions.create(opts.shared ?? false);
    const a = createApp({
      config: { ...loadConfig({ NODE_ENV: 'test', AGENT_TOKEN: TOKEN }), loginPasswordHash: hash },
      db, hub, events: store, sessions,
    });
    const login = await a.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD, shared: true }),
    });
    const c = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
    void id;
    return { a, c, advance: (ms: number) => { now += ms; } };
  };
  const ends = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
    for (;;) { const r = await reader.read(); if (r.done) return true; }
  };

  it('ends the stream at the next tick once the session has expired', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { a, c, advance } = await open();
    const res = await a.request('/api/stream', { headers: { cookie: c } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    advance(13 * 3_600_000); // login used shared=true: 12 h cap
    const done = ends(reader);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await done).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ends the stream at the next tick after POST /api/logout-all', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { a, c } = await open();
    const res = await a.request('/api/stream', { headers: { cookie: c } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    expect((await a.request('/api/logout-all', { method: 'POST', headers: { cookie: c } })).status).toBe(204);
    const done = ends(reader);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await done).toBe(true);
  });
});

describe('GET /api/stream', () => {
  it('emits an agents message (with id) after an event is posted, then unsubscribes on cancel', async () => {
    const unsubscribed = vi.fn();
    const realSubscribe = hub.subscribe.bind(hub);
    vi.spyOn(hub, 'subscribe').mockImplementation((fn) => {
      const off = realSubscribe(fn);
      return () => { unsubscribed(); off(); };
    });
    const res = await app.request('/api/stream', { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));

    expect((await postEvent()).status).toBe(202);
    const text = await readUntil(reader, (t) => t.includes('\n\n', t.indexOf('event: agents')) && t.includes('data:'));
    const block = text.split('\n\n').find((b) => b.includes('event: agents'))!;
    expect(block).toMatch(/^id: \d+$/m);
    const data = JSON.parse(/^data: (.*)$/m.exec(block)![1]!);
    expect(data.type).toBe('agents');
    expect(data.agents[0].status).toBe('working');
    expect(block).toContain(`id: ${data.event.id}`);

    await reader.cancel();
    await vi.waitFor(() => expect(unsubscribed).toHaveBeenCalledTimes(1));
  });

  it('forwards other message types without an id', async () => {
    const res = await app.request('/api/stream', { headers: { cookie } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    hub.publish({ type: 'monitors', monitors: [{ name: 'a', up: false }] });
    const text = await readUntil(reader, (t) => t.includes('event: monitors') && t.includes('\n\n', t.indexOf('data:')));
    expect(text).not.toMatch(/^id:/m);
    expect(text).toContain('data: {"type":"monitors","monitors":[{"name":"a","up":false}]}');
    await reader.cancel();
  });

  it('news messages carry the topics, the une ids and the feed errors', async () => {
    const topic = { id: 't1', category: 'cyber' as const, title: 'Faille', link: 'https://e.test/1', source: 'Zataz', otherSources: [],
      summary: null, image: '/api/media/t1', publishedAt: 5, tags: [{ label: 'Exploitée', tone: 'red' as const }], score: 8, important: true };
    const res = await app.request('/api/stream', { headers: { cookie } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    hub.publish({ type: 'news', news: { devweb: [], cyber: [topic] }, une: ['t1'], feedErrors: [{ source: 'X', category: 'cyber' }] });
    const text = await readUntil(reader, (t) => t.includes('event: news') && t.includes('\n\n', t.indexOf('data:')));
    const data = JSON.parse(/^data: (.*)$/m.exec(text)![1]!);
    expect(data).toEqual({ type: 'news', news: { devweb: [], cyber: [topic] }, une: ['t1'], feedErrors: [{ source: 'X', category: 'cyber' }] });
    await reader.cancel();
  });

  it('vps messages carry only the newest history point; /api/state keeps the whole hour', async () => {
    const history = Array.from({ length: 360 }, (_, i) => ({ ts: 1_000 + i * 10_000, cpu: i % 100, mem: 50 }));
    const vps = { cpuPct: 12, memPct: 50, diskPct: 40, load1: 0.5, uptimeS: 99, history };
    const res = await app.request('/api/stream', { headers: { cookie } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    hub.publish({ type: 'vps', vps });
    const text = await readUntil(reader, (t) => t.includes('event: vps') && t.includes('\n\n', t.indexOf('data:')));
    const data = JSON.parse(text.split('\n').find((l) => l.startsWith('data: {"type":"vps"'))!.slice('data: '.length));
    expect(data.vps).toEqual({ ...vps, history: [history[359]] });
    expect(vps.history).toHaveLength(360); // the published snapshot is not mutated
    await reader.cancel();

    const withVps = createApp({
      config: { ...loadConfig({ NODE_ENV: 'test' }), loginPasswordHash: hash }, db, hub, events: store,
      providers: { vps: () => vps, monitors: () => null, news: () => ({ news: { devweb: [], cyber: [] }, une: [], feedErrors: [] }), links: () => [] },
    });
    const s = (await (await withVps.request('/api/state', { headers: { cookie } })).json()) as DashboardState;
    expect(s.vps?.history).toHaveLength(360);
  });

  it('sends an agents heartbeat (no id, no event) every 25 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const res = await app.request('/api/stream', { headers: { cookie } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    await vi.advanceTimersByTimeAsync(24_999);
    let early = '';
    const pending = readUntil(reader, (t) => { early = t; return t.includes('event: agents') && t.includes('\n\n', t.indexOf('data:')); });
    await vi.advanceTimersByTimeAsync(0);
    expect(early).not.toContain('event: agents');
    await vi.advanceTimersByTimeAsync(1);
    const text = await pending;
    expect(text).not.toMatch(/^id:/m);
    expect(text).not.toContain(': ping');
    expect(JSON.parse(/^data: (.*)$/m.exec(text)![1]!)).toEqual({ type: 'agents', agents: [] });
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('heartbeat recomputes sessions: a working agent silent for 10 min turns idle without any new event', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // Last tool call 11 min ago and no Stop: the agent crashed or the hook was lost.
    await postEvent({ session_id: 'crashed', event: 'PreToolUse', ts: Date.now() - 11 * 60_000, tool: 'Bash', prompt: undefined });
    const res = await app.request('/api/stream', { headers: { cookie } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    const pending = readUntil(reader, (t) => t.includes('event: agents') && t.includes('\n\n', t.indexOf('data:')));
    await vi.advanceTimersByTimeAsync(25_000);
    const data = JSON.parse(/^data: (.*)$/m.exec(await pending)![1]!);
    expect(data.event).toBeUndefined();
    expect(data.agents).toEqual([expect.objectContaining({ sessionId: 'crashed', status: 'idle' })]);
    await reader.cancel();
  });
});
