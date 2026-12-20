import type { AgentEvent, AgentSession, DashboardState, NewsCategory, NewsTopic } from '../../shared/types';

/** Shared fixtures for the page tests. */
export const NOW = new Date(2026, 11, 17, 14, 32, 0).getTime();
export const MIN = 60_000;
export const HOUR = 60 * MIN;

export const session = (extra: Partial<AgentSession> = {}): AgentSession => ({
  sessionId: 's1', project: 'WebHome', branch: 'design/webhome', status: 'working',
  task: 'écrire le panneau latéral', lastTool: 'Edit', lastTarget: 'web/App.tsx',
  startedAt: NOW - 4 * MIN, lastEventAt: NOW - 2000, toolCount: 37, ...extra,
});

export const event = (id: number, extra: Partial<AgentEvent> = {}): AgentEvent => ({
  id, sessionId: 's1', event: 'PreToolUse', ts: NOW - (100 - id) * 1000,
  project: 'WebHome', cwd: '/Users/kevin/WebHome', tool: 'Bash', target: `npm test ${id}`, ...extra,
});

/** `count` items of one category, one hour apart, newest first. */
export const newsItems = (category: NewsCategory, count: number, firstAgeMs = HOUR): NewsTopic[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `${category}-${i}`, category, source: 'Source', title: `${category} ${i + 1}`,
    link: `https://example.com/${category}/${i}`, publishedAt: NOW - firstAgeMs - i * HOUR,
    otherSources: [], summary: null, image: null, tags: [], score: 0, important: false,
  }));

export const baseState = (extra: Partial<DashboardState> = {}): DashboardState => ({
  now: NOW, agents: [], activity: [], monitors: null, vps: null,
  news: { devweb: [], cyber: [] }, une: [], feedErrors: [], links: [], ...extra,
});
