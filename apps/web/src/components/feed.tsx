'use client';
import type { Page, Reel } from '@kreator/contracts';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Search, WifiOff } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import { useUi } from '@/lib/store';
import { mayPreload } from '@/lib/use-reel-player';
import { ReelView } from './reel';
import { ButtonLink, Empty, Problem } from './ui';

function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    addEventListener('online', sync);
    addEventListener('offline', sync);
    return () => (removeEventListener('online', sync), removeEventListener('offline', sync));
  }, []);
  return online;
}

export function Feed({ start, creator }: { start?: string; creator?: string }) {
  const { me } = useMe();
  const askLogin = useUi((s) => s.askLogin);
  const [scope, setScope] = useState<'foryou' | 'following'>('foryou');
  const [index, setIndex] = useState(0);
  const [preload, setPreload] = useState(false);
  // The video on screen gets the whole connection first. The next ones load once it plays.
  const [started, setStarted] = useState(false);
  const onStart = useCallback(() => setStarted(true), []);
  const box = useRef<HTMLDivElement>(null);
  const online = useOnline();
  useEffect(() => setPreload(mayPreload()), []);

  const q = useInfiniteQuery({
    queryKey: ['reels', scope, start ?? '', creator ?? ''],
    queryFn: ({ pageParam, signal }) => {
      const p = new URLSearchParams({ scope });
      if (creator) p.set('creator', creator);
      if (pageParam) p.set('cursor', pageParam);
      else if (start) p.set('start', start);
      return api<Page<Reel>>(`/feed/reels?${p}`, { signal });
    },
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    staleTime: Infinity, // never reshuffle the feed under the viewer
  });
  // The opening reel of a shared link turns up again later in the feed. Show it once.
  const seen = new Set<string>();
  const reels = (q.data?.pages.flatMap((p) => p.items) ?? []).filter(
    (r) => !seen.has(r.id) && seen.add(r.id),
  );

  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries)
          if (e.isIntersecting) setIndex(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('[data-index]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [reels.length]);
  const { hasNextPage, isFetchingNextPage, fetchNextPage, isFetchNextPageError } = q;
  useEffect(() => {
    if (index >= reels.length - 3 && hasNextPage && !isFetchingNextPage && !isFetchNextPageError)
      void fetchNextPage();
  }, [index, reels.length, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  // Quick repeated presses count from where the scroll is heading, not from where it happens to be.
  const heading = useRef<{ to: number; until: number }>({ to: 0, until: 0 });
  const go = useCallback((step: number) => {
    const root = box.current;
    if (!root) return;
    const now = performance.now();
    const from =
      now < heading.current.until ? heading.current.to : Math.round(root.scrollTop / root.clientHeight);
    const to = Math.max(0, Math.min(root.querySelectorAll('[data-index]').length - 1, from + step));
    heading.current = { to, until: now + 700 };
    root.scrollTo({
      top: to * root.clientHeight,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      const step = e.key === 'ArrowDown' || e.key === 'j' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      go(step);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [go]);

  const choose = (s: typeof scope) => {
    if (s === 'following' && !me) return askLogin('Log in to see reels from creators you follow.');
    setScope(s);
    setIndex(0);
    box.current?.scrollTo({ top: 0 });
  };

  return (
    <div className="relative h-[calc(100dvh-3.25rem-env(safe-area-inset-bottom))] md:h-dvh">
      <header className="over-video pointer-events-none absolute inset-x-0 top-0 z-20 flex h-14 items-center justify-between bg-gradient-to-b from-black/50 to-transparent px-4 pt-[env(safe-area-inset-top)] md:justify-start md:bg-none md:px-6 [&>*]:pointer-events-auto">
        <h1 className="sr-only">Reels</h1>
        {!creator && !start ? (
          <div
            role="group"
            aria-label="Which reels"
            className="flex gap-5 text-lg font-bold md:flex-col md:gap-1 md:pt-14"
          >
            {(['foryou', 'following'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={scope === s}
                onClick={() => choose(s)}
                className={`min-h-11 text-left ${scope === s ? '' : 'text-white/60 hover:text-white'}`}
              >
                {s === 'foryou' ? 'Reels' : 'Following'}
              </button>
            ))}
          </div>
        ) : (
          <Link href="/" className="text-lg font-bold">
            Reels
          </Link>
        )}
        <Link href="/explore" aria-label="Search" className="grid h-11 w-11 place-items-center md:hidden">
          <Search size={24} />
        </Link>
      </header>
      {!online && (
        <p
          role="status"
          className="absolute inset-x-0 top-14 z-20 mx-auto flex w-fit items-center gap-2 rounded-full bg-raised2 px-4 py-2 text-sm"
        >
          <WifiOff size={16} /> You are offline. Videos resume when you reconnect.
        </p>
      )}

      {q.isPending ? (
        <div role="status" aria-label="Loading reels" className="flex h-full items-center justify-center">
          <div className="h-full w-full animate-pulse bg-raised md:aspect-[9/16] md:h-[calc(100dvh-4rem)] md:w-auto md:rounded-md" />
        </div>
      ) : q.error && !reels.length ? (
        <div className="grid h-full place-content-center">
          <Problem error={q.error} retry={() => void q.refetch()} />
        </div>
      ) : !reels.length ? (
        <div className="grid h-full place-content-center">
          <Empty title={scope === 'following' ? 'Nothing here yet' : 'No reels yet'}>
            {scope === 'following' ? (
              <>
                <p>Follow a few creators and their reels appear here.</p>
                <ButtonLink href="/explore">Find creators</ButtonLink>
              </>
            ) : (
              <p>New reels show up as soon as creators publish them.</p>
            )}
          </Empty>
        </div>
      ) : (
        <div
          ref={box}
          data-testid="feed"
          className="no-bar h-full snap-y snap-mandatory overflow-y-scroll overscroll-contain"
        >
          {reels.map((r, i) => (
            <section key={r.id} data-index={i} className="h-full snap-start snap-always">
              {/* Only the reels around the current one exist in the page. */}
              {Math.abs(i - index) <= 2 && (
                <ReelView
                  reel={r}
                  active={i === index}
                  preload={
                    preload && (started || !!reels[index]?.locked) && (i === index + 1 || i === index + 2)
                  }
                  onStart={onStart}
                />
              )}
            </section>
          ))}
          {isFetchNextPageError && (
            <section className="grid h-40 snap-start place-content-center">
              <Problem error={q.error} retry={() => void fetchNextPage()} />
            </section>
          )}
        </div>
      )}

      <div className="absolute right-6 top-1/2 z-20 hidden -translate-y-1/2 flex-col gap-4 lg:flex">
        <button
          type="button"
          aria-label="Previous reel"
          disabled={index === 0}
          onClick={() => go(-1)}
          className="grid h-12 w-12 place-items-center rounded-full bg-raised2 hover:bg-line disabled:opacity-30"
        >
          <ChevronUp />
        </button>
        <button
          type="button"
          aria-label="Next reel"
          disabled={index >= reels.length - 1}
          onClick={() => go(1)}
          className="grid h-12 w-12 place-items-center rounded-full bg-raised2 hover:bg-line disabled:opacity-30"
        >
          <ChevronDown />
        </button>
      </div>
    </div>
  );
}
