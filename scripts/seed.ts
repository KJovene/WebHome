/**
 * Dev only: posts a realistic burst of Claude Code hook events to a local WebHome so the
 * agents layout can be seen without running real agents.
 *
 *   npm run seed                       # http://localhost:3001, dev agent token
 *   WEBHOME_URL=http://localhost:3002 AGENT_TOKEN=… npm run seed
 *
 * Refuses any non-local URL: it must never post fake activity to the real hub.
 */
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../server/config.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLocalUrl(raw: string): boolean {
  let url: URL;
  try { url = new URL(raw); } catch { return false; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith('.localhost');
}

/** Hook payload, as webhome-hook.sh sends it. */
type Payload = Record<string, string | number>;

/**
 * Two sessions over the last few minutes, oldest event first:
 * WebHome is mid-turn (working), CyberLab waits for a Bash permission.
 * Ids are scoped to the run: the server dedupes tool_use_id per session, so a re-run must not
 * collide with the previous one.
 */
export function seedEvents(now: number, run = now.toString(36)): Payload[] {
  const sec = 1000;
  const webhome = { session_id: `seed-webhome-${run}`, project: 'WebHome', cwd: '/Users/kevin/Desktop/Projets/WebHome', branch: 'design/webhome' };
  const cyberlab = { session_id: `seed-cyberlab-${run}`, project: 'CyberLab', cwd: '/Users/kevin/Desktop/Projets/CyberLab', branch: 'main' };
  let n = 0;
  const tool = (s: typeof webhome, at: number, name: string, target: string): Payload[] => {
    const id = `toolu_seed_${run}_${++n}`;
    return [
      { ...s, event: 'PreToolUse', ts: now - at, tool: name, target, tool_use_id: id },
      { ...s, event: 'PostToolUse', ts: now - at + 2 * sec, tool: name, target, tool_use_id: id },
    ];
  };

  const events: Payload[] = [
    { ...cyberlab, event: 'SessionStart', ts: now - 760 * sec },
    { ...cyberlab, event: 'UserPromptSubmit', ts: now - 755 * sec, prompt: 'Ajoute un challenge XSS stocké au niveau 3' },
    ...tool(cyberlab, 740 * sec, 'Read', 'challenges/level3/index.ts'),
    ...tool(cyberlab, 720 * sec, 'Grep', 'sanitize'),
    ...tool(cyberlab, 690 * sec, 'Edit', 'challenges/level3/stored-xss.ts'),
    { ...cyberlab, event: 'PreToolUse', ts: now - 660 * sec, tool: 'Bash', target: 'docker compose up -d lab-db', tool_use_id: `toolu_seed_${run}_${++n}` },
    { ...cyberlab, event: 'Notification', ts: now - 655 * sec, notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' },

    { ...webhome, event: 'SessionStart', ts: now - 250 * sec },
    { ...webhome, event: 'UserPromptSubmit', ts: now - 245 * sec, prompt: 'Écris les colonnes de veille et vérifie la mise en page' },
    ...tool(webhome, 230 * sec, 'Read', 'web/App.tsx'),
    ...tool(webhome, 200 * sec, 'Write', 'web/components/NewsColumn.tsx'),
    ...tool(webhome, 150 * sec, 'Bash', 'npx vitest run web/components'),
    ...tool(webhome, 90 * sec, 'Edit', 'web/theme.css'),
    ...tool(webhome, 40 * sec, 'Bash', 'npm run typecheck'),
    { ...webhome, event: 'PreToolUse', ts: now - 5 * sec, tool: 'Edit', target: 'web/App.tsx', tool_use_id: `toolu_seed_${run}_${++n}` },
  ];
  return events.sort((a, b) => Number(a.ts) - Number(b.ts));
}

async function main(): Promise<void> {
  const base = process.env.WEBHOME_URL ?? 'http://localhost:3001';
  if (!isLocalUrl(base)) {
    console.error(`Refusé : ${base} n'est pas une adresse locale (localhost uniquement).`);
    process.exit(1);
  }
  // Same token the dev server uses: AGENT_TOKEN if set, else the dev default.
  const { agentToken } = loadConfig({ ...process.env, NODE_ENV: 'development' });
  const endpoint = new URL('/api/events', base);
  const events = seedEvents(Date.now());
  for (const e of events) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${agentToken}` },
      body: JSON.stringify(e),
      redirect: 'error', // never follow a redirect off localhost with the token
    });
    if (!res.ok) {
      console.error(`Échec ${res.status} sur ${String(e.event)} (${String(e.project)})`);
      process.exit(1);
    }
  }
  console.log(`${events.length} événements envoyés à ${endpoint.origin}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
