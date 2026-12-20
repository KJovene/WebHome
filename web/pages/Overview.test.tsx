import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { NewsTopic } from '../../shared/types';
import { HOUR, NOW, baseState, newsItems, session } from '../testing/state';
import { Overview } from './Overview';

const news = { devweb: newsItems('devweb', 30), cyber: newsItems('cyber', 30) };
const rows = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('listitem');

describe('Overview', () => {
  it('without agents: agents areas hidden, 13 topics per column (the featured first row counts as two)', () => {
    const { container } = render(<Overview state={baseState({ news })} shown={[]} now={NOW} />);
    const root = container.querySelector<HTMLElement>('.dash')!;
    expect(root.dataset.agents).toBe('off');
    expect(root.querySelector('.area-agents')!.getAttribute('aria-hidden')).toBe('true');
    for (const name of ['Dev web', 'Cyber']) expect(rows(name)).toHaveLength(13);
  });

  it('with agents: cards and feed shown, 7 topics per column', () => {
    const s = session();
    const { container } = render(<Overview state={baseState({ news, agents: [s] })} shown={[s]} now={NOW} />);
    const root = container.querySelector<HTMLElement>('.dash')!;
    expect(root.dataset.agents).toBe('on');
    expect(screen.getByRole('article', { name: 'WebHome : en cours' })).toBeTruthy();
    for (const name of ['Dev web', 'Cyber']) expect(rows(name)).toHaveLength(7);
  });

  it('features the best-scored topic of the last 24 h first, with its thumbnail, then the others by date', () => {
    const cyber: NewsTopic[] = newsItems('cyber', 30).map((t, i) => ({ ...t, score: i === 3 ? 9 : i === 28 ? 50 : 1 }));
    render(<Overview state={baseState({ news: { devweb: [], cyber } })} shown={[]} now={NOW} />);
    const [first, second, third] = rows('Cyber');
    expect(first!.textContent).toContain('cyber 4');     // score 9, 4 h old; the 50 is 29 h old
    expect(first!.classList.contains('topic-featured')).toBe(true);
    expect(first!.querySelector('.thumb')).not.toBeNull();
    expect(second!.textContent).toContain('cyber 1');
    expect(second!.classList.contains('topic-compact')).toBe(true);
    expect(third!.textContent).toContain('cyber 2');
  });

  it('features the newest topic when none is under 24 h old', () => {
    const devweb = newsItems('devweb', 5, 30 * HOUR).map((t, i) => ({ ...t, score: i === 2 ? 9 : 0 }));
    render(<Overview state={baseState({ news: { devweb, cyber: [] } })} shown={[]} now={NOW} />);
    expect(rows('Dev web')[0]!.textContent).toContain('devweb 1');
  });

  it('shows une topics in the columns too (no une on the overview)', () => {
    render(<Overview state={baseState({ news, une: ['cyber-0'] })} shown={[]} now={NOW} />);
    expect(rows('Cyber')[0]!.textContent).toContain('cyber 1');
    expect(screen.queryByText('À la une')).toBeNull();
  });

  it('keeps every area of the dashboard, links included', () => {
    const state = baseState({ links: [{ title: 'Outils', links: [{ label: 'GitHub', url: 'https://github.com/KJovene' }] }] });
    const { container } = render(<Overview state={state} shown={[]} now={NOW} />);
    for (const area of ['agents', 'activity', 'news', 'links']) {
      expect(container.querySelector(`.area-${area}`), area).not.toBeNull();
    }
    expect(screen.getByRole('link', { name: 'GitHub' })).toBeTruthy();
  });
});
