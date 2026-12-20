import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { Database } from 'better-sqlite3';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDb } from '../../server/db.js';

const INDEX = '<!doctype html><title>WebHome</title>';
let webRoot: string;
let db: Database;

beforeAll(() => {
  webRoot = mkdtempSync(join(tmpdir(), 'webhome-web-'));
  mkdirSync(join(webRoot, 'assets'));
  writeFileSync(join(webRoot, 'index.html'), INDEX);
  writeFileSync(join(webRoot, 'assets', 'main-abc123.js'), 'console.log(1)');
  writeFileSync(join(webRoot, 'favicon.svg'), '<svg/>');
});
afterAll(() => { rmSync(webRoot, { recursive: true, force: true }); });
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => { db.close(); });

const app = () => createApp({ config: loadConfig({ NODE_ENV: 'test' }), db, webRoot });

describe('static SPA', () => {
  it.each(['/', '/login', '/veille', '/agents', '/vps', '/some/deep/path'])('serves index.html on %s without a session', async (path) => {
    const res = await app().request(path);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/text\/html/);
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(await res.text()).toBe(INDEX);
  });

  it('serves hashed assets with a long cache', async () => {
    const res = await app().request('/assets/main-abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/javascript/);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('serves other public files', async () => {
    const res = await app().request('/favicon.svg');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/svg/);
  });

  it('returns 404 for a missing asset instead of the HTML shell', async () => {
    const res = await app().request('/assets/missing.js');
    expect(res.status).toBe(404);
  });

  it.each(['/api/nope', '/api'])('does not fall back to index.html for %s', async (path) => {
    const res = await app().request(path);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toBe(INDEX);
  });

  it('keeps API routes working and protected', async () => {
    expect((await app().request('/api/health')).status).toBe(200);
    expect((await app().request('/api/state')).status).toBe(401);
  });

  it('does not serve the shell for non-GET requests', async () => {
    const res = await app().request('/login', { method: 'POST' });
    expect(res.status).toBe(404);
  });

  it('sets the security headers on the HTML shell', async () => {
    const res = await app().request('/');
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('refuses path traversal', async () => {
    const res = await app().request('/assets/..%2f..%2fetc/passwd');
    expect(res.status).toBe(404);
  });
});
