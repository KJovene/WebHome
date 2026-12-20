import { describe, expect, it } from 'vitest';
import type { AgentSession } from '../../shared/types';
import { tabTitle } from './tabTitle';

const NOW = 1_800_000_000_000;
const session = (status: AgentSession['status'], extra: Partial<AgentSession> = {}): AgentSession => ({
  sessionId: `s-${Math.random()}`, project: 'WebHome', status,
  startedAt: NOW - 60_000, lastEventAt: NOW - 1000, toolCount: 0, ...extra,
});

describe('tabTitle', () => {
  it('counts working agents', () => {
    expect(tabTitle([session('working'), session('working')], NOW)).toBe('● 2 agents · WebHome');
    expect(tabTitle([session('working')], NOW)).toBe('● 1 agent · WebHome');
  });

  it('shows waiting agents first: they need an answer', () => {
    expect(tabTitle([session('working'), session('waiting')], NOW)).toBe('◐ 1 attend · WebHome');
    expect(tabTitle([session('waiting'), session('waiting')], NOW)).toBe('◐ 2 attendent · WebHome');
  });

  it('is plain WebHome when no agent works or waits', () => {
    expect(tabTitle([], NOW)).toBe('WebHome');
    expect(tabTitle([session('idle', { idleSince: NOW - 10_000 })], NOW)).toBe('WebHome');
    expect(tabTitle([session('ended')], NOW)).toBe('WebHome');
  });
});
