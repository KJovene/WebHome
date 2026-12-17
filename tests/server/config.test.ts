import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/config.js';

describe('loadConfig', () => {
  it('throws in production listing every missing required var', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/Missing env: .*SESSION_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/LOGIN_PASSWORD_HASH.*AGENT_TOKEN.*PUBLIC_URL/);
  });

  it('does not require KUMA_* in production', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production', SESSION_SECRET: 's', LOGIN_PASSWORD_HASH: 'h',
      AGENT_TOKEN: 't', PUBLIC_URL: 'https://hub.example.fr',
    });
    expect(cfg.production).toBe(true);
    expect(cfg.kumaUrl).toBeUndefined();
    expect(cfg.dataDir).toBe('/app/data');
    expect(cfg.port).toBe(3000);
  });

  it('fills test values outside production', () => {
    const cfg = loadConfig({});
    expect(cfg.production).toBe(false);
    expect(cfg.sessionSecret).toBeTruthy();
    expect(cfg.agentToken).toBeTruthy();
    expect(cfg.publicUrl).toMatch(/^http/);
  });

  it('honours explicit values, DATA_DIR and PORT', () => {
    const cfg = loadConfig({
      SESSION_SECRET: 'a', LOGIN_PASSWORD_HASH: 'b', AGENT_TOKEN: 'c', PUBLIC_URL: 'https://x',
      KUMA_URL: 'http://kuma', KUMA_API_KEY: 'k', DATA_DIR: '/tmp/d', PORT: '8080',
    });
    expect(cfg).toMatchObject({
      sessionSecret: 'a', loginPasswordHash: 'b', agentToken: 'c', publicUrl: 'https://x',
      kumaUrl: 'http://kuma', kumaApiKey: 'k', dataDir: '/tmp/d', port: 8080,
    });
  });
});
