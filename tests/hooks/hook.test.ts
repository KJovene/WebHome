import { spawn, spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { incomingEventSchema } from '../../server/agents/schema.js';

const root = resolve(import.meta.dirname, '../..');
const hook = join(root, 'hooks/webhome-hook.sh');
const installer = join(root, 'hooks/install.sh');
const fixture = (name: string) => readFileSync(join(root, 'hooks/fixtures', `${name}.json`), 'utf8');

interface Captured { auth: string | undefined; type: string | undefined; body: Record<string, unknown> }
let server: Server;
let baseUrl: string;
let captured: Captured[] = [];
let home: string;
let tokenFile: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      captured.push({
        auth: req.headers.authorization,
        type: req.headers['content-type'],
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
      });
      res.writeHead(201).end('{"ok":true}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });

const tmpDirs: string[] = [];
const mktmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tmpDirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

beforeEach(() => {
  captured = [];
  home = mktmp('webhome-hook-');
  tokenFile = join(home, 'token');
  writeFileSync(tokenFile, 'test-token-123\n');
});

function runHook(stdin: string, env: Record<string, string> = {}) {
  return spawnSync('bash', [hook], {
    input: stdin,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home, WEBHOME_URL: baseUrl, WEBHOME_TOKEN_FILE: tokenFile, ...env },
  });
}

async function waitForRequests(n: number, timeoutMs = 4000) {
  const start = Date.now();
  while (captured.length < n && Date.now() - start < timeoutMs) await new Promise((r) => setTimeout(r, 25));
  return captured;
}

async function send(name: string) {
  const r = runHook(fixture(name));
  expect(r.status).toBe(0);
  expect(r.stdout).toBe('');
  const got = await waitForRequests(1);
  expect(got).toHaveLength(1);
  return got[0]!;
}

describe('webhome-hook.sh payloads', () => {
  it('SessionStart: project, cwd, branch, bearer auth', async () => {
    const repo = mktmp('webhome-repo-');
    execFileSync('git', ['init', '-q', '-b', 'feat/x', repo]);
    const r = runHook(fixture('session-start').replace('/Users/kevin/Desktop/Projets/WebHome', repo));
    expect(r.status).toBe(0);
    const [c] = await waitForRequests(1);
    expect(c!.auth).toBe('Bearer test-token-123');
    expect(c!.type).toBe('application/json');
    expect(c!.body).toMatchObject({
      session_id: 'sess-1',
      event: 'SessionStart',
      project: repo.split('/').pop(),
      cwd: repo,
      branch: 'feat/x',
    });
    expect(Math.abs((c!.body.ts as number) - Date.now())).toBeLessThan(10_000);
  });

  it('UserPromptSubmit: masks secrets in the prompt', async () => {
    const c = await send('prompt');
    expect(c.body.event).toBe('UserPromptSubmit');
    const prompt = c.body.prompt as string;
    expect(prompt).toContain('Corrige le bug du login');
    expect(prompt).not.toContain('sk-ant');
    expect(prompt).not.toContain('hunter2');
    expect(prompt.match(/\[masqué\]/g)).toHaveLength(2);
  });

  it('PreToolUse Bash: first 80 chars of the command', async () => {
    const c = await send('pre-bash');
    expect(c.body).toMatchObject({ event: 'PreToolUse', tool: 'Bash', tool_use_id: 'toolu_01' });
    expect(c.body.target).toBe(
      'npm test -- --run tests/hooks && echo termine avec succes et plus encore de texte ici'.slice(0, 80),
    );
  });

  it('PreToolUse Edit: file path relative to cwd', async () => {
    const c = await send('pre-edit');
    expect(c.body).toMatchObject({ tool: 'Edit', target: 'server/app.ts', tool_use_id: 'toolu_02' });
  });

  it('PostToolUse: never sends tool_response', async () => {
    const c = await send('post-read');
    expect(c.body).toMatchObject({ event: 'PostToolUse', tool: 'Read', target: 'package.json' });
    expect(JSON.stringify(c.body)).not.toContain('TOOL-OUTPUT-LEAK');
  });

  it('Notification: permission and idle', async () => {
    const c = await send('notif-permission');
    expect(c.body).toMatchObject({
      event: 'Notification',
      notification_type: 'permission_prompt',
      message: 'Claude needs your permission to use Bash',
    });
    captured = [];
    const d = await send('notif-idle');
    expect(d.body).toMatchObject({ notification_type: 'idle_prompt' });
  });

  it('Stop / SessionEnd: only identity fields, no assistant text', async () => {
    const s = await send('stop');
    expect(s.body.event).toBe('Stop');
    expect(JSON.stringify(s.body)).not.toContain('SECRET-ASSISTANT-TEXT');
    captured = [];
    const e = await send('session-end');
    expect(e.body.event).toBe('SessionEnd');
    expect(e.body.prompt).toBeUndefined();
  });

  it('all fixtures validate against the server schema', async () => {
    for (const name of readdirSync(join(root, 'hooks/fixtures')).map((f) => f.replace('.json', ''))) {
      captured = [];
      await send(name);
      expect(incomingEventSchema.safeParse(captured[0]!.body).success, name).toBe(true);
    }
  });
});

describe('target rules per tool', () => {
  const pre = (tool: string, tool_input: unknown) =>
    JSON.stringify({ session_id: 's', cwd: '/w/proj', hook_event_name: 'PreToolUse', tool_name: tool, tool_use_id: 't', tool_input });

  it.each([
    ['Grep', { pattern: 'foo.*bar' }, 'foo.*bar'],
    ['Glob', { pattern: 'src/**/*.ts' }, 'src/**/*.ts'],
    ['WebFetch', { url: 'https://docs.example.com:8080/a/b?q=1' }, 'docs.example.com'],
    ['WebSearch', { query: 'badminton '.repeat(10) }, 'badminton '.repeat(8)],
    ['Task', { description: 'Explore the code' }, 'Explore the code'],
    ['Agent', { description: 'Review diff' }, 'Review diff'],
    ['Write', { file_path: '/w/proj/a/b.ts' }, 'a/b.ts'],
    ['NotebookEdit', { notebook_path: '/elsewhere/n.ipynb' }, '/elsewhere/n.ipynb'],
  ])('%s', async (tool, input, expected) => {
    captured = [];
    runHook(pre(tool, input));
    const [c] = await waitForRequests(1);
    expect(c!.body.target).toBe(expected);
    expect(c!.body.project).toBe('proj');
  });

  it('unknown tool: no target', async () => {
    captured = [];
    runHook(pre('mcp__x__y', { a: 1 }));
    const [c] = await waitForRequests(1);
    expect(c!.body.tool).toBe('mcp__x__y');
    expect(c!.body.target).toBeUndefined();
  });
});

describe('masking', () => {
  it.each([
    ['sk-ant-api03-abcdefghijklmnop'],
    ['ghp_abcdefghijklmnopqrstuvwx'],
    ['github_pat_abcdefghijklmnopqrstuv'],
    ['AKIAIOSFODNN7EXAMPLE'],
    ['Bearer abc.def-123_xyz'],
    ['BEARER abc.def-123_xyz'],
    ['API_KEY=zzz'],
    ['Token: abc'],
    ['passwd = foo'],
    ['0123456789abcdef0123456789abcdef0123'],
    ['QWxhZGRpbjpvcGVuIHNlc2FtZVFXZXJ0eVVpb3A='],
    ['export AWS_SECRET_ACCESS_KEY=abc', 'export [masqué]'],
    ['SECRET_KEY=abc'],
    ['PRIVATE_KEY=abc'],
    ['ACCESS_KEY=abc'],
    ['CLIENT_SECRET_X=abc'],
    ['psql postgres://admin:S3cretPw@db:5432/x', 'psql postgres://[masqué]@db:5432/x'],
    ['curl -u kevin:hunter2 https://x', 'curl -u [masqué] https://x'],
    ['Authorization: Basic YWRtaW46cGFzcw==', 'Authorization: [masqué]'],
    ['authorization:basic YWRtaW46cGFzcw==', 'authorization:[masqué]'],
    ['Basic YWRtaW46cGFzcw==', 'Basic [masqué]'],
    ['wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'],
  ])('masks %s', async (secret, masked = '[masqué]') => {
    captured = [];
    const stdin = JSON.stringify({
      session_id: 's', cwd: '/w/p', hook_event_name: 'UserPromptSubmit', prompt: `avant ${secret} après`,
    });
    runHook(stdin);
    const [c] = await waitForRequests(1);
    expect(c!.body.prompt).toBe(`avant ${masked} après`);
  });

  it.each([
    ['basic setup'],
    ['Basic Setup'],
    ['Basic authentication is fine'],
  ])('does not mask the plain words %s', async (words) => {
    captured = [];
    runHook(JSON.stringify({ session_id: 's', cwd: '/w/p', hook_event_name: 'UserPromptSubmit', prompt: `avant ${words} après` }));
    const [c] = await waitForRequests(1);
    expect(c!.body.prompt).toBe(`avant ${words} après`);
  });

  it.each([
    ['docs/superpowers/specs/2026-12-17-webhome'],
    ['Desktop/Projets/WebHome/hooks/fixtures'],
  ])('does not mask the path %s', async (path) => {
    captured = [];
    runHook(JSON.stringify({ session_id: 's', cwd: '/w/p', hook_event_name: 'UserPromptSubmit', prompt: `voir ${path} ok` }));
    const [c] = await waitForRequests(1);
    expect(c!.body.prompt).toBe(`voir ${path} ok`);
  });

  it('masks a secret in a Notification message', async () => {
    captured = [];
    runHook(JSON.stringify({
      session_id: 's', cwd: '/w/p', hook_event_name: 'Notification', notification_type: 'permission_prompt',
      message: 'Allow curl with token=abc123xyz?',
    }));
    const [c] = await waitForRequests(1);
    expect(c!.body.message).toBe('Allow curl with [masqué]');
  });

  it('masks a secret straddling the 80-char Bash cut (mask before truncate)', async () => {
    captured = [];
    const cmd = `${'x '.repeat(32)}export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123`;
    runHook(JSON.stringify({
      session_id: 's', cwd: '/w/p', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't',
      tool_input: { command: cmd },
    }));
    const [c] = await waitForRequests(1);
    const target = c!.body.target as string;
    expect(target.length).toBeLessThanOrEqual(80);
    expect(target).toContain('[masqué]');
    expect(target).not.toMatch(/ghp_|GITHUB_TOKEN=|abcdefg/);
  });

  it('masks secrets in a Bash target', async () => {
    captured = [];
    runHook(JSON.stringify({
      session_id: 's', cwd: '/w/p', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't',
      tool_input: { command: 'curl -H "Authorization: Bearer abcdef123456" https://x' },
    }));
    const [c] = await waitForRequests(1);
    expect(c!.body.target).not.toContain('abcdef123456');
    expect(c!.body.target).toContain('[masqué]');
  });
});

describe('failure modes', () => {
  it('exits under 100 ms when the server does not answer', () => {
    const t0 = performance.now();
    const r = runHook(fixture('pre-bash'), { WEBHOME_URL: 'http://10.255.255.1:9' });
    const elapsed = performance.now() - t0;
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(elapsed).toBeLessThan(100);
  });

  it('exits under 100 ms (asynchronously) even when stdout is a pipe held open', async () => {
    const t0 = performance.now();
    const code = await new Promise<number | null>((res) => {
      const p = spawn('bash', [hook], {
        env: { PATH: process.env.PATH, HOME: home, WEBHOME_URL: 'http://10.255.255.1:9', WEBHOME_TOKEN_FILE: tokenFile },
      });
      p.stdin.end(fixture('prompt'));
      p.on('close', res); // 'close' waits for stdio to be released by background children
    });
    expect(code).toBe(0);
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it('missing token file: exit 0, no request', async () => {
    const r = runHook(fixture('prompt'), { WEBHOME_TOKEN_FILE: join(home, 'nope') });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    await new Promise((r2) => setTimeout(r2, 400));
    expect(captured).toHaveLength(0);
  });

  it('missing url: exit 0, no request', async () => {
    const r = runHook(fixture('prompt'), { WEBHOME_URL: '' });
    expect(r.status).toBe(0);
    await new Promise((r2) => setTimeout(r2, 400));
    expect(captured).toHaveLength(0);
  });

  it('reads url and token from ~/.config/webhome by default', async () => {
    mkdirSync(join(home, '.config/webhome'), { recursive: true });
    writeFileSync(join(home, '.config/webhome/url'), `${baseUrl}/\n`);
    writeFileSync(join(home, '.config/webhome/token'), 'file-token\n');
    const r = spawnSync('bash', [hook], { input: fixture('stop'), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } });
    expect(r.status).toBe(0);
    const [c] = await waitForRequests(1);
    expect(c!.auth).toBe('Bearer file-token');
  });

  it('garbage stdin or unknown event: exit 0, empty stdout, no request', async () => {
    expect(runHook('not json').status).toBe(0);
    const r = runHook(JSON.stringify({ session_id: 's', cwd: '/w', hook_event_name: 'PreCompact' }));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    await new Promise((r2) => setTimeout(r2, 400));
    expect(captured).toHaveLength(0);
  });
});

describe('install.sh', () => {
  const other = { type: 'command', command: 'rtk hook claude' };
  const orca = { type: 'command', command: '/Users/x/.orca/hook.sh', timeout: 5 };
  const events = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SubagentStop', 'SessionEnd'];

  function install(args: string[] = ['https://hub.example.test/']) {
    return spawnSync('bash', [installer, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, HOME: home },
    });
  }
  const settingsPath = () => join(home, '.claude/settings.json');
  const readSettings = () => JSON.parse(readFileSync(settingsPath(), 'utf8'));
  const webhomeEntries = (arr: any[]) => arr.filter((e) => e.hooks.some((h: any) => h.command.includes('webhome-hook.sh')));

  beforeEach(() => {
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(settingsPath(), JSON.stringify({
      model: 'opus',
      permissions: { allow: ['Bash(ls:*)'] },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [other] }],
        PostToolUse: [{ matcher: '*', hooks: [orca] }],
        Stop: [{ hooks: [orca] }],
      },
    }, null, 2));
  });

  it('appends one entry per event, keeps other hooks, backs up, writes config', () => {
    const before = readSettings();
    const r = install();
    expect(r.status, r.stderr).toBe(0);
    const after = readSettings();

    expect(after.model).toBe('opus');
    expect(after.permissions).toEqual(before.permissions);
    expect(after.hooks.PreToolUse[0]).toEqual(before.hooks.PreToolUse[0]);
    expect(after.hooks.PostToolUse[0]).toEqual(before.hooks.PostToolUse[0]);
    expect(after.hooks.Stop[0]).toEqual(before.hooks.Stop[0]);

    for (const e of events) {
      const mine = webhomeEntries(after.hooks[e]);
      expect(mine, e).toHaveLength(1);
      expect(mine[0]).toEqual({
        matcher: '*',
        hooks: [{ type: 'command', command: `'${join(home, '.claude/hooks/webhome-hook.sh')}'`, async: true }],
      });
    }
    expect(after.hooks.PreToolUse).toHaveLength(2);

    expect(readdirSync(join(home, '.claude')).filter((f) => f.startsWith('settings.json.bak-webhome-'))).toHaveLength(1);
    expect(statSync(join(home, '.claude/hooks/webhome-hook.sh')).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(home, '.config/webhome/url'), 'utf8')).toBe('https://hub.example.test\n');
    expect(statSync(join(home, '.config/webhome')).mode & 0o777).toBe(0o700);
    expect(r.stdout).toContain('pbpaste');
  });

  it('is idempotent: second run adds nothing and makes no new backup', () => {
    install();
    const once = readFileSync(settingsPath(), 'utf8');
    const r = install();
    expect(r.status).toBe(0);
    expect(readFileSync(settingsPath(), 'utf8')).toBe(once);
    expect(readdirSync(join(home, '.claude')).filter((f) => f.startsWith('settings.json.bak-webhome-'))).toHaveLength(1);
  });

  it('creates settings.json when absent, and refuses an invalid one without touching it', () => {
    rmSync(settingsPath());
    expect(install().status).toBe(0);
    expect(webhomeEntries(readSettings().hooks.Stop)).toHaveLength(1);

    writeFileSync(settingsPath(), '{ broken');
    const r = install();
    expect(r.status).not.toBe(0);
    expect(readFileSync(settingsPath(), 'utf8')).toBe('{ broken');
  });

  it('refuses a non-https URL (except localhost) and writes nothing', () => {
    const r = install(['http://hub.example.test']);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('URL refusée');
    expect(readdirSync(join(home, '.claude')).filter((f) => f.startsWith('settings.json.bak'))).toHaveLength(0);
    expect(install(['http://localhost:3000']).status).toBe(0);
  });

  it('works with a HOME containing spaces (command is shell-quoted)', () => {
    home = mktmp('webhome space ');
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(settingsPath(), '{}');
    expect(install().status).toBe(0);
    const cmd = readSettings().hooks.Stop[0].hooks[0].command as string;
    expect(spawnSync('bash', ['-c', `test -x ${cmd}`]).status).toBe(0);
    const once = readFileSync(settingsPath(), 'utf8');
    install();
    expect(readFileSync(settingsPath(), 'utf8')).toBe(once);
  });

  it('installed hook works end to end', async () => {
    install([baseUrl]);
    writeFileSync(join(home, '.config/webhome/token'), 'e2e\n');
    const r = spawnSync('bash', [join(home, '.claude/hooks/webhome-hook.sh')], {
      input: fixture('stop'), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home },
    });
    expect(r.status).toBe(0);
    const [c] = await waitForRequests(1);
    expect(c!.auth).toBe('Bearer e2e');
  });
});

/**
 * Git Bash on Windows, as far as macOS/Linux can imitate it: jq and curl are native Windows programs there.
 * jq ends its lines with CRLF; neither can open a POSIX path (/dev/fd/N, or /c/... when conversion is off).
 */
describe('Windows (Git Bash)', () => {
  function windowsPath(): string {
    const bin = mktmp('webhome-winbin-');
    for (const tool of ['jq', 'curl']) {
      const real = execFileSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).trim();
      const out = tool === 'jq' ? ` | awk '{ printf "%s\\r\\n", $0 }'` : '';
      writeFileSync(join(bin, tool), [
        '#!/bin/bash',
        'set -o pipefail',
        'for a in "$@"; do case "$a" in /*) echo "no such file: $a" >&2; exit 2 ;; esac; done',
        `'${real}' "$@"${out}`,
        '',
      ].join('\n'), { mode: 0o755 });
    }
    return `${bin}:${process.env.PATH}`;
  }
  const cwd = 'C:\\Users\\kevin\\Projets\\WebHome';
  const event = (extra: object) => JSON.stringify({ session_id: 'sess-win', cwd, ...extra });

  it('delivers the event, with the project name taken from a C:\\ path', async () => {
    const r = runHook(event({ hook_event_name: 'UserPromptSubmit', prompt: 'Dis "é" \\ puis\nva à la ligne' }), { PATH: windowsPath() });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    const [c] = await waitForRequests(1);
    expect(c!.auth).toBe('Bearer test-token-123');
    expect(c!.type).toBe('application/json');
    expect(c!.body).toMatchObject({ project: 'WebHome', cwd, prompt: 'Dis "é" \\ puis\nva à la ligne' });
    expect(incomingEventSchema.safeParse(c!.body).success).toBe(true);
  });

  it('shows file paths relative to the project, with forward slashes', async () => {
    runHook(event({
      hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_use_id: 't1',
      tool_input: { file_path: `${cwd}\\server\\app.ts` },
    }), { PATH: windowsPath() });
    const [c] = await waitForRequests(1);
    expect(c!.body.target).toBe('server/app.ts');
  });

  it('keeps a backslash that belongs to a POSIX folder name', async () => {
    runHook(JSON.stringify({ session_id: 's', hook_event_name: 'Stop', cwd: '/tmp/a\\b' }));
    const [c] = await waitForRequests(1);
    expect(c!.body.project).toBe('a\\b');
  });

  it('installs a clean command, twice without change', () => {
    const run = () => spawnSync('bash', [installer, 'https://hub.example.fr'], {
      encoding: 'utf8', env: { PATH: windowsPath(), HOME: home },
    });
    const first = run();
    expect(first.stderr).toBe('');
    expect(first.status).toBe(0);
    const settings = readFileSync(join(home, '.claude/settings.json'), 'utf8');
    expect(settings).not.toContain('\r');
    expect(JSON.parse(settings).hooks.Stop[0].hooks[0].command).toBe(`'${home}/.claude/hooks/webhome-hook.sh'`);
    expect(run().stdout).toContain('rien à changer');
    expect(readFileSync(join(home, '.claude/settings.json'), 'utf8')).toBe(settings);
  });

  it('shell scripts are checked out with LF endings', () => {
    const attr = execFileSync('git', ['check-attr', 'eol', 'hooks/webhome-hook.sh', 'hooks/install.sh'], { cwd: root, encoding: 'utf8' });
    expect(attr.match(/eol: lf/g)).toHaveLength(2);
  });
});
