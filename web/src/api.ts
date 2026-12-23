import { useSyncExternalStore } from 'react';

export type Session = { token: string; user: { id: number; name: string; role: 'fan' | 'admin' } };
const KEY = 'krikbuzz-session';

// Storage can be blocked or hold something old. Then the fan is simply logged out, or logged in until the page closes.
function saved(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY)!);
    return s?.token && s.user?.name ? s : null;
  } catch {
    return null;
  }
}
let session = saved();
const listeners = new Set<() => void>();

export const getSession = () => session;
export function setSession(s: Session | null) {
  session = s;
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch { /* see above */ }
  listeners.forEach((tell) => tell());
}
export const useSession = () => useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, getSession);

export class ApiError extends Error {
  /** 0 when the server could not be reached. */
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** GET, or POST when there is a body. The error message is always safe to show. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const token = session?.token;
  let res: Response;
  try {
    res = await fetch(new URL(`/api${path}`, location.origin), {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your network and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data as T;
  if (res.status === 401 && token && session?.token === token) setSession(null); // the login ran out
  throw new ApiError(res.status, data.error ?? 'Something went wrong. Try again.');
}
