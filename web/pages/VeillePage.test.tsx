import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { NewsTopic } from '../../shared/types';
import { HOUR, NOW, baseState, newsItems } from '../testing/state';
import { VeillePage } from './VeillePage';

const column = (name: string) => screen.getByRole('region', { name });
const rows = (name: string) => within(column(name)).getAllByRole('listitem');

describe('VeillePage', () => {
  it('shows the two columns with up to 30 topics each', () => {
    const state = baseState({ news: {
      devweb: newsItems('devweb', 30), cyber: newsItems('cyber', 12),
    } });
    render(<VeillePage state={state} now={NOW} />);
    expect(rows('Dev web')).toHaveLength(30);
    expect(rows('Cyber')).toHaveLength(12);
  });

  it('never shows more than 30 topics in a column', () => {
    const state = baseState({ news: { devweb: newsItems('devweb', 40), cyber: [] } });
    render(<VeillePage state={state} now={NOW} />);
    expect(rows('Dev web')).toHaveLength(30);
  });

  it('keeps the empty message and the failing sources of each column', () => {
    const state = baseState({ feedErrors: [{ source: 'Korben', category: 'cyber' }] });
    render(<VeillePage state={state} now={NOW} />);
    expect(screen.getAllByText('Aucun article pour le moment.')).toHaveLength(2);
    expect(screen.getByRole('img', { name: 'Sources en erreur : Korben' })).toBeTruthy();
  });

  it('hides « À la une » entirely when the une is empty', () => {
    render(<VeillePage state={baseState({ news: { devweb: newsItems('devweb', 3), cyber: [] } })} now={NOW} />);
    expect(screen.queryByRole('region', { name: 'À la une' })).toBeNull();
    expect(screen.queryByText('À la une')).toBeNull();
  });

  it('shows the une in order, the first card as the lead, and does not repeat it in the columns', () => {
    const devweb = newsItems('devweb', 5);
    const cyber = newsItems('cyber', 5);
    const state = baseState({ news: { devweb, cyber }, une: ['cyber-2', 'devweb-0'] });
    render(<VeillePage state={state} now={NOW} />);
    const une = column('À la une');
    const cards = within(une).getAllByRole('article');
    expect(cards.map((c) => within(c).getByRole('link').textContent)).toEqual(['cyber 3', 'devweb 1']);
    expect(cards[0]!.hasAttribute('data-lead')).toBe(true);
    expect(cards[1]!.hasAttribute('data-lead')).toBe(false);
    expect(within(column('Cyber')).queryByText('cyber 3')).toBeNull();
    expect(within(column('Dev web')).queryByText('devweb 1')).toBeNull();
    expect(rows('Cyber')).toHaveLength(4);
    expect(rows('Dev web')).toHaveLength(4);
  });

  it('ignores a une id missing from the lists', () => {
    const state = baseState({ news: { devweb: newsItems('devweb', 2), cyber: [] }, une: ['ghost'] });
    render(<VeillePage state={state} now={NOW} />);
    expect(screen.queryByRole('region', { name: 'À la une' })).toBeNull();
  });

  it('separates the days, in order, each above its own topics', () => {
    const at = (id: string, ageMs: number): NewsTopic => ({ ...newsItems('cyber', 1)[0]!, id, title: id, publishedAt: NOW - ageMs });
    const cyber = [at('a', HOUR), at('b', 2 * HOUR), at('c', 24 * HOUR), at('d', 72 * HOUR), at('e', 96 * HOUR)];
    render(<VeillePage state={baseState({ news: { devweb: [], cyber } })} now={NOW} />);
    const days = within(column('Cyber')).getAllByRole('heading', { level: 3 });
    expect(days.map((h) => h.textContent)).toEqual(["Aujourd'hui", 'Hier', 'Plus ancien']);
    const titlesUnder = (h: HTMLElement) =>
      within(h.closest('section')!).getAllByRole('link').map((a) => a.textContent);
    expect(titlesUnder(days[0]!)).toEqual(['a', 'b']);
    expect(titlesUnder(days[1]!)).toEqual(['c']);
    expect(titlesUnder(days[2]!)).toEqual(['d', 'e']);
  });

  it('shows thumbnails and summaries in the columns', () => {
    const [t] = newsItems('devweb', 1);
    const state = baseState({ news: { devweb: [{ ...t!, image: '/api/media/devweb-0', summary: 'Chapeau' }], cyber: [] } });
    render(<VeillePage state={state} now={NOW} />);
    const li = rows('Dev web')[0]!;
    expect(li.querySelector('img')!.getAttribute('src')).toBe('/api/media/devweb-0');
    expect(within(li).getByText('Chapeau')).toBeTruthy();
  });
});
