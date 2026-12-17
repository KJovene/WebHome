import { describe, expect, it } from 'vitest';
import { durationFr, formatClock, formatDay, relativeFr } from './time';

const NOW = Date.UTC(2026, 11, 17, 14, 32, 7);
const S = 1000, MIN = 60 * S, H = 60 * MIN, D = 24 * H;

describe('relativeFr', () => {
  it.each([
    [0, "à l'instant"],
    [59 * S, "à l'instant"],
    [5 * MIN, 'il y a 5 min'],
    [59 * MIN + 59 * S, 'il y a 59 min'],
    [2 * H, 'il y a 2 h'],
    [23 * H + 59 * MIN, 'il y a 23 h'],
    [3 * D, 'il y a 3 j'],
  ])('%i ms ago → %s', (ago, expected) => {
    expect(relativeFr(NOW - ago, NOW)).toBe(expected);
  });

  it('treats timestamps in the future (clock skew) as just now', () => {
    expect(relativeFr(NOW + 30 * S, NOW)).toBe("à l'instant");
  });
});

describe('formatDay / formatClock', () => {
  const d = new Date(2026, 11, 16, 9, 5, 7); // local time

  it('formats the short French date', () => {
    expect(formatDay(d)).toBe('mer. 16 déc.');
  });

  it('formats the clock with or without seconds', () => {
    expect(formatClock(d)).toBe('09:05:07');
    expect(formatClock(d, false)).toBe('09:05');
  });
});

describe('durationFr', () => {
  it.each([
    [0, '< 1 min'],
    [59 * S, '< 1 min'],
    [4 * MIN + 30 * S, '4 min'],
    [59 * MIN, '59 min'],
    [H, '1 h 00'],
    [H + 12 * MIN, '1 h 12'],
    [26 * H + 5 * MIN, '26 h 05'],
    [-5 * S, '< 1 min'],
  ])('%i ms → %s', (ms, expected) => {
    expect(durationFr(ms)).toBe(expected);
  });
});
