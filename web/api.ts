import type { DashboardState } from '../shared/types';

/** Full dashboard snapshot, or 'unauthorized' when the session is missing or expired. */
export async function fetchState(): Promise<DashboardState | 'unauthorized'> {
  const res = await fetch('/api/state', { headers: { accept: 'application/json' } });
  if (res.status === 401) return 'unauthorized';
  if (!res.ok) throw new Error(`GET /api/state: HTTP ${res.status}`);
  return (await res.json()) as DashboardState;
}

export type LoginResult = 'ok' | 'invalid' | 'rate-limited' | 'unreachable';

export async function login(password: string, shared: boolean): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password, shared }),
    });
  } catch {
    return 'unreachable';
  }
  if (res.ok) return 'ok';
  if (res.status === 401) return 'invalid';
  if (res.status === 429) return 'rate-limited';
  return 'unreachable';
}

/** Ends this session, or every session when `everywhere`. Throws if the server did not confirm. */
export async function logout(everywhere: boolean): Promise<void> {
  const res = await fetch(everywhere ? '/api/logout-all' : '/api/logout', { method: 'POST' });
  // 401: the session was already gone, which is the outcome we wanted.
  if (!res.ok && res.status !== 401) throw new Error(`logout: HTTP ${res.status}`);
}
