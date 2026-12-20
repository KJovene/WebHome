import { isShown } from '../../shared/agents';
import type { AgentSession } from '../../shared/types';

const APP = 'WebHome';

/** Tab title: waiting agents first (they need an answer), then working ones, else just the app name. */
export function tabTitle(sessions: AgentSession[], now: number): string {
  const shown = sessions.filter((s) => isShown(s, now));
  const waiting = shown.filter((s) => s.status === 'waiting').length;
  if (waiting > 0) return `◐ ${waiting} ${waiting > 1 ? 'attendent' : 'attend'} · ${APP}`;
  const working = shown.filter((s) => s.status === 'working').length;
  if (working > 0) return `● ${working} ${working > 1 ? 'agents' : 'agent'} · ${APP}`;
  return APP;
}
