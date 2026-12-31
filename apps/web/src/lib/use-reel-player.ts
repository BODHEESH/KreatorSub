'use client';
import Hls from 'hls.js/light';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { api, ApiError } from './api';

export type PlayerState = 'idle' | 'loading' | 'ready' | 'error' | 'denied';
interface Grant {
  manifestUrl: string;
  expiresAt: string;
}
const MAX_RETRIES = 3;

/** Weak devices and data-saver get no preloading. */
export function mayPreload() {
  const n = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  return (
    !n.connection?.saveData && !/2g/.test(n.connection?.effectiveType ?? '') && (n.deviceMemory ?? 8) > 2
  );
}

/**
 * Owns one <video>. `load` attaches the stream, and turning it off releases every buffer, request and
 * listener. `active` decides whether it plays and how far ahead it buffers.
 */
export function useReelPlayer(
  ref: RefObject<HTMLVideoElement | null>,
  videoId: string,
  opts: { load: boolean; active: boolean; autoplay: boolean; onStart?: () => void },
) {
  const { load, active, autoplay } = opts;
  const [state, setState] = useState<PlayerState>('idle');
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onStart = useRef(opts.onStart);
  useEffect(() => void (onStart.current = opts.onStart));
  const hls = useRef<Hls | null>(null);
  const wanted = useRef(false); // the person (or autoplay) wants it playing
  const activeAt = useRef(0);
  const sent = useRef(new Set<string>());

  const report = useCallback(
    (kind: 'START' | 'COMPLETE' | 'REBUFFER' | 'ERROR', valueMs?: number) => {
      if (kind !== 'REBUFFER' && sent.current.has(kind)) return;
      sent.current.add(kind);
      void api(`/videos/${videoId}/events`, { body: { kind, valueMs } }).catch(() => {});
    },
    [videoId],
  );

  useEffect(() => {
    const video = ref.current;
    if (!load || !video) return;
    const abort = new AbortController();
    let retries = 0;
    let renew: ReturnType<typeof setTimeout>;
    let retryTimer: ReturnType<typeof setTimeout>;
    setState('loading');

    const authorize = async () => {
      const g = await api<Grant>(`/videos/${videoId}/playback`, { signal: abort.signal });
      clearTimeout(renew);
      // Access lasts minutes. Refresh the cookie before it runs out so long sessions keep playing.
      renew = setTimeout(
        () => void authorize().catch(() => {}),
        Math.max(10_000, new Date(g.expiresAt).getTime() - Date.now() - 60_000),
      );
      return g;
    };
    const fail = (e: unknown) => {
      if (abort.signal.aborted) return;
      const denied = e instanceof ApiError && (e.status === 401 || e.status === 403);
      if (!denied) report('ERROR');
      setState(denied ? 'denied' : 'error');
    };

    void (async () => {
      try {
        const { manifestUrl } = await authorize();
        if (abort.signal.aborted) return;
        if (Hls.isSupported()) {
          const h = new Hls({
            maxBufferLength: 6, // raised once this reel is on screen
            maxMaxBufferLength: 30,
            backBufferLength: 10,
            capLevelToPlayerSize: true,
            xhrSetup: (xhr) => void (xhr.withCredentials = true),
          });
          hls.current = h;
          h.on(Hls.Events.MANIFEST_PARSED, () => setState('ready'));
          h.on(Hls.Events.FRAG_BUFFERED, () => void (retries = 0));
          h.on(Hls.Events.ERROR, (_, d) => {
            if (!d.fatal) return;
            if (retries++ >= MAX_RETRIES) return (h.destroy(), fail(d.error));
            const status = d.response?.code;
            if (d.type === Hls.ErrorTypes.MEDIA_ERROR) return h.recoverMediaError();
            if (d.type !== Hls.ErrorTypes.NETWORK_ERROR) return (h.destroy(), fail(d.error));
            if (h.levels.length > 1) h.nextLevel = 0; // come back on the lightest quality
            retryTimer = setTimeout(
              async () => {
                try {
                  if (status === 401 || status === 403) await authorize();
                  if (h.levels.length) h.startLoad();
                  else h.loadSource(manifestUrl);
                } catch (e) {
                  fail(e);
                }
              },
              600 * 2 ** retries,
            );
          });
          h.loadSource(manifestUrl);
          h.attachMedia(video);
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = manifestUrl; // Safari on iPhone plays HLS itself
          video.addEventListener('loadedmetadata', () => setState('ready'), {
            signal: abort.signal,
            once: true,
          });
          video.addEventListener('error', () => fail(video.error), { signal: abort.signal, once: true });
        } else fail(new Error('unsupported'));
      } catch (e) {
        fail(e);
      }
    })();

    return () => {
      abort.abort();
      clearTimeout(renew);
      clearTimeout(retryTimer);
      hls.current?.destroy();
      hls.current = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      setState('idle');
      setPlaying(false);
      setBuffering(false);
    };
  }, [load, videoId, attempt, ref, report]);

  // Play only while this reel is on screen.
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    if (!active) {
      wanted.current = false;
      video.pause();
      if (video.readyState) video.currentTime = 0;
      return;
    }
    activeAt.current = performance.now();
    sent.current.clear();
    wanted.current = autoplay;
  }, [active, autoplay, ref, attempt]);
  useEffect(() => {
    const video = ref.current;
    if (!video || !active || state !== 'ready') return;
    if (hls.current) hls.current.config.maxBufferLength = 20;
    if (wanted.current) void video.play().catch(() => (wanted.current = false));
  }, [active, state, ref]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    const controller = new AbortController();
    const on = (name: string, fn: () => void) =>
      video.addEventListener(name, fn, { signal: controller.signal });
    let last = 0;
    on('playing', () => {
      setPlaying(true);
      setBuffering(false);
      onStart.current?.();
      report('START', Math.min(600_000, Math.round(performance.now() - activeAt.current)));
    });
    on('pause', () => setPlaying(false));
    on('waiting', () => {
      setBuffering(true);
      // Every loop back to the start waits for a moment. That is not a stall.
      if (sent.current.has('START') && video.currentTime > 0.5) report('REBUFFER');
    });
    on('timeupdate', () => {
      if (video.currentTime < last - 1 && last > video.duration * 0.8) report('COMPLETE'); // looped
      last = video.currentTime;
    });
    const onHide = () => {
      if (document.hidden) video.pause();
      else if (wanted.current) void video.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', onHide, { signal: controller.signal });
    return () => controller.abort();
  }, [ref, report]);

  const toggle = useCallback(() => {
    const video = ref.current;
    if (!video) return;
    wanted.current = video.paused;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  }, [ref]);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  return { state, playing, buffering, toggle, retry };
}
