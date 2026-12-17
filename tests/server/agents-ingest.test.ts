import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';
import { EventStore } from '../../server/agents/store.js';
import { Hub } from '../../server/agents/hub.js';
import type { StreamMessage } from '../../shared/types.js';

const TOKEN = 'test-agent-token';
let db: Database;
let hub: Hub;
let store: EventStore;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  db = openDb(':memory:');
  hub = new Hub();
  store = new EventStore(db);
  app = createApp({
    config: loadConfig({ NODE_ENV: 'test', AGENT_TOKEN: TOKEN }),
    db, hub, events: store,
  });
});
afterEach(() => { db.close(); });

const ev = (over: Record<string, unknown> = {}) => ({
  session_id: 's1', event: 'PreToolUse', ts: 1_000, project: 'WebHome', cwd: '/x',
  tool: 'Bash', target: 'ls', tool_use_id: 't1', ...over,
});

const post = (body: unknown, headers: Record<string, string> = {}, raw?: string) =>
  app.request('/api/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}`, ...headers },
    body: raw ?? JSON.stringify(body),
  });

describe('POST /api/events auth', () => {
  it('401 without a token', async () => {
    const res = await app.request('/api/events', { method: 'POST', body: JSON.stringify(ev()) });
    expect(res.status).toBe(401);
  });
  it('401 with a wrong token (including different length)', async () => {
    expect((await post(ev(), { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await post(ev(), { authorization: `Bearer ${TOKEN}x` })).status).toBe(401);
    expect((await post(ev(), { authorization: TOKEN })).status).toBe(401);
  });
  it('does not accept a session cookie instead of the token', async () => {
    const res = await app.request('/api/events', {
      method: 'POST', headers: { cookie: 'wh_session=abc' }, body: JSON.stringify(ev()),
    });
    expect(res.status).toBe(401);
  });
  it('writes nothing when unauthorized', async () => {
    await post(ev(), { authorization: 'Bearer nope' });
    expect(store.since(0)).toEqual([]);
  });
});

describe('POST /api/events validation', () => {
  it('202 on a valid event and maps snake_case to camelCase', async () => {
    expect((await post(ev())).status).toBe(202);
    const [e] = store.since(0);
    expect(e).toMatchObject({
      sessionId: 's1', event: 'PreToolUse', ts: 1_000, project: 'WebHome', cwd: '/x',
      tool: 'Bash', target: 'ls', toolUseId: 't1',
    });
    expect(e!.id).toBeGreaterThan(0);
  });
  it('accepts an array of events (max 20)', async () => {
    const batch = Array.from({ length: 20 }, (_, i) => ev({ tool_use_id: `t${i}` }));
    expect((await post(batch)).status).toBe(202);
    expect(store.since(0)).toHaveLength(20);
    expect((await post([...batch, ev({ tool_use_id: 'extra' })])).status).toBe(400);
  });
  it('400 on schema errors', async () => {
    expect((await post(ev({ event: 'Bogus' }))).status).toBe(400);
    expect((await post(ev({ session_id: undefined }))).status).toBe(400);
    expect((await post(ev({ ts: 'now' }))).status).toBe(400);
    expect((await post([])).status).toBe(400);
    expect((await post(null, {}, 'not json')).status).toBe(400);
  });
  it('rejects the whole batch if one event is invalid', async () => {
    expect((await post([ev(), ev({ event: 'Bogus' })])).status).toBe(400);
    expect(store.since(0)).toEqual([]);
  });
  it('truncates over-long strings and strips unknown fields', async () => {
    const res = await post(ev({
      prompt: 'p'.repeat(500), target: 't'.repeat(500), message: 'm'.repeat(500),
      project: 'j'.repeat(500), cwd: 'c'.repeat(500), secret: 'leak',
    }));
    expect(res.status).toBe(202);
    const [e] = store.since(0);
    expect(e!.prompt).toHaveLength(200);
    expect(e!.target).toHaveLength(120);
    expect(e!.message).toHaveLength(200);
    expect(e!.project).toHaveLength(100);
    expect(e!.cwd).toHaveLength(300);
    expect(e).not.toHaveProperty('secret');
  });
  it('413 above 8 KB', async () => {
    const res = await post(null, {}, JSON.stringify([ev({ prompt: 'x'.repeat(9000) })]));
    expect(res.status).toBe(413);
    expect(store.since(0)).toEqual([]);
  });
});

describe('dedupe and publish', () => {
  it('stores a duplicate (session, event, tool_use_id) once', async () => {
    await post(ev());
    await post(ev({ ts: 2_000 }));
    expect(store.since(0)).toHaveLength(1);
  });
  it('does not dedupe events without a tool_use_id', async () => {
    await post(ev({ event: 'Stop', tool_use_id: undefined }));
    await post(ev({ event: 'Stop', tool_use_id: undefined, ts: 2_000 }));
    expect(store.since(0)).toHaveLength(2);
  });
  it('publishes one message per new event only', async () => {
    const got: StreamMessage[] = [];
    const off = hub.subscribe((m) => got.push(m));
    const ts = Date.now() - 1_000;
    await post([ev({ ts }), ev({ ts, tool_use_id: 't2' })]);
    await post(ev({ ts })); // duplicate
    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({
      type: 'agents', agents: [{ sessionId: 's1', toolCount: 1 }], event: { sessionId: 's1', toolUseId: 't1' },
    });
    expect(got[1]).toMatchObject({ agents: [{ sessionId: 's1', toolCount: 2 }] });
    off();
    await post(ev({ tool_use_id: 't3' }));
    expect(got).toHaveLength(2);
  });
  it('publishes the computed sessions with the message', async () => {
    const got: StreamMessage[] = [];
    hub.subscribe((m) => got.push(m));
    await post(ev({ ts: Date.now() - 1_000 }));
    expect(got[0]).toMatchObject({ type: 'agents', agents: [{ sessionId: 's1', status: 'working', toolCount: 1 }] });
  });
  it('keeps full history of a session that is still active after more than 2 h', async () => {
    const H = 3_600_000;
    const now = Date.now();
    await post([
      ev({ event: 'SessionStart', ts: now - 3 * H, branch: 'feat/x', tool_use_id: undefined }),
      ev({ event: 'UserPromptSubmit', ts: now - 3 * H + 1_000, prompt: 'Build it', tool_use_id: undefined }),
      ev({ ts: now - 3 * H + 2_000, tool_use_id: 'a' }),
      ev({ ts: now - 3 * H + 3_000, tool_use_id: 'b' }),
    ]);
    const got: StreamMessage[] = [];
    hub.subscribe((m) => got.push(m));
    await post(ev({ ts: now - 1_000, tool_use_id: 'c' }));
    expect(got[0]).toMatchObject({
      agents: [{ startedAt: now - 3 * H, task: 'Build it', branch: 'feat/x', toolCount: 3 }],
    });
  });
  it('clamps a ts more than 5 min in the future to server time', async () => {
    const before = Date.now();
    await post(ev({ ts: before + 6 * 60_000 }));
    const [e] = store.since(0);
    expect(e!.ts).toBeGreaterThanOrEqual(before);
    expect(e!.ts).toBeLessThanOrEqual(Date.now());
  });
  it('keeps a ts less than 5 min in the future', async () => {
    const ts = Date.now() + 2 * 60_000;
    await post(ev({ ts }));
    expect(store.since(0)[0]!.ts).toBe(ts);
  });
  it('a throwing subscriber does not break ingestion', async () => {
    hub.subscribe(() => { throw new Error('boom'); });
    expect((await post(ev())).status).toBe(202);
  });
});

describe('EventStore', () => {
  const base = { sessionId: 's', event: 'Stop' as const, project: 'p', cwd: '/' };
  it('since() returns events with ts >= given, ordered by id', () => {
    store.insert({ ...base, ts: 10 });
    store.insert({ ...base, ts: 20 });
    expect(store.since(15).map((e) => e.ts)).toEqual([20]);
    expect(store.since(0).map((e) => e.ts)).toEqual([10, 20]);
  });
  it('purgeOlderThan(48h) deletes only older rows', () => {
    const H = 3_600_000;
    const now = Date.now();
    store.insert({ ...base, ts: now - 49 * H });
    store.insert({ ...base, ts: now - 47 * H });
    expect(store.purgeOlderThan(48 * H)).toBe(1);
    expect(store.since(0)).toHaveLength(1);
  });
});

describe('login body limit', () => {
  it('413 above 4 KB on /api/login', async () => {
    const res = await app.request('/api/login', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: 'x'.repeat(5000) }),
    });
    expect(res.status).toBe(413);
  });
});
