'use client';
import type { CreatorCard, Page, Reel } from '@kreator/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { BadgeCheck, Heart, Lock, Star } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { api, count } from '@/lib/api';
import { Avatar, Button, Problem, Spinner } from './ui';

export function ReelTiles({ reels }: { reels: Reel[] }) {
  return (
    <ul className="grid grid-cols-3 gap-0.5 md:gap-1 lg:grid-cols-4">
      {reels.map((r) => (
        <li key={r.id}>
          <Link
            href={`/reels/${r.id}`}
            aria-label={`${r.caption || 'Reel'}, by ${r.creator.displayName}${r.locked ? ', subscribers only' : ''}`}
            className="group relative block aspect-[9/16] overflow-hidden bg-raised"
          >
            {r.posterUrl && (
              <img
                src={r.posterUrl}
                alt=""
                loading="lazy"
                className="h-full w-full object-cover transition-opacity group-hover:opacity-75"
              />
            )}
            {r.premium && (
              <span className="over-video absolute right-2 top-2">
                {r.locked ? <Lock size={18} /> : <Star size={18} className="fill-marigold text-marigold" />}
              </span>
            )}
            <span className="over-video absolute bottom-2 left-2 flex items-center gap-1 text-sm font-semibold">
              <Heart size={15} className="fill-white" />
              {count(r.likes)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
export function ReelGrid({ path, empty }: { path: string; empty: ReactNode }) {
  const q = useInfiniteQuery({
    queryKey: ['reels', path],
    queryFn: ({ pageParam, signal }) =>
      api<Page<Reel>>(
        `${path}${path.includes('?') ? '&' : '?'}limit=20${pageParam ? `&cursor=${pageParam}` : ''}`,
        { signal },
      ),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor ?? undefined,
  });
  if (q.isPending) return <Spinner />;
  if (q.error && !q.data) return <Problem error={q.error} retry={() => void q.refetch()} />;
  const reels = q.data.pages.flatMap((p) => p.items);
  if (!reels.length) return <>{empty}</>;
  return (
    <>
      <ReelTiles reels={reels} />
      {q.hasNextPage && (
        <div className="mt-6 text-center">
          <Button tone="quiet" busy={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
    </>
  );
}
export function CreatorRow({ c }: { c: CreatorCard }) {
  return (
    <Link href={`/c/${c.slug}`} className="flex items-center gap-3 rounded-lg p-2 hover:bg-white/5">
      <Avatar src={c.avatarUrl} name={c.displayName} size={44} />
      <span className="min-w-0">
        <span className="flex items-center gap-1 font-semibold">
          {c.slug}
          {c.verified && <BadgeCheck size={15} aria-label="Verified" className="fill-marigold text-black" />}
        </span>
        <span className="block truncate text-sm text-dim">{c.displayName}</span>
      </span>
    </Link>
  );
}
