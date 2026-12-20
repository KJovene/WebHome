import { describe, expect, it } from 'vitest';
import { computeSessions, isShown } from '../../shared/agents.js';
import type { AgentEvent } from '../../shared/types.js';
import { incomingEventSchema } from '../../server/agents/schema.js';
import { isLocalUrl, seedEvents } from '../../scripts/seed.js';

describe('seed script', () => {
  it('only targets a local server', () => {
    for (const ok of ['http://localhost:3001', 'http://127.0.0.1:3001', 'http://[::1]:3001', 'http://hub.localhost:3001']) {
      expect(isLocalUrl(ok), ok).toBe(true);
    }
    for (const bad of ['https://hub.kevinjovene.fr', 'http://localhost.evil.com', 'http://10.0.0.2:3001', 'file:///etc/passwd', 'nope']) {
      expect(isLocalUrl(bad), bad).toBe(false);
    }
  });

  it('posts valid events that leave WebHome working and CyberLab waiting', () => {
    const now = Date.UTC(2026, 11, 17, 13, 32);
    const payloads = seedEvents(now);
    const events: AgentEvent[] = payloads.flatMap((p, i) => {
      const parsed = incomingEventSchema.parse(p);
      return parsed.map((e) => ({ ...e, id: i + 1 }));
    });
    expect(events.every((e) => e.ts <= now)).toBe(true);
    const sessions = computeSessions(events, now);
    const byProject = Object.fromEntries(sessions.map((s) => [s.project, s]));
    expect(byProject.WebHome).toMatchObject({ status: 'working', branch: 'design/webhome' });
    expect(byProject.CyberLab).toMatchObject({ status: 'waiting' });
    expect(byProject.CyberLab!.waitingMessage).toBeTruthy();
    expect(sessions.every((s) => isShown(s, now))).toBe(true);
  });
});
