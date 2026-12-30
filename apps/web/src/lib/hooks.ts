'use client';
import type { Me } from '@kreator/contracts';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api, errorText } from './api';
import { useUi } from './store';

export function useMe() {
  const q = useQuery({
    queryKey: ['me'],
    queryFn: () => api<{ user: Me | null }>('/auth/me'),
    staleTime: 60_000,
  });
  return { me: q.data?.user ?? null, loading: q.isPending, error: q.error, refetch: q.refetch };
}
export function useGet<T>(path: string, enabled = true, refetchInterval?: number | false) {
  return useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    enabled,
    refetchInterval,
  });
}
/** Run an action, say what happened, and refresh whatever it touched. */
export function useAction<A = void>(
  run: (a: A) => Promise<unknown>,
  opts: { done?: string; refresh?: QueryKey[]; after?: () => void } = {},
) {
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  return useMutation({
    mutationFn: run,
    onSuccess: async () => {
      if (opts.done) say(opts.done);
      await Promise.all((opts.refresh ?? []).map((queryKey) => client.invalidateQueries({ queryKey })));
      opts.after?.();
    },
    onError: (e) => say(errorText(e)),
  });
}
