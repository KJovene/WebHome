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
    it('counts the important topics under 24 h across both columns', () => {
      const important = (t: ReturnType<typeof newsItems>[number]) => ({ ...t, important: true });
      const devweb = newsItems('devweb', 4, 22 * HOUR).map(important);   // 22 h, 23 h, 24 h, 25 h → 2
      const cyber = [
        ...newsItems('cyber', 2, 10 * MIN).map(important),                 // 2
        ...newsItems('cyber', 3, 30 * MIN).map((t) => ({ ...t, id: `x-${t.id}` })), // fresh, not important → 0
      ];
      expect(navBadges(baseState({ news: { devweb, cyber } }), NOW).veille).toBe(4);
    });

    it('is 0 without an important topic of the day', () => {
      expect(navBadges(baseState({ news: { devweb: newsItems('devweb', 5, MIN), cyber: [] } }), NOW).veille).toBe(0);
    });
  });
});
