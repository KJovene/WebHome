import type { AgentEvent, AgentSession } from './types.js';

export const WAITING_TYPES = ['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input'];

const WORKING_SILENCE_MS = 10 * 60_000;
/** A session killed during a permission prompt sends nothing more: stop showing it as blocked after 1 h. */
const WAITING_SILENCE_MS = 60 * 60_000;
const SESSION_TTL_MS = 2 * 60 * 60_000;
const IDLE_SHOWN_MS = 60_000;

const byTime = (a: AgentEvent, b: AgentEvent) => a.ts - b.ts || a.id - b.id;

function deriveSession(events: AgentEvent[], now: number): AgentSession | null {
  const sorted = [...events].sort(byTime);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  let status: AgentSession['status'] = 'idle';
  let idleSince: number | undefined = first.ts;
  let waitingMessage: string | undefined;
  let project = first.project;
  let branch: string | undefined;
  let task: string | undefined;
  let lastTool: string | undefined;
  let lastTarget: string | undefined;
  let statusTs: number | undefined; // ts of the last event that carried status meaning
  const toolUses = new Set<string>();
  let anonymousToolUses = 0;

  for (const e of sorted) {
    project = e.project || project;
    if (e.branch) branch = e.branch;
    if (e.prompt) task = e.prompt.split('\n')[0]!.trim() || task;
    if (e.tool) { lastTool = e.tool; lastTarget = e.target; }
    if (e.event === 'PreToolUse') {
      if (e.toolUseId) toolUses.add(e.toolUseId); else anonymousToolUses++;
    }

    switch (e.event) {
      case 'UserPromptSubmit':
      case 'PreToolUse':
      case 'PostToolUse':
        status = 'working'; idleSince = undefined; waitingMessage = undefined; statusTs = e.ts;
        break;
      case 'Notification':
        if (e.notificationType && WAITING_TYPES.includes(e.notificationType)) {
          status = 'waiting'; idleSince = undefined; waitingMessage = e.message; statusTs = e.ts;
        } else if (e.notificationType === 'idle_prompt' && status !== 'waiting') {
          // While blocked on a question, the « waiting for your input » reminder must not hide it.
          status = 'idle'; idleSince = e.ts; waitingMessage = undefined; statusTs = e.ts;
        }
        break;
      case 'Stop':
        status = 'idle'; idleSince = e.ts; waitingMessage = undefined; statusTs = e.ts;
        break;
      case 'SessionEnd':
        status = 'ended';
        break;
      default: // SessionStart, SubagentStop: no status change
    }
  }

  // Stray SubagentStop / SessionStart / ignored notifications must not reset the silence clocks.
  const quietSince = statusTs ?? last.ts;
  if (status === 'ended' || now - quietSince > SESSION_TTL_MS) return null;
  if (status === 'working' && now - quietSince > WORKING_SILENCE_MS) {
    status = 'idle'; idleSince = quietSince;
  }
  if (status === 'waiting' && now - quietSince > WAITING_SILENCE_MS) {
    status = 'idle'; idleSince = quietSince;
  }

  return {
    sessionId: first.sessionId, project, status,
    ...(branch && { branch }),
    ...(task && { task }),
    ...(lastTool && { lastTool }),
    ...(lastTarget && { lastTarget }),
    ...(status === 'waiting' && waitingMessage && { waitingMessage }),
    startedAt: first.ts, lastEventAt: last.ts,
    ...(status === 'idle' && idleSince !== undefined && { idleSince }),
    toolCount: toolUses.size + anonymousToolUses,
  };
}

/** Derives live sessions from raw events; depends only on event ts/id, never on arrival order. */
export function computeSessions(events: AgentEvent[], now: number): AgentSession[] {
  const groups = new Map<string, AgentEvent[]>();
  for (const e of events) {
    const g = groups.get(e.sessionId);
    if (g) g.push(e); else groups.set(e.sessionId, [e]);
  }
  const sessions: AgentSession[] = [];
  for (const g of groups.values()) {
    const s = deriveSession(g, now);
    if (s) sessions.push(s);
  }
  return sessions.sort((a, b) => b.lastEventAt - a.lastEventAt);
}

export function isShown(s: AgentSession, now: number): boolean {
  if (s.status === 'working' || s.status === 'waiting') return true;
  return s.status === 'idle' && s.idleSince !== undefined && now - s.idleSince < IDLE_SHOWN_MS;
}
