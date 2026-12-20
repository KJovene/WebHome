import { isIP } from 'node:net';
import { createDenyList } from './media/safeFetch.js';

export interface Config {
  sessionSecret: string;
  loginPasswordHash: string;
  agentToken: string;
  kumaUrl?: string;
  kumaApiKey?: string;
  publicUrl: string;
  /**
   * Origins accepted on the cookie-setting/clearing POSTs (CSRF guard). Production: only PUBLIC_URL's.
   * Dev/test also accept the API server itself and the Vite dev server, whose proxy forwards its Origin.
   */
  allowedOrigins: string[];
  dataDir: string;
  /**
   * Never fetched from feed-supplied URLs (media/safeFetch.ts deny list): the PUBLIC_URL parent
   * domain as `*.domain` (the VPS's own services), then the FETCH_DENY entries.
   */
  fetchDeny: string[];
  port: number;
  production: boolean;
}

const REQUIRED = [
  ['SESSION_SECRET', 'sessionSecret'],
  ['LOGIN_PASSWORD_HASH', 'loginPasswordHash'],
  ['AGENT_TOKEN', 'agentToken'],
  ['PUBLIC_URL', 'publicUrl'],
] as const;

const DEV_DEFAULTS = {
  sessionSecret: 'dev-session-secret',
  loginPasswordHash: '',
  agentToken: 'dev-agent-token',
};

/** `npm run dev:web` (vite.config.ts): its /api proxy keeps the browser's Origin. */
export const VITE_DEV_ORIGIN = 'http://localhost:5173';

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  // Fail closed: anything but an explicit test/development NODE_ENV is production.
  const production = !['test', 'development'].includes(env.NODE_ENV ?? '');
  const missing = REQUIRED.filter(([name]) => !env[name]).map(([name]) => name);
  if (production && missing.length > 0) {
    throw new Error(`Missing env: ${missing.join(', ')}`);
  }
  // A `$` in the hash is easily eaten by variable interpolation (compose, Coolify): fail loudly instead of
  // booting with a hash nobody can ever match. The value itself is never echoed.
  if (production && !env.LOGIN_PASSWORD_HASH?.startsWith('$argon2id$')) {
    throw new Error(
      'Invalid LOGIN_PASSWORD_HASH: must be an argon2id hash starting with "$argon2id$" '
      + '(is each "$" escaped or the variable set as literal? see docs/DEPLOIEMENT.md)',
    );
  }
  const port = env.PORT ? Number(env.PORT) : 3000;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT: ${env.PORT}`);
  }
  const pick = (name: (typeof REQUIRED)[number][0], key: keyof typeof DEV_DEFAULTS) =>
    env[name] || DEV_DEFAULTS[key];
  const publicUrl = env.PUBLIC_URL || `http://localhost:${port}`;
  let publicOrigin: string;
  try {
    publicOrigin = new URL(publicUrl).origin;
  } catch {
    throw new Error('Invalid PUBLIC_URL: must be an absolute URL such as https://hub.example.fr');
  }
  if (publicOrigin === 'null') throw new Error('Invalid PUBLIC_URL: must be an http(s) URL');
  const fetchDeny = [...ownDomain(new URL(publicUrl).hostname), ...(env.FETCH_DENY ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)];
  createDenyList(fetchDeny); // fail fast on a malformed FETCH_DENY entry
  const allowedOrigins = production
    ? [publicOrigin]
    : [...new Set([publicOrigin, `http://localhost:${port}`, VITE_DEV_ORIGIN])];

  return {
    sessionSecret: pick('SESSION_SECRET', 'sessionSecret'),
    loginPasswordHash: pick('LOGIN_PASSWORD_HASH', 'loginPasswordHash'),
    agentToken: pick('AGENT_TOKEN', 'agentToken'),
    publicUrl,
    allowedOrigins,
    kumaUrl: env.KUMA_URL || undefined,
    kumaApiKey: env.KUMA_API_KEY || undefined,
    dataDir: env.DATA_DIR || '/app/data',
    fetchDeny,
    port,
    production,
  };
}

/**
 * The registrable-looking parent of the site's host (hub.kevinjovene.fr → kevinjovene.fr; a
 * two-label host as is), as a deny pattern. None for IPs and single-label hosts (localhost, dev).
 */
function ownDomain(hostname: string): string[] {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (isIP(host)) return [];
  const labels = host.split('.');
  if (labels.length < 2) return [];
  return [`*.${(labels.length > 2 ? labels.slice(1) : labels).join('.')}`];
}
