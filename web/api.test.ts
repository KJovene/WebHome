import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  connectStream, fetchState, logout, STATE_TIMEOUT_MS, STREAM_RETRY_MS, STREAM_SILENCE_MS, type StreamHandlers,
} from './api';
import { FakeEventSource } from './testing/FakeEventSource';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('fetchState', () => {
  it('returns the dashboard state', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ now: 1 })));
    expect(await fetchState()).toEqual({ now: 1 });
  });

  it('gives up after a timeout so a hung server cannot block the reconnection checks', async () => {
    const fetchMock = vi.fn(async () => json({ now: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await fetchState();
    expect(timeout).toHaveBeenCalledWith(STATE_TIMEOUT_MS);
    expect(STATE_TIMEOUT_MS).toBe(10_000);
    expect(fetchMock).toHaveBeenCalledWith('/api/state', expect.objectContaining({ signal: timeout.mock.results[0]!.value }));
  });

  it("returns 'unauthorized' on 401", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'unauthorized' }, 401)));
    expect(await fetchState()).toBe('unauthorized');
  });

  it('throws on other errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 502)));
    await expect(fetchState()).rejects.toThrow('502');
  });
});

describe('logout', () => {
  it.each([[false, '/api/logout'], [true, '/api/logout-all']])('everywhere=%s posts to %s', async (everywhere, url) => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await logout(everywhere);
    expect(fetchMock).toHaveBeenCalledWith(url, expect.objectContaining({ method: 'POST' }));
  });

  it('treats 401 on logout-all as already logged out', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 401 })));
    await expect(logout(true)).resolves.toBeUndefined();
  });

  it('throws when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })));
    await expect(logout(false)).rejects.toThrow();
  });
});

describe('connectStream', () => {
  const state = { now: 1, agents: [], activity: [] };
  const agentsMsg = (id: number) => ({
    type: 'agents', agents: [],
    event: { id, sessionId: 's', event: 'PreToolUse', ts: id, project: 'p', cwd: '/p' },
  });

  const makeHandlers = () => ({
    onMessage: vi.fn<StreamHandlers['onMessage']>(), onState: vi.fn<StreamHandlers['onState']>(),
    onStatus: vi.fn<StreamHandlers['onStatus']>(), onUnauthorized: vi.fn<StreamHandlers['onUnauthorized']>(),
  });
  let handlers: ReturnType<typeof makeHandlers>;
  let fetchMock: ReturnType<typeof vi.fn>;
  const flush = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    FakeEventSource.reset();
    vi.stubGlobal('EventSource', FakeEventSource);
    fetchMock = vi.fn(async () => json(state));
    vi.stubGlobal('fetch', fetchMock);
    handlers = makeHandlers();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('opens /api/stream, reports live and forwards every message type', () => {
    connectStream(handlers);
    const es = FakeEventSource.last;
    expect(es.url).toBe('/api/stream');
    es.open();
    expect(handlers.onStatus).toHaveBeenLastCalledWith('live');
    es.send('agents', agentsMsg(7), '7');
    es.send('vps', { type: 'vps', vps: null });
    es.send('monitors', { type: 'monitors', monitors: null });
    es.send('news', { type: 'news', news: {}, feedErrors: [] });
    expect(handlers.onMessage.mock.calls.map(([m]) => m.type)).toEqual(['agents', 'vps', 'monitors', 'news']);
    expect(handlers.onMessage.mock.calls[0]![0]).toEqual(agentsMsg(7));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores a malformed frame instead of throwing', () => {
    connectStream(handlers);
    FakeEventSource.last.open();
    FakeEventSource.last.sendRaw('vps', '{not json');
    expect(handlers.onMessage).not.toHaveBeenCalled();
  });

  it('on a drop: reports reconnecting, then re-fetches /api/state when the stream reopens', async () => {
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    expect(handlers.onStatus).toHaveBeenLastCalledWith('reconnecting');
    await flush();
    fetchMock.mockClear();
    es.open();
    await flush();
    expect(fetchMock).toHaveBeenCalledWith('/api/state', expect.anything());
    expect(handlers.onState).toHaveBeenCalledWith(state);
    expect(handlers.onStatus).toHaveBeenLastCalledWith('live');
  });

  it('replays messages that arrive while the state is being re-fetched, after the new state', async () => {
    let release: () => void = () => {};
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    await flush();
    handlers.onState.mockClear();
    fetchMock.mockImplementation(() => new Promise((r) => { release = () => r(json(state)); }));
    es.open();
    es.send('agents', agentsMsg(9), '9');
    expect(handlers.onMessage).not.toHaveBeenCalled();
    release();
    await flush();
    expect(handlers.onState.mock.invocationCallOrder[0]!)
      .toBeLessThan(handlers.onMessage.mock.invocationCallOrder[0]!);
    expect(handlers.onMessage).toHaveBeenCalledWith(agentsMsg(9));
  });

  it('goes to login when the session expired (401 right after the drop)', async () => {
    fetchMock.mockImplementation(async () => json({ error: 'unauthorized' }, 401));
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    await flush();
    expect(handlers.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('goes to login when the state re-fetch on reopen answers 401', async () => {
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    await flush();
    handlers.onState.mockClear();
    fetchMock.mockImplementation(async () => json({ error: 'unauthorized' }, 401));
    es.open();
    await flush();
    expect(handlers.onUnauthorized).toHaveBeenCalledTimes(1);
    expect(handlers.onState).not.toHaveBeenCalled();
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('keeps reconnecting while the server is unreachable', async () => {
    fetchMock.mockImplementation(async () => { throw new TypeError('Failed to fetch'); });
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    await flush();
    es.fail();
    await flush();
    expect(handlers.onUnauthorized).not.toHaveBeenCalled();
    expect(handlers.onStatus).toHaveBeenLastCalledWith('reconnecting');
    expect(es.readyState).not.toBe(FakeEventSource.CLOSED);
  });

  it('opens a new stream itself when the browser gave up (e.g. 502 during a redeploy)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fetchMock.mockImplementation(async () => json({}, 502));
    connectStream(handlers);
    FakeEventSource.last.open();
    FakeEventSource.last.fail(false);
    await vi.advanceTimersByTimeAsync(STREAM_RETRY_MS - 1);
    expect(FakeEventSource.instances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeEventSource.instances).toHaveLength(2);
    fetchMock.mockImplementation(async () => json(state));
    FakeEventSource.last.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(handlers.onState).toHaveBeenCalledWith(state);
    expect(handlers.onStatus).toHaveBeenLastCalledWith('live');
  });

  it('the returned function closes the stream and silences every handler', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stop = connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail(false);
    stop();
    expect(es.readyState).toBe(FakeEventSource.CLOSED);
    await vi.advanceTimersByTimeAsync(STREAM_RETRY_MS * 2);
    expect(FakeEventSource.instances).toHaveLength(1);
    es.send('vps', { type: 'vps', vps: null });
    expect(handlers.onMessage).not.toHaveBeenCalled();
    expect(handlers.onUnauthorized).not.toHaveBeenCalled();
  });

  it('passes the snapshot fetched by the session check on to onState, still reconnecting', async () => {
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    await flush();
    expect(handlers.onState).toHaveBeenCalledWith(state);
    expect(handlers.onStatus).toHaveBeenLastCalledWith('reconnecting');
  });

  it('does not let a slow session check overwrite the snapshot of a reconnection that started after it', async () => {
    const stale = { ...state, now: 0 };
    let releaseCheck: () => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((r) => { releaseCheck = () => r(json(stale)); }));
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();
    es.open(); // reconnected before the check answered: this refresh fetches `state`
    await flush();
    releaseCheck();
    await flush();
    expect(handlers.onState.mock.calls).toEqual([[state]]);
  });

  it('still schedules a new stream when the browser gives up while a check is in flight', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let releaseCheck: () => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((r) => { releaseCheck = () => r(json({}, 502)); }));
    connectStream(handlers);
    const es = FakeEventSource.last;
    es.open();
    es.fail();       // the check starts (fetch pending)
    es.fail(false);  // then the browser stops retrying: no second check
    expect(fetchMock).toHaveBeenCalledTimes(1);
    releaseCheck();
    await vi.advanceTimersByTimeAsync(STREAM_RETRY_MS);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  describe('silence watchdog', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });

    it('reconnects when no message arrives for 75 s (a half-open stream never errors)', async () => {
      expect(STREAM_SILENCE_MS).toBe(75_000);
      connectStream(handlers);
      const es = FakeEventSource.last;
      es.open();
      await vi.advanceTimersByTimeAsync(STREAM_SILENCE_MS - 1);
      expect(FakeEventSource.instances).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(es.readyState).toBe(FakeEventSource.CLOSED);
      expect(handlers.onStatus).toHaveBeenLastCalledWith('reconnecting');
      expect(FakeEventSource.instances).toHaveLength(2);
      FakeEventSource.last.open();
      await vi.advanceTimersByTimeAsync(0);
      expect(handlers.onState).toHaveBeenCalledWith(state);
      expect(handlers.onStatus).toHaveBeenLastCalledWith('live');
    });

    it('is reset by every message, heartbeats included', async () => {
      connectStream(handlers);
      const es = FakeEventSource.last;
      es.open();
      await vi.advanceTimersByTimeAsync(50_000);
      es.send('agents', { type: 'agents', agents: [] });
      await vi.advanceTimersByTimeAsync(50_000);
      es.send('vps', { type: 'vps', vps: null });
      await vi.advanceTimersByTimeAsync(STREAM_SILENCE_MS - 1);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(handlers.onStatus).not.toHaveBeenCalledWith('reconnecting');
    });

    it('is not armed while the stream is down, nor after stop', async () => {
      const stop = connectStream(handlers);
      const es = FakeEventSource.last;
      es.open();
      es.fail();
      await vi.advanceTimersByTimeAsync(STREAM_SILENCE_MS * 2);
      expect(FakeEventSource.instances).toHaveLength(1); // the browser's own retry is in charge
      es.open();
      await vi.advanceTimersByTimeAsync(0);
      stop();
      await vi.advanceTimersByTimeAsync(STREAM_SILENCE_MS * 2);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
