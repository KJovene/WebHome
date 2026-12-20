import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { NewsTopic } from '../../shared/types';
import { HOUR, NOW } from '../testing/state';
import { UneCard } from './UneCard';

const topic = (extra: Partial<NewsTopic> = {}): NewsTopic => ({
  id: 't1', category: 'cyber', source: 'CERT-FR', title: 'Vulnérabilité dans Ivanti',
  link: 'https://cert.ssi.gouv.fr/alerte/1', otherSources: ['BleepingComputer'], summary: 'Chapeau.',
  image: null, publishedAt: NOW - 2 * HOUR, tags: [{ label: 'Alerte CERT-FR', tone: 'red' }], score: 12, important: true,
  ...extra,
});

describe('UneCard', () => {
  it('shows the image box, tags, title link, summary and sources', () => {
    const { container } = render(<UneCard topic={topic()} now={NOW} lead={false} />);
    const card = container.querySelector('article')!;
    expect(card.getAttribute('data-category')).toBe('cyber');
    expect(card.querySelector('.thumb-card')).not.toBeNull();
    expect(card.querySelector('.tag-red')!.textContent).toBe('Alerte CERT-FR');
    const a = screen.getByRole('link', { name: 'Vulnérabilité dans Ivanti' });
    expect(a.getAttribute('href')).toBe('https://cert.ssi.gouv.fr/alerte/1');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    expect(card.querySelector('.une-summary')!.textContent).toBe('Chapeau.');
    expect(card.querySelector('.topic-meta')!.textContent).toContain('CERT-FR');
    expect(card.querySelector('.topic-others')).toBeNull();
    expect(card.querySelector('.topic-also')!.textContent).toBe('aussi : BleepingComputer');
  });

  it('lists at most 3 other sources, then the count; no line without any', () => {
    const many = render(<UneCard topic={topic({ otherSources: ['A', 'B', 'C', 'D', 'E'] })} now={NOW} lead={false} />);
    expect(many.container.querySelector('.topic-also')!.textContent).toBe('aussi : A, B, C +2');
    const none = render(<UneCard topic={topic({ otherSources: [] })} now={NOW} lead={false} />);
    expect(none.container.querySelector('.topic-also')).toBeNull();
  });

  it('marks the lead card', () => {
    const { container } = render(<UneCard topic={topic()} now={NOW} lead />);
    expect(container.querySelector('article')!.hasAttribute('data-lead')).toBe(true);
  });

  it('renders a hostile title as text and drops an unsafe link', () => {
    const title = '<img src=x onerror=alert(1)>';
    const { container } = render(<UneCard topic={topic({ title, link: 'javascript:alert(1)' })} now={NOW} lead={false} />);
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(title)).toBeTruthy();
  });
});
