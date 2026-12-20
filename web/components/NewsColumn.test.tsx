import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import type { AgentSession, DashboardState, NewsTopic } from '../../shared/types';
import { App } from '../App';
import { FakeEventSource } from '../testing/FakeEventSource';
import { NewsColumn } from './NewsColumn';

const NOW = new Date(2026, 11, 17, 14, 32, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;

const item = (n: number, extra: Partial<NewsTopic> = {}): NewsTopic => ({
  id: `id-${n}`, category: 'devweb', source: 'Smashing Magazine', title: `Article ${n}`,
  link: `https://example.com/${n}`, publishedAt: NOW - n * HOUR,
  otherSources: [], summary: null, image: null, tags: [], score: 0, important: false, ...extra,
});

const items = (count: number, category: NewsTopic['category'] = 'devweb') =>
  Array.from({ length: count }, (_, i) => item(i + 1, { category, id: `${category}-${i}` }));

describe('NewsColumn', () => {
  it('overview: at most `limit` topics, a featured first row then compact rows', () => {
    render(<NewsColumn category="devweb" layout="overview" topics={items(14)} errors={[]} limit={7} now={NOW} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(7);
    expect(rows[0]!.classList.contains('topic-featured')).toBe(true);
    expect(rows.slice(1).every((r) => r.classList.contains('topic-compact'))).toBe(true);
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('logbook: at most `limit` full rows, in the order given, under day headings', () => {
    render(<NewsColumn category="devweb" layout="logbook" topics={items(14)} errors={[]} limit={8} now={NOW} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(8);
    expect(rows.every((r) => r.classList.contains('topic-full'))).toBe(true);
    expect(rows[0]!.textContent).toContain('Article 1');
    expect(rows[7]!.textContent).toContain('Article 8');
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThan(0);
  });

  it('titles the column in French', () => {
    const { container } = render(<NewsColumn category="cyber" layout="overview" topics={[]} errors={[]} limit={8} now={NOW} />);
    expect(screen.getByRole('heading', { name: 'Cyber' })).toBeTruthy();
    expect(container.querySelector('[data-category="cyber"]')).not.toBeNull();
  });

  it('flags the sources in error on the header, and nothing when all are fine', () => {
    const { rerender } = render(<NewsColumn category="cyber" layout="logbook" topics={[]} errors={['Zataz', 'CERT-FR avis']} limit={8} now={NOW} />);
    const warn = screen.getByRole('img', { name: 'Sources en erreur : Zataz, CERT-FR avis' });
    expect(warn.getAttribute('title')).toBe('Sources en erreur : Zataz, CERT-FR avis');
    expect(warn.getAttribute('tabindex')).toBe('0'); // reachable by keyboard, not only on hover
    rerender(<NewsColumn category="cyber" layout="logbook" topics={[]} errors={[]} limit={8} now={NOW} />);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it.each(['overview', 'logbook'] as const)('%s: says so when a column has no article yet', (layout) => {
    render(<NewsColumn category="devweb" layout={layout} topics={[]} errors={[]} limit={8} now={NOW} />);
    expect(screen.getByText('Aucun article pour le moment.')).toBeTruthy();
  });
});

describe('news columns in the dashboard', () => {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  const state = (agents: AgentSession[]): DashboardState => ({
    now: NOW, agents, activity: [], monitors: null, vps: null,
    news: { devweb: items(14, 'devweb'), cyber: items(14, 'cyber') }, une: [],
    feedErrors: [{ source: 'Zataz', category: 'cyber' }],
    links: [],
  });

  const working: AgentSession = {
    sessionId: 's1', project: 'WebHome', status: 'working', startedAt: NOW - 4 * MIN, lastEventAt: NOW, toolCount: 3,
  };

  async function renderWith(agents: AgentSession[]) {
    vi.stubGlobal('fetch', vi.fn(async () => json(state(agents))));
    render(<App />);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return screen.getByRole('region', { name: 'Veille' });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    FakeEventSource.reset();
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => { vi.useRealTimers(); document.title = ''; });

  it('shows 13 topics per column without agents (featured row counts as two)', async () => {
    const news = await renderWith([]);
    for (const name of ['Dev web', 'Cyber']) {
      const col = within(news).getByRole('heading', { name: new RegExp(`^${name}`) }).closest('section')!;
      expect(within(col).getAllByRole('listitem'), name).toHaveLength(13);
    }
  });

  it('shows 7 topics per column while agents are shown', async () => {
    const news = await renderWith([working]);
    for (const name of ['Dev web', 'Cyber']) {
      const col = within(news).getByRole('heading', { name: new RegExp(`^${name}`) }).closest('section')!;
      expect(within(col).getAllByRole('listitem'), name).toHaveLength(7);
    }
  });

  it('routes each source in error to its own column', async () => {
    const news = await renderWith([]);
    expect(within(news).getAllByRole('img', { name: /Sources en erreur/ })).toHaveLength(1);
    const cyber = within(news).getByRole('heading', { name: /^Cyber/ }).closest('section')!;
    expect(within(cyber).getByRole('img', { name: 'Sources en erreur : Zataz' })).toBeTruthy();
  });
});
