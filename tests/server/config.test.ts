import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../server/config.js';

const ARGON_HASH = '$argon2id$v=19$m=19456,t=2,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNo';

describe('loadConfig', () => {
  it('throws in production listing every missing required var', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/Missing env: .*SESSION_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/LOGIN_PASSWORD_HASH.*AGENT_TOKEN.*PUBLIC_URL/);
  });

  it('does not require KUMA_* in production', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production', SESSION_SECRET: 's', LOGIN_PASSWORD_HASH: ARGON_HASH,
      AGENT_TOKEN: 't', PUBLIC_URL: 'https://hub.example.fr',
    });
    expect(cfg.production).toBe(true);
    expect(cfg.kumaUrl).toBeUndefined();
    expect(cfg.dataDir).toBe('/app/data');
    expect(cfg.port).toBe(3000);
  });

  it.each([undefined, 'prod', 'Production', ''])('is production (fail closed) when NODE_ENV=%j', (nodeEnv) => {
    expect(() => loadConfig(nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv })).toThrow(/Missing env/);
  });

  it.each(['test', 'development'])('fills dev defaults when NODE_ENV=%s', (nodeEnv) => {
    const cfg = loadConfig({ NODE_ENV: nodeEnv });
    expect(cfg.production).toBe(false);
    expect(cfg.sessionSecret).toBeTruthy();
    expect(cfg.agentToken).toBeTruthy();
    expect(cfg.publicUrl).toMatch(/^http/);
  });

  it('honours explicit values, DATA_DIR and PORT', () => {
    const cfg = loadConfig({
      NODE_ENV: 'test', SESSION_SECRET: 'a', LOGIN_PASSWORD_HASH: 'b', AGENT_TOKEN: 'c', PUBLIC_URL: 'https://x',
      KUMA_URL: 'http://kuma', KUMA_API_KEY: 'k', DATA_DIR: '/tmp/d', PORT: '8080',
    });
    expect(cfg).toMatchObject({
      sessionSecret: 'a', loginPasswordHash: 'b', agentToken: 'c', publicUrl: 'https://x',
      kumaUrl: 'http://kuma', kumaApiKey: 'k', dataDir: '/tmp/d', port: 8080,
    });
  });

  it('derives the allowed Origins from PUBLIC_URL: strict in production, + local dev servers otherwise', () => {
    const prod = loadConfig({
      NODE_ENV: 'production', SESSION_SECRET: 's', LOGIN_PASSWORD_HASH: ARGON_HASH,
      AGENT_TOKEN: 't', PUBLIC_URL: 'https://hub.example.fr/some/path',
    });
    expect(prod.allowedOrigins).toEqual(['https://hub.example.fr']);
    expect(loadConfig({ NODE_ENV: 'development' }).allowedOrigins)
      .toEqual(['http://localhost:3000', 'http://localhost:5173']);
    const moved = loadConfig({ NODE_ENV: 'development', PORT: '3001' });
    expect(moved.publicUrl).toBe('http://localhost:3001');
    expect(moved.allowedOrigins).toEqual(['http://localhost:3001', 'http://localhost:5173']);
  });

  it('denies outbound fetches to the PUBLIC_URL parent domain, plus FETCH_DENY', () => {
    const base = { NODE_ENV: 'test' };
    expect(loadConfig({ ...base, PUBLIC_URL: 'https://hub.kevinjovene.fr' }).fetchDeny).toEqual(['*.kevinjovene.fr']);
    expect(loadConfig({ ...base, PUBLIC_URL: 'https://a.hub.example.fr' }).fetchDeny).toEqual(['*.hub.example.fr']);
    expect(loadConfig({ ...base, PUBLIC_URL: 'https://example.fr' }).fetchDeny).toEqual(['*.example.fr']);
    expect(loadConfig({ ...base, PUBLIC_URL: 'http://localhost:3000' }).fetchDeny).toEqual([]);
    expect(loadConfig({ ...base, PUBLIC_URL: 'http://127.0.0.1:3000' }).fetchDeny).toEqual([]);
    expect(loadConfig({ ...base, PUBLIC_URL: 'http://[::1]:3000' }).fetchDeny).toEqual([]);
    expect(loadConfig({ ...base, PUBLIC_URL: 'http://webhome:3000' }).fetchDeny).toEqual([]);
    expect(loadConfig({
      ...base, PUBLIC_URL: 'https://hub.kevinjovene.fr', FETCH_DENY: ' 51.91.206.163, 2001:41d0:304:300::3a66 ,*.Other.example,,exact.example ',
    }).fetchDeny).toEqual(['*.kevinjovene.fr', '51.91.206.163', '2001:41d0:304:300::3a66', '*.other.example', 'exact.example']);
  });

  it.each(['http://x', 'a b', '*'])('rejects FETCH_DENY=%s', (v) => {
    expect(() => loadConfig({ NODE_ENV: 'test', FETCH_DENY: v })).toThrow(/FETCH_DENY/);
  });

  it.each(['not a url', 'mailto:x@y.fr'])('rejects PUBLIC_URL=%s', (url) => {
    expect(() => loadConfig({ NODE_ENV: 'test', PUBLIC_URL: url })).toThrow(/Invalid PUBLIC_URL/);
  });

  it.each(['0', '65536', 'abc', '3000.5', '-1'])('rejects PORT=%s', (port) => {
    expect(() => loadConfig({ NODE_ENV: 'test', PORT: port })).toThrow(/Invalid PORT/);
  });

  describe('LOGIN_PASSWORD_HASH shape (production)', () => {
    const base = { NODE_ENV: 'production', SESSION_SECRET: 's', AGENT_TOKEN: 't', PUBLIC_URL: 'https://x' };

    it.each([
      ['a $-interpolated hash', '$argon2id'],
      ['an interpolation leftover', 'v=19m=19456,t=2,p=1c2FsdA'],
      ['a plain password', 'test'],
      ['an argon2i hash', '$argon2i$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA'],
    ])('rejects %s with a clear error', (_label, hash) => {
      expect(() => loadConfig({ ...base, LOGIN_PASSWORD_HASH: hash })).toThrow(/LOGIN_PASSWORD_HASH.*\$argon2id\$/);
    });

    it('does not echo the rejected value', () => {
      expect(() => loadConfig({ ...base, LOGIN_PASSWORD_HASH: 'secret-ish' })).not.toThrow(/secret-ish/);
    });

    it('accepts an argon2id hash and leaves dev/test unchecked', () => {
      expect(loadConfig({ ...base, LOGIN_PASSWORD_HASH: ARGON_HASH }).loginPasswordHash).toBe(ARGON_HASH);
      expect(loadConfig({ NODE_ENV: 'test', LOGIN_PASSWORD_HASH: 'h' }).loginPasswordHash).toBe('h');
    });
  });
});
