import { describe, expect, it } from 'vitest';
import { WAITING_TYPES, computeSessions, isShown } from '../../shared/agents.js';
import type { AgentEvent } from '../../shared/types.js';

const MIN = 60_000;
const NOW = 10_000_000_000;
let nextId = 1;
const ev = (event: AgentEvent['event'], ts: number, over: Partial<AgentEvent> = {}): AgentEvent => ({
  id: nextId++, sessionId: 's1', event, ts, project: 'WebHome', cwd: '/x', ...over,
});
const one = (events: AgentEvent[], now = NOW) => computeSessions(events, now)[0];

describe('computeSessions status rules', () => {
  it.each(['UserPromptSubmit', 'PreToolUse', 'PostToolUse'] as const)('%s means working', (name) => {
    expect(one([ev(name, NOW - 5_000)])?.status).toBe('working');
  });
  it.each(WAITING_TYPES)('Notification %s means waiting', (t) => {
    const s = one([ev('PreToolUse', NOW - 9_000), ev('Notification', NOW - 5_000, { notificationType: t, message: 'Autoriser ?' })]);
    expect(s).toMatchObject({ status: 'waiting', waitingMessage: 'Autoriser ?' });
  });
  it('Stop means idle with idleSince = its ts', () => {
    const s = one([ev('PreToolUse', NOW - 9_000), ev('Stop', NOW - 5_000)]);
    expect(s).toMatchObject({ status: 'idle', idleSince: NOW - 5_000 });
  });
  it('Notification idle_prompt means idle', () => {
    const s = one([ev('PreToolUse', NOW - 9_000), ev('Notification', NOW - 5_000, { notificationType: 'idle_prompt' })]);
    expect(s).toMatchObject({ status: 'idle', idleSince: NOW - 5_000 });
  });
  it('SessionEnd excludes the session', () => {
    expect(computeSessions([ev('PreToolUse', NOW - 9_000), ev('SessionEnd', NOW - 5_000)], NOW)).toEqual([]);
  });
  it('nothing for 2 h ends the session', () => {
    expect(computeSessions([ev('Stop', NOW - 2 * 60 * MIN - 1)], NOW)).toEqual([]);
    expect(computeSessions([ev('Stop', NOW - 2 * 60 * MIN)], NOW)).toHaveLength(1);
  });
  it('a waiting session 30 min old is still waiting', () => {
    const s = one([ev('Notification', NOW - 30 * MIN, { notificationType: 'permission_prompt' })]);
    expect(s?.status).toBe('waiting');
  });
  it('a waiting session silent for 59 min is still waiting', () => {
    const s = one([ev('PreToolUse', NOW - 70 * MIN), ev('Notification', NOW - 59 * MIN, { notificationType: 'permission_prompt', message: 'ok ?' })]);
    expect(s).toMatchObject({ status: 'waiting', waitingMessage: 'ok ?' });
  });
  it('a waiting session silent for 61 min falls back to idle since its last status event', () => {
    const asked = NOW - 61 * MIN;
    const s = one([
      ev('PreToolUse', NOW - 70 * MIN),
      ev('Notification', asked, { notificationType: 'permission_prompt', message: 'ok ?' }),
      ev('SubagentStop', NOW - 1_000), // not status-relevant: does not reset the clock
    ]);
    expect(s).toMatchObject({ status: 'idle', idleSince: asked });
    expect(s?.waitingMessage).toBeUndefined();
    expect(isShown(s!, NOW)).toBe(false);
  });
  it('an idle_prompt while waiting keeps the session waiting (and its message)', () => {
    const s = one([
      ev('PreToolUse', NOW - 9_000),
      ev('Notification', NOW - 8_000, { notificationType: 'permission_prompt', message: 'Autoriser ?' }),
      ev('Notification', NOW - 2_000, { notificationType: 'idle_prompt' }),
    ]);
    expect(s).toMatchObject({ status: 'waiting', waitingMessage: 'Autoriser ?' });
  });
  it('an idle_prompt does not reset the 60 min waiting clock', () => {
    const s = one([
      ev('Notification', NOW - 61 * MIN, { notificationType: 'permission_prompt' }),
      ev('Notification', NOW - 60 * MIN, { notificationType: 'idle_prompt' }),
    ]);
    expect(s).toMatchObject({ status: 'idle', idleSince: NOW - 61 * MIN });
  });
  it('a waiting session older than 2 h ends', () => {
    expect(computeSessions([ev('Notification', NOW - 121 * MIN, { notificationType: 'permission_prompt' })], NOW)).toEqual([]);
  });
  it('a working session silent for 11 min becomes idle since its last event', () => {
    const last = NOW - 11 * MIN;
    const s = one([ev('PreToolUse', last)]);
    expect(s).toMatchObject({ status: 'idle', idleSince: last });
    expect(isShown(s!, NOW)).toBe(false);
  });
  it('a working session silent for 9 min is still working', () => {
    expect(one([ev('PreToolUse', NOW - 9 * MIN)])?.status).toBe('working');
  });
  it('SubagentStop, SessionStart and other notifications do not change status', () => {
    const base = [ev('PreToolUse', NOW - 9_000)];
    expect(one([...base, ev('SubagentStop', NOW - 5_000)])?.status).toBe('working');
    expect(one([...base, ev('Notification', NOW - 5_000, { notificationType: 'auth_success' })])?.status).toBe('working');
    expect(one([ev('Stop', NOW - 9_000), ev('SessionStart', NOW - 5_000)])?.status).toBe('idle');
  });
  it('a stray SubagentStop does not reset the 10 min silence clock', () => {
    const s = one([ev('PreToolUse', NOW - 11 * MIN), ev('SubagentStop', NOW - 1_000)]);
    expect(s).toMatchObject({ status: 'idle', idleSince: NOW - 11 * MIN, lastEventAt: NOW - 1_000 });
  });
  it('a stray SubagentStop does not keep a 2 h old session alive', () => {
    expect(computeSessions([ev('Stop', NOW - 121 * MIN), ev('SubagentStop', NOW - 1_000)], NOW)).toEqual([]);
  });
  it('waiting then new activity goes back to working', () => {
    const s = one([
      ev('Notification', NOW - 9_000, { notificationType: 'permission_prompt', message: 'ok ?' }),
      ev('PostToolUse', NOW - 5_000),
    ]);
    expect(s?.status).toBe('working');
    expect(s?.waitingMessage).toBeUndefined();
  });
});

describe('computeSessions fields', () => {
  it('ignores arrival order', () => {
    nextId = 1;
    const events = [
      ev('SessionStart', NOW - 50_000, { branch: 'main' }),
      ev('UserPromptSubmit', NOW - 40_000, { prompt: 'first\nsecond' }),
      ev('PreToolUse', NOW - 30_000, { tool: 'Bash', target: 'ls', toolUseId: 'a' }),
      ev('Stop', NOW - 20_000),
      ev('PreToolUse', NOW - 10_000, { tool: 'Read', target: 'x.ts', toolUseId: 'b' }),
    ];
    const expected = one(events);
    const shuffled = [events[3]!, events[0]!, events[4]!, events[2]!, events[1]!];
    expect(one(shuffled)).toEqual(expected);
    expect(expected?.status).toBe('working');
  });
  it('uses id as tie-breaker for equal ts', () => {
    const a = ev('Stop', NOW - 5_000);
    const b = ev('PreToolUse', NOW - 5_000);
    expect(one([b, a])?.status).toBe('working');
  });
  it('dedupes same tool_use_id and counts events without one', () => {
    const s = one([
      ev('PreToolUse', NOW - 5_000, { toolUseId: 'a' }),
      ev('PreToolUse', NOW - 4_000, { toolUseId: 'a' }),
      ev('PreToolUse', NOW - 3_000, { toolUseId: 'b' }),
      ev('PreToolUse', NOW - 2_000),
      ev('PreToolUse', NOW - 1_000),
      ev('PostToolUse', NOW - 500, { toolUseId: 'b' }),
    ]);
    expect(s?.toolCount).toBe(4);
  });
  it('derives task, last tool, branch and startedAt', () => {
    const s = one([
      ev('SessionStart', NOW - 90_000, { branch: 'main' }),
      ev('UserPromptSubmit', NOW - 80_000, { prompt: 'old' }),
      ev('UserPromptSubmit', NOW - 70_000, { prompt: 'Fix the bug\nwith details', branch: '' }),
      ev('PreToolUse', NOW - 60_000, { tool: 'Edit', target: 'a.ts', toolUseId: 'a', branch: 'feat/x' }),
      ev('PreToolUse', NOW - 50_000, { tool: 'Bash', target: 'npm test', toolUseId: 'b' }),
    ]);
    expect(s).toMatchObject({
      sessionId: 's1', project: 'WebHome', task: 'Fix the bug', branch: 'feat/x',
      lastTool: 'Bash', lastTarget: 'npm test', startedAt: NOW - 90_000, lastEventAt: NOW - 50_000,
    });
  });
  it('groups by session and orders by lastEventAt desc', () => {
    const r = computeSessions([
      ev('PreToolUse', NOW - 9_000, { sessionId: 'old' }),
      ev('PreToolUse', NOW - 1_000, { sessionId: 'new' }),
      ev('SessionEnd', NOW - 500, { sessionId: 'gone' }),
    ], NOW);
    expect(r.map((s) => s.sessionId)).toEqual(['new', 'old']);
  });
});

describe('isShown', () => {
  const idle = (since: number) => ({ status: 'idle', idleSince: since } as never);
  it('working and waiting are shown', () => {
    expect(isShown({ status: 'working' } as never, NOW)).toBe(true);
    expect(isShown({ status: 'waiting' } as never, NOW)).toBe(true);
  });
  it('idle is shown for less than 60 s', () => {
    expect(isShown(idle(NOW - 59_000), NOW)).toBe(true);
    expect(isShown(idle(NOW - 61_000), NOW)).toBe(false);
  });
  it('ended is not shown', () => {
    expect(isShown({ status: 'ended' } as never, NOW)).toBe(false);
  });
});
