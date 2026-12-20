import { describe, expect, it } from 'vitest';
import { dayBucket } from './days';

// Paris is UTC+1 in December, UTC+2 in summer.
const utc = (iso: string) => new Date(iso).getTime();

describe('dayBucket (Europe/Paris calendar days)', () => {
  const now = utc('2026-12-20T10:00:00Z'); // 11:00 in Paris, Sunday 20

  it('is « today » from Paris midnight on, even when UTC is still on the previous day', () => {
    expect(dayBucket(utc('2026-12-19T23:00:00Z'), now)).toBe('today');     // 00:00 Paris, the 20th
    expect(dayBucket(utc('2026-12-19T23:30:00Z'), now)).toBe('today');     // 00:30 Paris, UTC says the 19th
    expect(dayBucket(now, now)).toBe('today');
  });

  it('is « yesterday » for the whole previous Paris day', () => {
    expect(dayBucket(utc('2026-12-19T22:59:59Z'), now)).toBe('yesterday'); // 23:59:59 Paris, the 19th
    expect(dayBucket(utc('2026-12-18T23:00:00Z'), now)).toBe('yesterday'); // 00:00 Paris, the 19th
  });

  it('is « older » before that', () => {
    expect(dayBucket(utc('2026-12-18T22:59:59Z'), now)).toBe('older');     // 23:59:59 Paris, the 18th
    expect(dayBucket(utc('2026-12-01T12:00:00Z'), now)).toBe('older');
  });

  it('moves to the next day at Paris midnight, not UTC midnight', () => {
    const justAfterParisMidnight = utc('2026-12-20T23:30:00Z');           // 00:30 Paris, the 21st
    expect(dayBucket(utc('2026-12-20T12:00:00Z'), justAfterParisMidnight)).toBe('yesterday');
    expect(dayBucket(utc('2026-12-20T23:05:00Z'), justAfterParisMidnight)).toBe('today');
  });

  it('follows summer time (UTC+2)', () => {
    const summer = utc('2026-07-01T08:00:00Z');
    expect(dayBucket(utc('2026-06-30T22:00:00Z'), summer)).toBe('today');     // 00:00 Paris, 1 July
    expect(dayBucket(utc('2026-06-30T21:59:59Z'), summer)).toBe('yesterday');
  });

  it('treats a time in the future as today', () => {
    expect(dayBucket(now + 3_600_000, now)).toBe('today');
  });

  it('keeps Paris days across the spring change (2026-03-29: 23 h day, 02:00 → 03:00)', () => {
    const now = utc('2026-03-29T10:00:00Z');                                  // 12:00 Paris (UTC+2)
    expect(dayBucket(utc('2026-03-28T23:00:00Z'), now)).toBe('today');        // 00:00 Paris, the 29th (still UTC+1)
    expect(dayBucket(utc('2026-03-28T22:59:59Z'), now)).toBe('yesterday');    // 23:59:59 Paris, the 28th
    expect(dayBucket(utc('2026-03-27T23:00:00Z'), now)).toBe('yesterday');    // 00:00 Paris, the 28th
    expect(dayBucket(utc('2026-03-27T22:59:59Z'), now)).toBe('older');
    // The next day starts at 22:00Z (UTC+2), not 23:00Z.
    const next = utc('2026-03-30T08:00:00Z');
    expect(dayBucket(utc('2026-03-29T21:59:59Z'), next)).toBe('yesterday');
    expect(dayBucket(utc('2026-03-29T22:00:00Z'), next)).toBe('today');
  });

  it('keeps Paris days across the autumn change (2026-10-25: 25 h day, 03:00 → 02:00)', () => {
    const now = utc('2026-10-25T12:00:00Z');                                  // 13:00 Paris (UTC+1)
    expect(dayBucket(utc('2026-10-24T22:00:00Z'), now)).toBe('today');        // 00:00 Paris, the 25th (still UTC+2)
    expect(dayBucket(utc('2026-10-24T21:59:59Z'), now)).toBe('yesterday');    // 23:59:59 Paris, the 24th
    expect(dayBucket(utc('2026-10-23T22:00:00Z'), now)).toBe('yesterday');    // 00:00 Paris, the 24th
    expect(dayBucket(utc('2026-10-23T21:59:59Z'), now)).toBe('older');
    // The next day starts at 23:00Z (UTC+1), the 25th lasting 25 hours.
    const next = utc('2026-10-26T08:00:00Z');
    expect(dayBucket(utc('2026-10-25T22:59:59Z'), next)).toBe('yesterday');
    expect(dayBucket(utc('2026-10-25T23:00:00Z'), next)).toBe('today');
  });
});
