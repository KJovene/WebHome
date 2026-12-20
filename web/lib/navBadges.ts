import { isShown } from '../../shared/agents';
import type { DashboardState } from '../../shared/types';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface NavBadges {
  /** Running sessions (working or waiting); orange as soon as one waits, green while they work. */
  agents: { count: number; tone: 'working' | 'waiting' | 'none' };
  /** 'down': a site is down · 'unknown': Uptime Kuma unreachable or empty · 'ok': nothing to say. */
  vps: 'down' | 'unknown' | 'ok';
  /** Important topics (score ≥ 6) of the last 24 h, both columns together. */
  veille: number;
}

export function navBadges(state: DashboardState, now: number): NavBadges {
  const running = state.agents.filter((s) => isShown(s, now) && (s.status === 'working' || s.status === 'waiting'));
  const tone = running.some((s) => s.status === 'waiting') ? 'waiting' : running.length > 0 ? 'working' : 'none';

  const monitors = state.monitors;
  const vps = !monitors || monitors.length === 0 ? 'unknown' : monitors.some((m) => !m.up) ? 'down' : 'ok';

  let veille = 0;
  for (const topics of Object.values(state.news)) {
    for (const t of topics) if (t.important && now - t.publishedAt < DAY_MS) veille++;
  }

  return { agents: { count: running.length, tone }, vps, veille };
}
