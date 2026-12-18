import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { NOW, baseState, newsItems, session } from '../testing/state';
import { Overview } from './Overview';

const news = { badminton: newsItems('badminton', 30), devweb: newsItems('devweb', 30), cyber: newsItems('cyber', 30) };
const rows = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('listitem');

describe('Overview', () => {
  it('without agents: agents areas hidden, 14 titles per column out of the 30 served', () => {
    const { container } = render(<Overview state={baseState({ news })} shown={[]} now={NOW} />);
    const root = container.querySelector<HTMLElement>('.dash')!;
    expect(root.dataset.agents).toBe('off');
    expect(root.querySelector('.area-agents')!.getAttribute('aria-hidden')).toBe('true');
    for (const name of ['Badminton', 'Dev web', 'Cyber']) expect(rows(name)).toHaveLength(14);
  });

  it('with agents: cards and feed shown, 8 titles per column', () => {
    const s = session();
    const { container } = render(<Overview state={baseState({ news, agents: [s] })} shown={[s]} now={NOW} />);
    const root = container.querySelector<HTMLElement>('.dash')!;
    expect(root.dataset.agents).toBe('on');
    expect(screen.getByRole('article', { name: 'WebHome : en cours' })).toBeTruthy();
    for (const name of ['Badminton', 'Dev web', 'Cyber']) expect(rows(name)).toHaveLength(8);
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
