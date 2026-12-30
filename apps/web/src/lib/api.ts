export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export async function api<T = void>(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        'x-kreator-client': 'web',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'OFFLINE', 'You appear to be offline. Check your connection and try again.');
  }
  const text = await res.text();
  if (res.ok) return (text ? JSON.parse(text) : undefined) as T;
  let error: { code?: string; message?: string; fields?: Record<string, string> } = {};
  try {
    error = JSON.parse(text).error ?? {};
  } catch {
    // The API is down and the proxy answered with plain text.
  }
  throw new ApiError(
    res.status,
    error.code ?? 'UNAVAILABLE',
    error.message ?? 'The service is not responding. Try again in a moment.',
    error.fields,
  );
}

export const errorText = (e: unknown) =>
  e instanceof Error ? e.message : 'Something went wrong. Try again.';
export const count = (n: number) =>
  new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const day = (d: string | Date | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const dateTime = (d: string | Date) =>
  new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export function ago(d: string) {
  const s = Math.max(1, (Date.now() - new Date(d).getTime()) / 1000);
  for (const [unit, size] of [
    ['w', 604800],
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
  ] as const)
    if (s >= size) return `${Math.floor(s / size)}${unit}`;
  return 'now';
}
export const words = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replaceAll('_', ' ');
