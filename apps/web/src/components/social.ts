'use client';
import type { CreatorCard, Page, Reel } from '@kreator/contracts';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api, errorText } from '@/lib/api';
import { useMe } from '@/lib/hooks';
import { useUi } from '@/lib/store';

/** Like, save and follow: update every feed on screen at once, then undo if the server refuses. */
export function useSocial() {
  const client = useQueryClient();
  const { me } = useMe();
  const { say, askLogin } = useUi();

  const patch = (fn: (r: Reel) => Reel) =>
    client.setQueriesData<InfiniteData<Page<Reel>>>(
      { queryKey: ['reels'] },
      (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map(fn) })) },
    );
  const toggle = async (path: string, on: boolean, apply: (on: boolean) => void) => {
    apply(on);
    try {
      await api(path, { method: on ? 'PUT' : 'DELETE' });
    } catch (e) {
      apply(!on);
      say(errorText(e));
    }
  };
  const need = (why: string) => (me ? false : (askLogin(why), true));

  return {
    like: (r: Reel, on = !r.liked) => {
      if (need('Log in to like reels.') || on === r.liked) return;
      if (r.locked) return say('Subscribe to like this reel');
      void toggle(`/videos/${r.id}/like`, on, (v) =>
        patch((x) => (x.id === r.id ? { ...x, liked: v, likes: x.likes + (v ? 1 : -1) } : x)),
      );
    },
    save: (r: Reel) => {
      if (need('Log in to save reels for later.')) return;
      void toggle(`/videos/${r.id}/save`, !r.saved, (v) =>
        patch((x) => (x.id === r.id ? { ...x, saved: v } : x)),
      );
      say(r.saved ? 'Removed from saved' : 'Saved');
    },
    follow: (c: CreatorCard) => {
      if (need(`Log in to follow ${c.displayName}.`)) return;
      void toggle(`/creators/${c.id}/follow`, !c.following, (v) => {
        patch((x) => (x.creator.id === c.id ? { ...x, creator: { ...x.creator, following: v } } : x));
        client.setQueriesData<CreatorCard>(
          { queryKey: [`/creators/${c.slug}`] },
          (d) => d && { ...d, following: v },
        );
      });
    },
  };
}

export async function shareReel(id: string, say: (t: string) => void) {
  const url = `${location.origin}/reels/${id}`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ url });
    else {
      await navigator.clipboard.writeText(url);
      say('Link copied');
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError') say(`Copy this link: ${url}`);
  }
}
