import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { NewsTags } from './NewsTags';

describe('NewsTags', () => {
  it('renders each tag as a capsule of its tone, in order', () => {
    const { container } = render(<NewsTags tags={[
      { label: 'Exploitée', tone: 'red' }, { label: 'CVE-2026-1234', tone: 'orange' }, { label: '3 sources', tone: 'grey' },
    ]} />);
    const tags = [...container.querySelectorAll('.tag')];
    expect(tags.map((t) => t.textContent)).toEqual(['Exploitée', 'CVE-2026-1234', '3 sources']);
    expect(tags[0]!.classList.contains('tag-red')).toBe(true);
    expect(tags[1]!.classList.contains('tag-orange')).toBe(true);
    expect(tags[2]!.classList.contains('tag-grey')).toBe(true);
  });

  it('keeps only the first `max` tags', () => {
    const { container } = render(<NewsTags max={1} tags={[{ label: 'Sortie', tone: 'blue' }, { label: 'Populaire', tone: 'green' }]} />);
    expect([...container.querySelectorAll('.tag')].map((t) => t.textContent)).toEqual(['Sortie']);
  });

  it('renders nothing without tags', () => {
    const { container } = render(<NewsTags tags={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('is not a list (rows count their list items)', () => {
    const { container } = render(<NewsTags tags={[{ label: 'Sortie', tone: 'blue' }]} />);
    expect(container.querySelector('li, ul, ol')).toBeNull();
  });
});
