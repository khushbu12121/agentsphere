export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

const KEY = 'agentsphere.session';
export interface Session {
  accessToken: string;
  refreshToken: string;
}

export const session = {
  get(): Session | null {
    if (typeof window === 'undefined') return null;
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  set(s: Session) {
    localStorage.setItem(KEY, JSON.stringify(s));
  },
  clear() {
    localStorage.removeItem(KEY);
  },
};

let refreshing: Promise<boolean> | null = null;
async function refresh(): Promise<boolean> {
  const s = session.get();
  if (!s?.refreshToken) return false;
  refreshing ??= fetch(`${API_URL}/auth/refresh`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken: s.refreshToken }),
  })
    .then(async (r) => {
      if (!r.ok) return false;
      const { data } = await r.json();
      session.set({ accessToken: data.accessToken, refreshToken: data.refreshToken });
      return true;
    })
    .catch(() => false)
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

type Opts = Omit<RequestInit, 'body'> & { body?: unknown; raw?: boolean };

/** Fetch wrapper: JSON in/out, bearer token, one transparent refresh on 401, typed errors. */
export async function apiFetch<T = any>(path: string, opts: Opts = {}, retried = false): Promise<{ data: T; meta?: any }> {
  const s = session.get();
  const isForm = typeof FormData !== 'undefined' && opts.body instanceof FormData;
  const headers: Record<string, string> = { ...(opts.headers as Record<string, string>) };
  if (!isForm && opts.body !== undefined) headers['content-type'] = 'application/json';
  if (s?.accessToken) headers.authorization = `Bearer ${s.accessToken}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...opts, headers, body: isForm ? (opts.body as FormData) : opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Cannot reach the AgentSphere API. Is the backend running?');
  }
  if (res.status === 401 && !retried && s?.refreshToken && !path.startsWith('/auth/')) {
    if (await refresh()) return apiFetch<T>(path, opts, true);
    session.clear();
    if (typeof window !== 'undefined') window.location.href = '/login';
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = body?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'ERROR', e.message ?? `Request failed (${res.status})`, e.details);
  }
  return body;
}

export const api = {
  get: <T = any>(p: string) => apiFetch<T>(p).then((r) => r.data),
  getWithMeta: <T = any>(p: string) => apiFetch<T>(p),
  post: <T = any>(p: string, body?: unknown, headers?: Record<string, string>) => apiFetch<T>(p, { method: 'POST', body, headers }).then((r) => r.data),
  patch: <T = any>(p: string, body?: unknown) => apiFetch<T>(p, { method: 'PATCH', body }).then((r) => r.data),
  put: <T = any>(p: string, body?: unknown) => apiFetch<T>(p, { method: 'PUT', body }).then((r) => r.data),
  del: <T = any>(p: string) => apiFetch<T>(p, { method: 'DELETE' }).then((r) => r.data),
};

export function errorMessage(e: unknown) {
  if (e instanceof ApiError) {
    if (Array.isArray(e.details) && e.details.length) return `${e.message}: ${(e.details as any[]).map((d) => `${d.path || 'field'} ${d.message}`).join(', ')}`;
    return e.message;
  }
  return (e as Error)?.message ?? 'Something went wrong';
}
