'use client';
import { formatInr, type Reel } from '@kreator/contracts';
import {
  BadgeCheck,
  Bookmark,
  Heart,
  Lock,
  MessageCircle,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Send,
  Star,
  Volume2,
  VolumeX,
} from 'lucide-react';
import Link from 'next/link';
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { count } from '@/lib/api';
import { useUi } from '@/lib/store';
import { useReelPlayer } from '@/lib/use-reel-player';
import { CommentsSheet, ReportSheet, SubscribeSheet } from './sheets';
import { shareReel, useSocial } from './social';
import { Avatar, Button, Sheet } from './ui';

function RailButton({
  label,
  text,
  onClick,
  children,
  pressed,
}: {
  label: string;
  text?: string;
  onClick: () => void;
  children: ReactNode;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      className="flex min-h-11 w-12 flex-col items-center justify-center gap-1 transition-transform active:scale-90"
    >
      {children}
      {text && <span className="text-xs font-semibold">{text}</span>}
    </button>
  );
}

export const ReelView = memo(function ReelView({
  reel,
  active,
  preload,
  onStart,
}: {
  reel: Reel;
  active: boolean;
  preload: boolean;
  onStart?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const { muted, setMuted, say } = useUi();
  const social = useSocial();
  const [sheet, setSheet] = useState<'comments' | 'subscribe' | 'more' | 'report' | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [flash, setFlash] = useState<{ id: number; kind: 'play' | 'pause' | 'heart' } | null>(null);
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(matchMedia('(prefers-reduced-motion: reduce)').matches), []);
  const tapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const { state, playing, buffering, toggle, retry } = useReelPlayer(video, reel.id, {
    load: !reel.locked && (active || preload),
    active: active && !reel.locked,
    autoplay: !reduced,
    onStart,
  });
  const c = reel.creator;

  const tap = () => {
    // One tap pauses. A second quick tap likes instead.
    if (tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = undefined;
      setFlash({ id: Date.now(), kind: 'heart' });
      return social.like(reel, true);
    }
    tapTimer.current = setTimeout(() => {
      tapTimer.current = undefined;
      if (reel.locked) return;
      setFlash({ id: Date.now(), kind: playing ? 'pause' : 'play' });
      toggle();
    }, 230);
  };
  useEffect(() => () => clearTimeout(tapTimer.current), []);

  useEffect(() => {
    if (!active) return void setExpanded(false);
    const onKey = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target as HTMLElement).closest('input, textarea, select, dialog, button, a')
      )
        return;
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'm') setMuted(!muted);
      else if (e.key === 'l') social.like(reel);
      else if (e.key === 'c') setSheet('comments');
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [active, muted, reel, setMuted, social, toggle]);

  const close = () => setSheet(null);
  return (
    <article
      aria-label={`Reel by ${c.displayName}`}
      data-active={active}
      data-state={state}
      className="relative flex h-full items-center justify-center md:gap-4"
    >
      {/* The stage: full screen on phones, a tall 9:16 frame on larger screens. */}
      <div className="relative h-full w-full overflow-hidden bg-raised md:aspect-[9/16] md:h-[calc(100dvh-4rem)] md:w-auto md:rounded-md">
        {reel.posterUrl && (
          <img src={reel.posterUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        )}
        {!reel.locked && (
          <video
            ref={video}
            loop
            playsInline
            muted={muted}
            preload="none"
            aria-label={reel.caption || 'Reel'}
            onTimeUpdate={(e) =>
              bar.current &&
              (bar.current.style.transform = `scaleX(${e.currentTarget.currentTime / (e.currentTarget.duration || 1)})`)
            }
            className={`absolute inset-0 h-full w-full object-cover ${state === 'ready' ? '' : 'invisible'}`}
          />
        )}
        <button
          type="button"
          aria-label={reel.locked ? 'Premium reel' : playing ? 'Pause' : 'Play'}
          onClick={tap}
          className="absolute inset-0 touch-manipulation focus-visible:-outline-offset-4"
        />

        {flash && (
          <span
            key={flash.id}
            aria-hidden
            className="pop pointer-events-none absolute inset-0 grid place-items-center"
          >
            {flash.kind === 'heart' ? (
              <Heart size={110} className="fill-heart text-heart" />
            ) : (
              <span className="grid h-20 w-20 place-items-center rounded-full bg-black/50">
                {flash.kind === 'play' ? (
                  <Play size={36} className="fill-white" />
                ) : (
                  <Pause size={36} className="fill-white" />
                )}
              </span>
            )}
          </span>
        )}
        {active &&
          !reel.locked &&
          state !== 'error' &&
          state !== 'denied' &&
          (state !== 'ready' || buffering) && (
            <span
              role="status"
              aria-label="Loading video"
              className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-10 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-2 border-white/30 border-t-white"
            />
          )}
        {active && reduced && state === 'ready' && !playing && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1/2 grid h-20 w-20 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/50"
          >
            <Play size={36} className="fill-white" />
          </span>
        )}
        {(state === 'error' || state === 'denied') && (
          <div
            role="alert"
            className="absolute inset-0 grid place-content-center justify-items-center gap-4 bg-black/70 px-10 text-center"
          >
            <p className="font-semibold">
              {state === 'denied'
                ? 'You no longer have access to this reel.'
                : 'This reel could not play. Check your connection.'}
            </p>
            <Button tone="quiet" onClick={retry}>
              <RotateCcw size={16} /> Try again
            </Button>
          </div>
        )}
        {reel.locked && (
          <div className="pointer-events-none absolute inset-0 grid place-content-center justify-items-center gap-4 bg-black/40 px-10 text-center [&>button]:pointer-events-auto">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-black/60">
              <Lock size={28} />
            </span>
            <p className="over-video text-lg font-semibold">This reel is for {c.displayName}’s subscribers</p>
            <Button tone="gold" className="relative px-6" onClick={() => setSheet('subscribe')}>
              {c.fromPaise ? `Subscribe from ${formatInr(c.fromPaise)} a month` : 'Subscribe'}
            </Button>
          </div>
        )}

        {!reel.locked && (
          <button
            type="button"
            aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
            onClick={() => setMuted(!muted)}
            className="absolute right-3 top-[calc(3.5rem+env(safe-area-inset-top))] grid h-11 w-11 place-items-center md:top-3"
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-black/55">
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </span>
          </button>
        )}

        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-black/70 to-transparent"
        />
        <div className="over-video pointer-events-none absolute inset-x-0 bottom-0 space-y-2.5 p-4 pr-16 text-sm md:pr-4 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">
          <div className="flex items-center gap-2.5">
            <Link href={`/c/${c.slug}`} className="flex min-h-11 min-w-0 items-center gap-2.5">
              <Avatar src={c.avatarUrl} name={c.displayName} size={34} />
              <span className="truncate font-semibold">{c.slug}</span>
              {c.verified && (
                <BadgeCheck size={15} aria-label="Verified" className="shrink-0 fill-marigold text-black" />
              )}
            </Link>
            {!c.isMe && (
              <button
                type="button"
                onClick={() => social.follow(c)}
                className="h-8 shrink-0 rounded-lg border border-white/60 px-3 font-semibold hover:bg-white/10"
              >
                {c.following ? 'Following' : 'Follow'}
              </button>
            )}
          </div>
          {reel.caption && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              className={`block w-full text-left ${expanded ? 'max-h-40 overflow-y-auto whitespace-pre-wrap' : 'truncate'}`}
            >
              {reel.caption}
            </button>
          )}
          <p className="flex items-center gap-1.5 text-xs">
            {reel.premium ? (
              <>
                <Star size={13} className="fill-marigold text-marigold" /> Subscribers only
              </>
            ) : (
              <>
                <Volume2 size={13} /> Original audio by {c.displayName}
              </>
            )}
          </p>
        </div>
        {!reel.locked && (
          <div aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-white/25">
            <div ref={bar} className="h-full origin-left scale-x-0 bg-white" />
          </div>
        )}
      </div>

      {/* Actions: over the video on phones, beside it on larger screens. */}
      <div className="over-video absolute bottom-5 right-1.5 flex flex-col items-center gap-3 md:static md:self-end md:pb-10">
        <RailButton
          label={reel.liked ? 'Unlike' : 'Like'}
          pressed={reel.liked}
          text={count(reel.likes)}
          onClick={() => social.like(reel)}
        >
          <Heart size={28} className={reel.liked ? 'fill-heart text-heart' : ''} />
        </RailButton>
        <RailButton label="Comments" text={count(reel.comments)} onClick={() => setSheet('comments')}>
          <MessageCircle size={28} className="-scale-x-100" />
        </RailButton>
        <RailButton label="Share" onClick={() => void shareReel(reel.id, say)}>
          <Send size={26} />
        </RailButton>
        {!c.isMe && c.fromPaise !== null && (
          <RailButton
            label={c.subscribed ? `Subscribed to ${c.displayName}` : `Subscribe to ${c.displayName}`}
            text={c.subscribed ? 'Joined' : 'Join'}
            onClick={() =>
              c.subscribed ? say(`You are subscribed to ${c.displayName}`) : setSheet('subscribe')
            }
          >
            <Star size={28} className={c.subscribed ? 'fill-marigold text-marigold' : 'text-marigold'} />
          </RailButton>
        )}
        <RailButton
          label={reel.saved ? 'Remove from saved' : 'Save'}
          pressed={reel.saved}
          onClick={() => social.save(reel)}
        >
          <Bookmark size={27} className={reel.saved ? 'fill-white' : ''} />
        </RailButton>
        <RailButton label="More" onClick={() => setSheet('more')}>
          <MoreHorizontal size={26} />
        </RailButton>
        <Link
          href={`/c/${c.slug}`}
          aria-label={`${c.displayName}’s page`}
          className="mt-1 overflow-hidden rounded-md border-2 border-white"
        >
          <Avatar src={c.avatarUrl} name={c.displayName} size={24} />
        </Link>
      </div>

      {sheet === 'comments' && <CommentsSheet reel={reel} onClose={close} />}
      {sheet === 'subscribe' && <SubscribeSheet creator={c} onClose={close} />}
      {sheet === 'report' && <ReportSheet targetType="VIDEO" targetId={reel.id} onClose={close} />}
      {sheet === 'more' && (
        <Sheet title="Options" onClose={close}>
          <div className="grid p-2 [&>*]:min-h-12 [&>*]:rounded-lg [&>*]:px-4 [&>*]:text-left hover:[&>*]:bg-white/5">
            <button type="button" className="font-semibold text-heart" onClick={() => setSheet('report')}>
              Report
            </button>
            <button type="button" onClick={() => (void shareReel(reel.id, say), close())}>
              Copy link
            </button>
            <Link href={`/c/${c.slug}`} className="flex items-center">
              Go to {c.displayName}’s page
            </Link>
          </div>
        </Sheet>
      )}
    </article>
  );
});
