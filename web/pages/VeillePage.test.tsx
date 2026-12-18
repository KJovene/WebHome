import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { NOW, baseState, newsItems } from '../testing/state';
import { VeillePage } from './VeillePage';

describe('VeillePage', () => {
  it('shows the three columns with up to 30 titles each', () => {
    const state = baseState({ news: {
      badminton: newsItems('badminton', 30), devweb: newsItems('devweb', 30), cyber: newsItems('cyber', 12),
    } });
    render(<VeillePage state={state} now={NOW} />);
    const rows = (name: string) => within(screen.getByRole('region', { name })).getAllByRole('listitem');
    expect(rows('Badminton')).toHaveLength(30);
    expect(rows('Dev web')).toHaveLength(30);
    expect(rows('Cyber')).toHaveLength(12);
  });

  it('never shows more than 30 titles in a column', () => {
    const state = baseState({ news: { badminton: newsItems('badminton', 40), devweb: [], cyber: [] } });
    render(<VeillePage state={state} now={NOW} />);
    expect(within(screen.getByRole('region', { name: 'Badminton' })).getAllByRole('listitem')).toHaveLength(30);
  });

  it('keeps the empty message and the failing sources of each column', () => {
    const state = baseState({ feedErrors: [{ source: 'Korben', category: 'cyber' }] });
    render(<VeillePage state={state} now={NOW} />);
    expect(screen.getAllByText('Aucun article pour le moment.')).toHaveLength(3);
    expect(screen.getByRole('img', { name: 'Sources en erreur : Korben' })).toBeTruthy();
  });
});
