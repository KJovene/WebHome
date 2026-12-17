import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';
import { hashPassword } from '../../server/auth/password.js';
import { EventStore } from '../../server/agents/store.js';
import { Hub } from '../../server/agents/hub.js';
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
      news: { badminton: [], devweb: [], cyber: [] }, feedErrors: [], links: [],
    });
    expect(typeof s.now).toBe('number');
  });

  it('uses injected providers', async () => {
    const custom = createApp({
      config: { ...loadConfig({ NODE_ENV: 'test' }), loginPasswordHash: hash }, db, hub, events: store,
      providers: {
        vps: () => null, monitors: () => [{ name: 'a', up: true }],
        news: () => ({ news: { badminton: [], devweb: [], cyber: [] }, feedErrors: ['X'] }),
        links: () => [{ title: 'T', links: [] }],
      },
    });
    const login = await custom.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }),
    });
    const c = (login.headers.get('set-cookie') ?? '').split(';')[0]!;
    const s = (await (await custom.request('/api/state', { headers: { cookie: c } })).json()) as DashboardState;
    expect(s.monitors).toEqual([{ name: 'a', up: true }]);
    expect(s.feedErrors).toEqual(['X']);
    expect(s.links).toEqual([{ title: 'T', links: [] }]);
  });

  it('lists live agents and activity (newest first, only for listed sessions, max 50)', async () => {
    const now = Date.now();
    await postEvent({ session_id: 'live', ts: now - 60_000 });
    for (let i = 0; i < 60; i++) {
      await postEvent({ session_id: 'live', event: 'PreToolUse', ts: now - 50_000 + i, tool: 'Bash', target: `c${i}`, tool_use_id: `t${i}`, prompt: undefined });
    }
    // An ended session is not in `agents`, so its events stay out of `activity`.
    await postEvent({ session_id: 'gone', ts: now - 30_000 });
    await postEvent({ session_id: 'gone', event: 'SessionEnd', ts: now - 20_000, prompt: undefined });

    const s = (await (await app.request('/api/state', { headers: { cookie } })).json()) as DashboardState;
    expect(s.agents.map((a) => a.sessionId)).toEqual(['live']);
    expect(s.agents[0]!.status).toBe('working');
    expect(s.activity).toHaveLength(50);
    expect(new Set(s.activity.map((e) => e.sessionId))).toEqual(new Set(['live']));
    const ts = s.activity.map((e) => e.ts);
    expect(ts).toEqual([...ts].sort((a, b) => b - a));
    expect(s.activity[0]!.target).toBe('c59');
  });
});

describe('GET /api/stream', () => {
  it('emits an agents message (with id) after an event is posted, then unsubscribes on cancel', async () => {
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
    // After cancel, publishing must not throw and the subscriber is gone.
    await new Promise((r) => setTimeout(r, 10));
    expect(() => hub.publish({ type: 'monitors', monitors: null })).not.toThrow();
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

  it('sends a ping comment every 25 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const res = await app.request('/api/stream', { headers: { cookie } });
    const reader = res.body!.getReader();
    await readUntil(reader, (t) => t.includes(': connected'));
    await vi.advanceTimersByTimeAsync(24_999);
    const pending = readUntil(reader, (t) => t.includes(': ping'));
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toContain(': ping');
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
