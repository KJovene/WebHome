import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import type { NewsTopic } from '../../shared/types';
import { NOW } from '../testing/state';
import { NewsThumb } from './NewsThumb';

const topic = (extra: Partial<NewsTopic> = {}): NewsTopic => ({
  id: 't1', category: 'cyber', source: 'BleepingComputer', title: 'Titre', link: 'https://example.com/1',
  otherSources: [], summary: null, image: '/api/media/t1', publishedAt: NOW, tags: [], score: 0, important: false,
  ...extra,
});

describe('NewsThumb', () => {
  it('shows the relayed image, lazy, decorative, with its box reserved', () => {
    const { container } = render(<NewsThumb topic={topic()} size="row" />);
    const img = container.querySelector('img')!;
    expect(img.getAttribute('src')).toBe('/api/media/t1');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
    expect(img.getAttribute('alt')).toBe('');
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img.getAttribute('width')).toBe('72');
    expect(img.getAttribute('height')).toBe('54');
    expect(container.firstElementChild!.classList.contains('thumb-row')).toBe(true);
  });

  it('always has the initials as the background layer, with the image on top, hidden until it has loaded', () => {
    const { container } = render(<NewsThumb topic={topic()} size="row" />);
    const box = container.firstElementChild!;
    expect(box.classList.contains('thumb-fallback')).toBe(true);
    expect(box.textContent).toBe('BC');
    expect(box.hasAttribute('data-loaded')).toBe(false);
    fireEvent.load(box.querySelector('img')!);
    expect(box.hasAttribute('data-loaded')).toBe(true);
    expect(box.querySelector('img')).not.toBeNull();
  });

  it('only trusts the same-origin relay for an image', () => {
    for (const image of ['https://evil/x.png', '//evil/x.png', 'data:image/png;base64,AAAA', '/api/other/x']) {
      const { container } = render(<NewsThumb topic={topic({ image })} size="row" />);
      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('.thumb-fallback')!.textContent).toBe('BC');
    }
  });

  it('draws the source initials on the category colour when there is no image', () => {
    const { container } = render(<NewsThumb topic={topic({ image: null })} size="card" />);
    expect(container.querySelector('img')).toBeNull();
    const fallback = container.querySelector('.thumb-fallback')!;
    expect(fallback.textContent).toBe('BC');
    expect(fallback.getAttribute('data-category')).toBe('cyber');
    expect(fallback.classList.contains('thumb-card')).toBe(true);
  });

  it('falls back to the initials when the image fails to load', () => {
    const { container } = render(<NewsThumb topic={topic({ source: 'Smashing Magazine', category: 'devweb' })} size="row" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.thumb-fallback')!.textContent).toBe('SM');
  });

  it('tries again when the topic gets another image', () => {
    const { container, rerender } = render(<NewsThumb topic={topic()} size="row" />);
    fireEvent.error(container.querySelector('img')!);
    rerender(<NewsThumb topic={topic({ image: '/api/media/t2' })} size="row" />);
    expect(container.querySelector('img')!.getAttribute('src')).toBe('/api/media/t2');
  });

  it.each([
    ['Korben', 'K'],
    ['CERT-FR', 'CF'],
    ['web.dev', 'WD'],
    ['The Hacker News', 'TH'],
  ])('initials of %s → %s', (source, expected) => {
    const { container } = render(<NewsThumb topic={topic({ source, image: null })} size="row" />);
    expect(container.querySelector('.thumb-fallback')!.textContent).toBe(expected);
  });
});
