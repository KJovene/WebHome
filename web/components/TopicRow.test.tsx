import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { NewsTopic } from '../../shared/types';
import { HOUR, NOW } from '../testing/state';
import { TopicRow } from './TopicRow';

const topic = (extra: Partial<NewsTopic> = {}): NewsTopic => ({
  id: 't1', category: 'cyber', source: 'BleepingComputer', title: 'Faille critique dans Exchange',
  link: 'https://example.com/1', otherSources: [], summary: 'Un chapeau en texte brut.',
  image: '/api/media/t1', publishedAt: NOW - 2 * HOUR, tags: [], score: 0, important: false, ...extra,
});

const row = (t: NewsTopic, variant: 'compact' | 'full' | 'featured' = 'full') =>
  render(<ul><TopicRow topic={t} now={NOW} variant={variant} /></ul>).container.querySelector('li')!;

describe('TopicRow', () => {
  it('full: thumbnail, title link, summary, meta and tags', () => {
    const li = row(topic({ otherSources: ['The Hacker News', 'Zataz'], tags: [{ label: 'Critique', tone: 'red' }] }));
    expect(li.querySelector('img')!.getAttribute('src')).toBe('/api/media/t1');
    const a = screen.getByRole('link', { name: 'Faille critique dans Exchange' });
    expect(a.getAttribute('href')).toBe('https://example.com/1');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(li.querySelector('.topic-summary')!.textContent).toBe('Un chapeau en texte brut.');
    expect(li.querySelector('.topic-meta')!.textContent).toContain('BleepingComputer');
    expect(li.querySelector('.topic-others')!.textContent).toBe('(+2)');
    const others = li.querySelector('.topic-others')!;
    expect(others.getAttribute('title')).toBe('The Hacker News, Zataz');
    // The names are also text, for screen readers.
    expect(li.querySelector(`#${CSS.escape(others.getAttribute('aria-describedby')!)}`)!.textContent).toBe('aussi : The Hacker News, Zataz');
    expect(li.querySelector('time')!.textContent).toBe('il y a 2 h');
    expect(li.querySelector('.tag-red')!.textContent).toBe('Critique');
  });

  it('featured: thumbnail and tags, no summary', () => {
    const li = row(topic({ tags: [{ label: 'Critique', tone: 'red' }] }), 'featured');
    expect(li.querySelector('img')).not.toBeNull();
    expect(li.querySelector('.topic-summary')).toBeNull();
    expect(li.querySelector('.tag')).not.toBeNull();
  });

  it('compact: no thumbnail, no summary, at most one tag', () => {
    const li = row(topic({ tags: [{ label: 'Critique', tone: 'red' }, { label: 'CVE-2026-1', tone: 'orange' }] }), 'compact');
    expect(li.querySelector('img, .thumb')).toBeNull();
    expect(li.querySelector('.topic-summary')).toBeNull();
    expect([...li.querySelectorAll('.tag')].map((t) => t.textContent)).toEqual(['Critique']);
  });

  it('compact: marks as « nouveau » only topics under 6 h old', () => {
    expect(row(topic({ publishedAt: NOW - 6 * HOUR + 1 }), 'compact').querySelector('[aria-label="nouveau"]')).not.toBeNull();
    expect(row(topic({ publishedAt: NOW - 6 * HOUR }), 'compact').querySelector('[aria-label="nouveau"]')).toBeNull();
  });

  it('has no summary block when the topic has none', () => {
    expect(row(topic({ summary: null })).querySelector('.topic-summary')).toBeNull();
  });

  it.each([
    [[{ label: 'Exploitée', tone: 'red' }, { label: 'CVE-2026-1', tone: 'orange' }], 'red'],
    [[{ label: 'Rançongiciel', tone: 'orange' }, { label: '2 sources', tone: 'grey' }], 'orange'],
    [[{ label: 'Populaire', tone: 'green' }], 'category'],
  ] as const)('an important topic gets a liseré: %j → %s', (tags, mark) => {
    expect(row(topic({ important: true, tags: [...tags] })).getAttribute('data-mark')).toBe(mark);
  });

  it('a topic that is not important has no liseré', () => {
    expect(row(topic({ tags: [{ label: 'Critique', tone: 'red' }] })).hasAttribute('data-mark')).toBe(false);
  });

  it('renders hostile feed text as plain text', () => {
    const title = '<img src=x onerror=alert(1)> 1 < 2';
    const summary = '<script>alert(1)</script>';
    const li = row(topic({ title, summary, image: null }));
    expect(li.querySelector('img, script')).toBeNull();
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.getByText(summary)).toBeTruthy();
  });

  it('renders a non-http(s) or invalid link as plain text', () => {
    row(topic({ link: 'javascript:alert(1)', title: 'Piège' }));
    row(topic({ id: 't2', link: 'not a url', title: 'Cassé' }));
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText('Piège')).toBeTruthy();
    expect(screen.getByText('Cassé')).toBeTruthy();
  });
});
