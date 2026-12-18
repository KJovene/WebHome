import { describe, expect, it } from 'vitest';
import { HOUR, MIN, NOW, baseState, newsItems, session } from '../testing/state';
import { navBadges } from './navBadges';

describe('navBadges', () => {
  describe('agents', () => {
    it('has no badge without sessions', () => {
      expect(navBadges(baseState(), NOW).agents).toEqual({ count: 0, tone: 'none' });
    });

    it('counts working sessions and pulses green', () => {
      const state = baseState({ agents: [session(), session({ sessionId: 's2' })] });
      expect(navBadges(state, NOW).agents).toEqual({ count: 2, tone: 'working' });
    });

    it('turns orange as soon as one session waits', () => {
      const state = baseState({ agents: [session(), session({ sessionId: 's2', status: 'waiting' })] });
      expect(navBadges(state, NOW).agents).toEqual({ count: 2, tone: 'waiting' });
    });

    it('does not count a finished turn, lingering or not', () => {
      const state = baseState({ agents: [
        session({ status: 'idle', idleSince: NOW - 10_000 }),
        session({ sessionId: 's2', status: 'idle', idleSince: NOW - 5 * MIN }),
      ] });
      expect(navBadges(state, NOW).agents).toEqual({ count: 0, tone: 'none' });
    });

    it('counts only the running ones next to a lingering finished turn', () => {
      const state = baseState({ agents: [session(), session({ sessionId: 's2', status: 'idle', idleSince: NOW - 10_000 })] });
      expect(navBadges(state, NOW).agents).toEqual({ count: 1, tone: 'working' });
    });
  });

  describe('vps', () => {
    it('is unknown when Uptime Kuma is unreachable (null)', () => {
      expect(navBadges(baseState({ monitors: null }), NOW).vps).toBe('unknown');
    });

    it('is unknown when no monitor was read ([])', () => {
      expect(navBadges(baseState({ monitors: [] }), NOW).vps).toBe('unknown');
    });

    it('is down when any site is down', () => {
      const state = baseState({ monitors: [{ name: 'Portfolio', up: true }, { name: 'CyberLab', up: false }] });
      expect(navBadges(state, NOW).vps).toBe('down');
    });

    it('is ok when every site is up', () => {
      const state = baseState({ monitors: [{ name: 'Portfolio', up: true }, { name: 'CyberLab', up: true }] });
      expect(navBadges(state, NOW).vps).toBe('ok');
    });
  });

  describe('veille', () => {
    it('counts the items under 6 h across the three columns', () => {
      const state = baseState({ news: {
        badminton: newsItems('badminton', 10, 30 * MIN), // 30 min, 1 h 30, … 5 h 30 → 6 under 6 h
        devweb: newsItems('devweb', 3, 5 * HOUR),        // 5 h → 1
        cyber: newsItems('cyber', 2, 6 * HOUR),          // exactly 6 h is no longer new → 0
      } });
      expect(navBadges(state, NOW).veille).toBe(7);
    });

    it('ignores items without a date', () => {
      const [first] = newsItems('cyber', 1, MIN);
      const state = baseState({ news: { badminton: [], devweb: [], cyber: [{ ...first!, publishedAt: null }] } });
      expect(navBadges(state, NOW).veille).toBe(0);
    });
  });
});
