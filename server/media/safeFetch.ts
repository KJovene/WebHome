import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * Fetches URLs that come from untrusted feeds (article pages, images) without letting them reach
 * the VPS's own network (spec §7): http(s) on ports 80/443 only, DNS resolved here and every
 * non-public address refused, the connection made to that vetted address (no second resolution,
 * so no DNS rebinding), redirects followed by hand and re-vetted, size and total time capped.
 */

export type SafeFetchCode = 'scheme' | 'port' | 'private' | 'redirects' | 'too_large' | 'timeout' | 'http';

export class SafeFetchError extends Error {
  constructor(readonly code: SafeFetchCode, message: string) {
    super(message);
    this.name = 'SafeFetchError';
  }
}

/** Response headers: lowercase names, repeated headers joined with ', '. */
export type SafeFetchHeaders = Record<string, string>;

export interface SafeFetchResponse {
  status: number;
  headers: SafeFetchHeaders;
  body: Buffer;
  /** URL of the last hop, after redirects (to resolve relative links found in the body). */
  finalUrl: string;
}

/** TESTS ONLY: lets a test reach its local server. Production never passes one. */
export interface AddressPolicy {
  allowAddress: (ip: string) => boolean;
  /** `URL.port`: '' for the scheme's default port. */
  allowPort: (port: string) => boolean;
}

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs: number;
  accept: string;
  /** DNS resolution (all addresses of a host); defaults to the system resolver. */
  lookup?: (host: string) => Promise<string[]>;
  /** TESTS ONLY, see AddressPolicy. Defaults to the production rules. */
  policy?: AddressPolicy;
}

export type SafeFetch = (url: string, opts: SafeFetchOptions) => Promise<SafeFetchResponse>;

const MAX_REDIRECTS = 3;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = 'Mozilla/5.0 (compatible; WebHome/1.0; +link preview)';

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64],
] as const) blocked.addSubnet(net, prefix, 'ipv6');

/** The 16 bytes of an IPv6 address (already validated by isIP), embedded dotted IPv4 included. */
function ipv6Bytes(ip: string): number[] {
  let s = ip;
  const tail: number[] = [];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    tail.push(...dotted[1]!.split('.').map(Number));
    s = `${s.slice(0, dotted.index)}0:0`; // placeholder groups, replaced by the 4 bytes below
  }
  const [head, rest] = s.split('::') as [string, string | undefined];
  const groups = (x: string) => (x ? x.split(':') : []);
  const left = groups(head);
  const right = rest === undefined ? [] : groups(rest);
  const all = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right].map((g) => parseInt(g, 16));
  const bytes = all.flatMap((g) => [g >> 8, g & 0xff]);
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes;
}

/** IPv4 address carried inside an IPv6 one (mapped, compatible, NAT64, 6to4), else null. */
function embeddedIpv4(b: number[]): string | null {
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (at: number) => b.slice(at, at + 4).join('.');
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return v4(12); // ::ffff:a.b.c.d
  if (zero(0, 12)) return v4(12); // ::a.b.c.d (deprecated IPv4-compatible)
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b && zero(4, 12)) return v4(12); // 64:ff9b::/96
  if (b[0] === 0x20 && b[1] === 0x02) return v4(2); // 2002::/16 (6to4)
  return null;
}

/** True only for a syntactically valid, globally routable unicast address. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family !== 6 || ip.includes('%')) return false; // zone ids are link-local by definition
  if (blocked.check(ip, 'ipv6')) return false;
  const v4 = embeddedIpv4(ipv6Bytes(ip));
  return v4 === null || !blocked.check(v4, 'ipv4');
}

const DEFAULT_POLICY: AddressPolicy = {
  allowAddress: isPublicAddress,
  allowPort: (port) => port === '' || port === '80' || port === '443',
};

const systemLookup = async (host: string): Promise<string[]> =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

/** Rejects with a timeout as soon as `signal` aborts. */
function untilAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new SafeFetchError('timeout', 'Timed out'));
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

interface Target { url: URL; host: string; address: string; family: 4 | 6 }

/** All checks for one hop; returns the single address to connect to. */
async function vet(raw: string, opts: SafeFetchOptions, policy: AddressPolicy, signal: AbortSignal): Promise<Target> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError('scheme', 'Invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SafeFetchError('scheme', `Refused scheme ${url.protocol}`);
  if (!policy.allowPort(url.port)) throw new SafeFetchError('port', `Refused port ${url.port}`);
  // WHATWG parsing already turned decimal/hex/octal hosts (2130706433, 0x7f.1) into dotted IPv4.
  const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname;
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = await untilAbort((opts.lookup ?? systemLookup)(host), signal);
    } catch (err) {
      if (err instanceof SafeFetchError) throw err;
      throw new SafeFetchError('http', `DNS lookup failed for ${host}`);
    }
    if (addresses.length === 0) throw new SafeFetchError('http', `No address for ${host}`);
  }
  // One bad address is enough to refuse: the resolver could hand any of them to a later lookup.
  if (addresses.some((a) => !policy.allowAddress(a))) throw new SafeFetchError('private', `Refused address for ${host}`);
  const address = addresses[0]!;
  return { url, host, address, family: isIP(address) === 6 ? 6 : 4 };
}

interface Hop { status: number; headers: SafeFetchHeaders; body: Buffer }

function flatten(headers: http.IncomingHttpHeaders): SafeFetchHeaders {
  const out: SafeFetchHeaders = {};
  for (const [k, v] of Object.entries(headers)) if (v !== undefined) out[k] = Array.isArray(v) ? v.join(', ') : v;
  return out;
}

/** One request to the vetted address. Redirect answers come back without their body. */
function request(t: Target, opts: SafeFetchOptions, signal: AbortSignal): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    let settled = false;
    const fail = (err: SafeFetchError) => {
      if (settled) return;
      settled = true;
      req?.destroy();
      reject(err);
    };
    const onAbort = () => fail(new SafeFetchError('timeout', 'Timed out'));
    const tls = t.url.protocol === 'https:';
    let req: http.ClientRequest | undefined;
    try {
      req = (tls ? https : http).request({
        protocol: t.url.protocol,
        host: t.address,
        family: t.family,
        port: t.url.port || (tls ? 443 : 80),
        path: `${t.url.pathname}${t.url.search}`,
        method: 'GET',
        agent: false,
        // `host` is already the vetted IP, so no resolution happens; should anything still ask for
        // one, the answer is that same address.
        lookup: ((_h: string, o: { all?: boolean }, cb: (...a: unknown[]) => void) =>
          (o?.all ? cb(null, [{ address: t.address, family: t.family }]) : cb(null, t.address, t.family))) as never,
        ...(tls && !isIP(t.host) ? { servername: t.host } : {}),
        headers: {
          Host: t.url.host,
          'User-Agent': USER_AGENT,
          Accept: opts.accept,
          'Accept-Encoding': 'identity',
          Connection: 'close',
        },
      });
    } catch (err) {
      fail(new SafeFetchError('http', err instanceof Error ? err.message : 'Request failed'));
      return;
    }
    // The deadline may already have passed while vetting: an aborted signal fires no further event.
    if (signal.aborted) return onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    const done = () => signal.removeEventListener('abort', onAbort);
    req.on('close', done);
    req.on('error', (err) => fail(signal.aborted ? new SafeFetchError('timeout', 'Timed out') : new SafeFetchError('http', err.message)));
    req.on('response', (res) => {
      const status = res.statusCode ?? 0;
      const headers = flatten(res.headers);
      if (REDIRECTS.has(status)) {
        if (settled) return;
        settled = true;
        res.destroy();
        req!.destroy();
        resolve({ status, headers, body: Buffer.alloc(0) });
        return;
      }
      if (status < 200 || status > 299) return fail(new SafeFetchError('http', `HTTP ${status}`));
      const encoding = (headers['content-encoding'] ?? 'identity').trim().toLowerCase();
      if (encoding !== 'identity' && encoding !== '') return fail(new SafeFetchError('http', `Refused content-encoding ${encoding}`));
      if (Number(headers['content-length']) > opts.maxBytes) return fail(new SafeFetchError('too_large', 'Too large'));
      const chunks: Buffer[] = [];
      let total = 0;
      res.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > opts.maxBytes) return fail(new SafeFetchError('too_large', 'Too large'));
        chunks.push(chunk);
      });
      res.on('error', (err) => fail(signal.aborted ? new SafeFetchError('timeout', 'Timed out') : new SafeFetchError('http', err.message)));
      res.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({ status, headers, body: Buffer.concat(chunks) });
      });
      res.on('close', () => { if (!res.complete) fail(new SafeFetchError('http', 'Connection closed early')); });
    });
    req.end();
  });
}

export const safeFetch: SafeFetch = async (url, opts) => {
  const policy = opts.policy ?? DEFAULT_POLICY;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    let current = url;
    for (let hop = 0; ; hop++) {
      const target = await vet(current, opts, policy, controller.signal);
      const res = await request(target, opts, controller.signal);
      if (!REDIRECTS.has(res.status)) return { ...res, finalUrl: target.url.href };
      if (hop >= MAX_REDIRECTS) throw new SafeFetchError('redirects', 'Too many redirects');
      const location = res.headers.location;
      if (!location) throw new SafeFetchError('http', `HTTP ${res.status} without Location`);
      try {
        current = new URL(location, target.url).href;
      } catch {
        throw new SafeFetchError('scheme', 'Invalid redirect URL');
      }
    }
  } finally {
    clearTimeout(timer);
  }
};
