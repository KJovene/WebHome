import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import type { AgentSession, DashboardState, FeedItem } from '../../shared/types';
import { App } from '../App';
import { FakeEventSource } from '../testing/FakeEventSource';
import { NewsColumn } from './NewsColumn';

const NOW = new Date(2026, 11, 17, 14, 32, 0).getTime();
const MIN = 60_000;
const HOUR = 60 * MIN;

const item = (n: number, extra: Partial<FeedItem> = {}): FeedItem => ({
  id: `id-${n}`, category: 'devweb', source: 'Smashing Magazine', title: `Article ${n}`,
  link: `https://example.com/${n}`, publishedAt: NOW - n * HOUR, ...extra,
});

const items = (count: number, category: FeedItem['category'] = 'devweb') =>
  Array.from({ length: count }, (_, i) => item(i + 1, { category, id: `${category}-${i}` }));

describe('NewsColumn', () => {
  it('shows at most `limit` items, in the order given', () => {
    render(<NewsColumn category="devweb" items={items(14)} errors={[]} limit={8} now={NOW} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(8);
    expect(rows[0]!.textContent).toContain('Article 1');
    expect(rows[7]!.textContent).toContain('Article 8');
  });

  it('titles the column in French with its accent', () => {
    const { container } = render(<NewsColumn category="cyber" items={[]} errors={[]} limit={8} now={NOW} />);
    expect(screen.getByRole('heading', { name: 'Cyber' })).toBeTruthy();
    expect(container.querySelector('[data-category="cyber"]')).not.toBeNull();
  });

  it('shows the source and the age of each item, and no age when the date is unknown', () => {
    render(<NewsColumn category="devweb" items={[item(2), item(3, { source: 'Korben', publishedAt: null })]}
      errors={[]} limit={8} now={NOW} />);
    const [dated, undated] = screen.getAllByRole('listitem');
    expect(within(dated!).getByText('Smashing Magazine')).toBeTruthy();
    expect(within(dated!).getByText('il y a 2 h')).toBeTruthy();
    expect(within(undated!).getByText('Korben')).toBeTruthy();
    expect(undated!.textContent).not.toMatch(/il y a|instant/);
  });

  it('marks as « nouveau » only items under 6 h old', () => {
    const fresh = item(1, { id: 'fresh', title: 'Frais', publishedAt: NOW - 6 * HOUR + 1 });
    const edge = item(2, { id: 'edge', title: 'Pile 6 h', publishedAt: NOW - 6 * HOUR });
    const undated = item(3, { id: 'undated', title: 'Sans date', publishedAt: null });
    render(<NewsColumn category="devweb" items={[fresh, edge, undated]} errors={[]} limit={8} now={NOW} />);
    const row = (title: string) => screen.getByText(title).closest('li')!;
    expect(within(row('Frais')).queryByLabelText('nouveau')).not.toBeNull();
    expect(within(row('Pile 6 h')).queryByLabelText('nouveau')).toBeNull();
    expect(within(row('Sans date')).queryByLabelText('nouveau')).toBeNull();
  });

  it('renders a hostile title as plain text', () => {
    const title = '<img src=x onerror=alert(1)> 1 < 2 > 0';
    const { container } = render(<NewsColumn category="cyber" items={[item(1, { title })]} errors={[]} limit={8} now={NOW} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(title)).toBeTruthy();
  });

  it('opens http(s) links in a new tab without opener or referrer', () => {
    render(<NewsColumn category="devweb" items={[item(1)]} errors={[]} limit={8} now={NOW} />);
    const a = screen.getByRole('link', { name: /Article 1/ });
    expect(a.getAttribute('href')).toBe('https://example.com/1');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('renders a non-http(s) or invalid link as a plain row', () => {
    render(<NewsColumn category="cyber"
      items={[item(1, { id: 'js', title: 'Piège', link: 'javascript:alert(1)' }), item(2, { id: 'bad', title: 'Cassé', link: 'not a url' })]}
      errors={[]} limit={8} now={NOW} />);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText('Piège')).toBeTruthy();
    expect(screen.getByText('Cassé')).toBeTruthy();
  });

  it('flags the sources in error on the header, and nothing when all are fine', () => {
    const { rerender } = render(<NewsColumn category="cyber" items={[]} errors={['Zataz', 'CERT-FR avis']} limit={8} now={NOW} />);
    const warn = screen.getByRole('img', { name: 'Sources en erreur : Zataz, CERT-FR avis' });
    expect(warn.getAttribute('title')).toBe('Sources en erreur : Zataz, CERT-FR avis');
    expect(warn.getAttribute('tabindex')).toBe('0'); // reachable by keyboard, not only on hover
    rerender(<NewsColumn category="cyber" items={[]} errors={[]} limit={8} now={NOW} />);
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('says so when a column has no article yet', () => {
    render(<NewsColumn category="badminton" items={[]} errors={[]} limit={8} now={NOW} />);
    expect(screen.getByText('Aucun article pour le moment.')).toBeTruthy();
  });
});

describe('news columns in the dashboard', () => {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  const state = (agents: AgentSession[]): DashboardState => ({
    now: NOW, agents, activity: [], monitors: null, vps: null,
    news: { badminton: items(14, 'badminton'), devweb: items(14, 'devweb'), cyber: items(14, 'cyber') },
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

  it('shows 14 items per column without agents', async () => {
    const news = await renderWith([]);
    for (const name of ['Badminton', 'Dev web', 'Cyber']) {
      const col = within(news).getByRole('heading', { name: new RegExp(`^${name}`) }).closest('section')!;
      expect(within(col).getAllByRole('listitem'), name).toHaveLength(14);
    }
  });

  it('shows 8 items per column while agents are shown', async () => {
    const news = await renderWith([working]);
    for (const name of ['Badminton', 'Dev web', 'Cyber']) {
      const col = within(news).getByRole('heading', { name: new RegExp(`^${name}`) }).closest('section')!;
      expect(within(col).getAllByRole('listitem'), name).toHaveLength(8);
    }
  });

  it('routes each source in error to its own column', async () => {
    const news = await renderWith([]);
    expect(within(news).getAllByRole('img', { name: /Sources en erreur/ })).toHaveLength(1);
    const cyber = within(news).getByRole('heading', { name: /^Cyber/ }).closest('section')!;
    expect(within(cyber).getByRole('img', { name: 'Sources en erreur : Zataz' })).toBeTruthy();
  });
});
