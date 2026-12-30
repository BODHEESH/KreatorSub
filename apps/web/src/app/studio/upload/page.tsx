'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Button, ButtonLink, Heading, Pick } from '@/components/ui';
import { errorText } from '@/lib/api';
import { parseCaptions, uploadVideo } from '@/lib/upload';

interface Item {
  id: string;
  file: File;
  caption: string;
  visibility: 'PUBLIC' | 'PREMIUM';
  state: 'ready' | 'uploading' | 'done' | 'failed';
  progress: number;
  error?: string;
}

export default function Upload() {
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const abort = useRef(new AbortController());
  const client = useQueryClient();
  const change = (id: string, next: Partial<Item>) =>
    setItems((all) => all.map((i) => (i.id === id ? { ...i, ...next } : i)));
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [busy]);
  useEffect(() => {
    abort.current = new AbortController();
    const a = abort.current;
    return () => a.abort();
  }, []);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    const sheet = files.find((f) => /\.csv$/i.test(f.name));
    const captions = sheet ? parseCaptions(await sheet.text()) : null;
    const videos = files
      .filter((f) => f !== sheet)
      .map((file): Item => ({
        id: crypto.randomUUID(),
        file,
        caption: '',
        visibility: 'PUBLIC',
        state: 'ready',
        progress: 0,
      }));
    setItems((all) =>
      [...all, ...videos].map((i) =>
        i.state === 'ready' ? { ...i, ...captions?.get(i.file.name.toLowerCase()) } : i,
      ),
    );
  }
  async function start() {
    setBusy(true);
    for (const i of items.filter((x) => x.state === 'ready' || x.state === 'failed')) {
      change(i.id, { state: 'uploading', error: undefined });
      try {
        await uploadVideo(i, (progress) => change(i.id, { progress }), abort.current.signal);
        change(i.id, { state: 'done', progress: 1 });
      } catch (e) {
        if (abort.current.signal.aborted) return;
        change(i.id, { state: 'failed', error: errorText(e) });
      }
    }
    setBusy(false);
    await client.invalidateQueries({ queryKey: ['/videos?limit=50'] });
  }
  const waiting = items.filter((i) => i.state === 'ready' || i.state === 'failed').length;
  return (
    <div className="max-w-2xl">
      <Heading title="Upload" />
      <label className="block cursor-pointer rounded-xl border-2 border-dashed border-line px-6 py-10 text-center focus-within:border-marigold hover:border-dim">
        <span className="text-lg font-semibold">Choose videos</span>
        <span className="mt-2 block text-sm text-dim">
          MP4 or MOV, portrait 9:16, 10 seconds to 3 minutes, up to 1080×1920 and 250 MB each.
        </span>
        <span className="mt-1 block text-sm text-dim">
          Uploading a batch? Add a CSV with file name, caption, and public or premium.
        </span>
        <input
          type="file"
          multiple
          accept="video/mp4,video/quicktime,.csv"
          className="sr-only"
          onChange={(e) => void choose(e)}
        />
      </label>
      <ul className="mt-6 space-y-6">
        {items.map((i) => (
          <li key={i.id} className="border-t border-line pt-5">
            <div className="mb-3 flex items-center justify-between gap-4">
              <p className="min-w-0 truncate font-semibold">{i.file.name}</p>
              {i.state === 'ready' && (
                <button
                  type="button"
                  className="min-h-10 text-sm font-semibold text-dim hover:text-white"
                  onClick={() => setItems(items.filter((x) => x.id !== i.id))}
                >
                  Remove
                </button>
              )}
            </div>
            {i.state === 'done' ? (
              <p className="text-sm text-ok">Uploaded. We are processing it now.</p>
            ) : (
              <div className="space-y-3">
                <textarea
                  aria-label={`Caption for ${i.file.name}`}
                  placeholder="Write a caption"
                  rows={2}
                  maxLength={2200}
                  value={i.caption}
                  disabled={i.state === 'uploading'}
                  onChange={(e) => change(i.id, { caption: e.target.value })}
                />
                <Pick
                  label="Who can watch"
                  value={i.visibility}
                  options={[
                    ['PUBLIC', 'Everyone'],
                    ['PREMIUM', 'Subscribers only'],
                  ]}
                  onChange={(v) => change(i.id, { visibility: v as Item['visibility'] })}
                />
                {i.state === 'uploading' && (
                  <div
                    role="progressbar"
                    aria-label="Upload progress"
                    aria-valuenow={Math.round(i.progress * 100)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-1.5 overflow-hidden rounded-full bg-raised2"
                  >
                    <div className="h-full bg-marigold" style={{ width: `${i.progress * 100}%` }} />
                  </div>
                )}
                {i.error && (
                  <p role="alert" className="text-sm text-heart">
                    {i.error} Upload again to carry on from where it stopped.
                  </p>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-6 flex gap-3">
        {waiting > 0 && (
          <Button tone="gold" busy={busy} onClick={() => void start()}>
            {busy ? 'Uploading…' : waiting === 1 ? 'Upload video' : `Upload ${waiting} videos`}
          </Button>
        )}
        {items.some((i) => i.state === 'done') && (
          <ButtonLink tone="quiet" href="/studio/library">
            See your videos
          </ButtonLink>
        )}
      </div>
    </div>
  );
}
