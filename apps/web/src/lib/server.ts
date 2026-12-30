import 'server-only';

/** Public data for page titles and previews. Never sends the visitor's cookies. */
export async function publicGet<T>(path: string): Promise<T | null> {
  const res = await fetch(`${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000'}/api/v1${path}`, {
    next: { revalidate: 60 },
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
  return res?.ok ? ((await res.json()) as T) : null;
}
