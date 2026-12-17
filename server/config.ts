export interface Config {
  sessionSecret: string;
  loginPasswordHash: string;
  agentToken: string;
  kumaUrl?: string;
  kumaApiKey?: string;
  publicUrl: string;
  dataDir: string;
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
  publicUrl: 'http://localhost:3000',
};

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const production = env.NODE_ENV === 'production';
  const missing = REQUIRED.filter(([name]) => !env[name]).map(([name]) => name);
  if (production && missing.length > 0) {
    throw new Error(`Missing env: ${missing.join(', ')}`);
  }
  const pick = (name: (typeof REQUIRED)[number][0], key: keyof typeof DEV_DEFAULTS) =>
    env[name] || DEV_DEFAULTS[key];

  return {
    sessionSecret: pick('SESSION_SECRET', 'sessionSecret'),
    loginPasswordHash: pick('LOGIN_PASSWORD_HASH', 'loginPasswordHash'),
    agentToken: pick('AGENT_TOKEN', 'agentToken'),
    publicUrl: pick('PUBLIC_URL', 'publicUrl'),
    kumaUrl: env.KUMA_URL || undefined,
    kumaApiKey: env.KUMA_API_KEY || undefined,
    dataDir: env.DATA_DIR || '/app/data',
    port: env.PORT ? Number(env.PORT) : 3000,
    production,
  };
}
