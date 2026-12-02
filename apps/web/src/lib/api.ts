export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: Array<{ path: string; message: string }>,
  ) {
    super(message);
  }
}

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

/** Cliente HTTP do painel. Cabeçalho X-ADC-Client é exigido pela API (proteção CSRF). */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method: init.method ?? 'GET',
    credentials: 'include',
    headers: {
      'X-ADC-Client': 'web',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    let message = `Erro ${res.status}`;
    let issues: ApiError['issues'];
    try {
      const data = await res.json();
      const m = data?.message;
      if (typeof m === 'string') message = m;
      else if (m && typeof m === 'object' && typeof m.message === 'string') message = m.message;
      issues = data?.issues ?? m?.issues;
      if (issues?.length) message = `${message}: ${issues.map((i) => i.message).join('; ')}`;
    } catch {
      /* corpo vazio */
    }
    if (res.status === 401 && typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
      window.location.href = `/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    throw new ApiError(res.status, message, issues);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const fetcher = <T,>(path: string) => api<T>(path);
