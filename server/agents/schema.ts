import { z } from 'zod';
import type { AgentEvent } from '../../shared/types.js';

export const MAX_BATCH = 20;

/** Safety-net cap: the hook already trims, the server truncates instead of rejecting. */
const capped = (max: number) => z.string().transform((s) => s.slice(0, max));

const eventNames = [
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse',
  'Notification', 'Stop', 'SubagentStop', 'SessionEnd',
] as const;

const incomingOne = z
  .object({
    session_id: z.string().min(1).max(200),
    event: z.enum(eventNames),
    ts: z.number().int().positive(),
    project: capped(100),
    cwd: capped(300),
    branch: capped(100).optional(),
    prompt: capped(200).optional(),
    tool: capped(100).optional(),
    target: capped(120).optional(),
    tool_use_id: z.string().min(1).max(200).optional(),
    message: capped(200).optional(),
    notification_type: capped(100).optional(),
  })
  .transform(
    (e): Omit<AgentEvent, 'id'> => ({
      sessionId: e.session_id,
      event: e.event,
      ts: e.ts,
      project: e.project,
      cwd: e.cwd,
      ...(e.branch !== undefined && { branch: e.branch }),
      ...(e.prompt !== undefined && { prompt: e.prompt }),
      ...(e.tool !== undefined && { tool: e.tool }),
      ...(e.target !== undefined && { target: e.target }),
      ...(e.tool_use_id !== undefined && { toolUseId: e.tool_use_id }),
      ...(e.message !== undefined && { message: e.message }),
      ...(e.notification_type !== undefined && { notificationType: e.notification_type }),
    }),
  );

/** One hook payload, or an array of 1..20 of them; always parsed to an array. */
export const incomingEventSchema = z.union([
  incomingOne.transform((e) => [e]),
  z.array(incomingOne).min(1).max(MAX_BATCH),
]);
