'use client';
import type { Page } from '@kreator/contracts';
import { useState } from 'react';
import { ApiForm, str } from '@/components/form';
import { Area, Button, ButtonLink, Empty, Heading, Loaded, Pick, Sheet, Status } from '@/components/ui';
import { api, count, day } from '@/lib/api';
import { useAction, useGet } from '@/lib/hooks';

interface Video {
  id: string;
  caption: string;
  visibility: 'PUBLIC' | 'PREMIUM';
  state: string;
  moderation: string;
  moderationReason: string | null;
  failureReason: string | null;
  durationSec: number;
  renditions: string[];
  posterUrl: string | null;
  likes: number;
  comments: number;
  views: number;
  createdAt: string;
  appeal: string | null;
}
const KEY = '/videos?limit=50';

function describe(v: Video): [string, string] {
  if (v.state === 'UPLOADING') return ['UPLOADING', 'Upload not finished'];
  if (v.state === 'PROCESSING') return ['PROCESSING', 'Processing'];
  if (v.state === 'FAILED') return ['FAILED', 'Could not be processed'];
  if (v.moderation === 'REJECTED') return ['REJECTED', 'Not approved'];
  if (v.moderation === 'PENDING') return ['PENDING', 'Waiting for review'];
  return v.state === 'PUBLISHED' ? ['PUBLISHED', 'Live'] : ['READY', 'Approved, not published'];
}

export default function Library() {
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'delete' | 'appeal'; v: Video } | null>(null);
  const [poll, setPoll] = useState(true);
  const q = useGet<Page<Video>>(KEY, true, poll ? 3000 : false);
  const moving = q.data?.items.some((v) => v.state === 'PROCESSING') ?? true;
  if (moving !== poll) setPoll(moving);
  const close = () => setDialog(null);
  const opts = { refresh: [[KEY]], after: close };
  const publish = useAction(
    (v: Video) =>
      api(`/videos/${v.id}/${v.state === 'PUBLISHED' ? 'unpublish' : 'publish'}`, { method: 'POST' }),
    opts,
  );
  const save = useAction(
    (b: { id: string; caption: string; visibility: string }) =>
      api(`/videos/${b.id}`, { method: 'PATCH', body: { caption: b.caption, visibility: b.visibility } }),
    { ...opts, done: 'Changes saved' },
  );
  const remove = useAction((id: string) => api(`/videos/${id}`, { method: 'DELETE' }), {
    ...opts,
    done: 'Video deleted',
  });
  return (
    <>
      <Heading title="Videos">
        <ButtonLink tone="gold" href="/studio/upload">
          Upload a reel
        </ButtonLink>
      </Heading>
      <Loaded q={q}>
        {({ items }) =>
          !items.length ? (
            <Empty title="No videos yet">Upload your first reel to get started.</Empty>
          ) : (
            <ul className="space-y-6">
              {items.map((v) => {
                const [tone, text] = describe(v);
                return (
                  <li key={v.id} data-video={v.id} className="flex gap-4 border-b border-line pb-6">
                    <div className="h-36 w-20 shrink-0 overflow-hidden rounded-md bg-raised">
                      {v.posterUrl && <img src={v.posterUrl} alt="" className="h-full w-full object-cover" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2 font-semibold">{v.caption || 'No caption'}</p>
                      <p className="mt-1">
                        <Status value={tone} label={text} />
                      </p>
                      {(v.failureReason || (v.moderation === 'REJECTED' && v.moderationReason)) && (
                        <p className="mt-1 text-sm">{v.failureReason ?? `Reason: ${v.moderationReason}`}</p>
                      )}
                      <p className="mt-1 text-sm text-dim">
                        {v.visibility === 'PREMIUM' ? 'Subscribers only' : 'Everyone'}
                        {v.durationSec > 0 && `, ${v.durationSec} seconds, ${v.renditions.join(' ')}`}
                      </p>
                      <p className="text-sm text-dim">
                        {count(v.views)} views, {count(v.likes)} likes, {count(v.comments)} comments. Added{' '}
                        {day(v.createdAt)}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(v.state === 'READY' || v.state === 'PUBLISHED') && v.moderation !== 'REJECTED' && (
                          <Button
                            tone="quiet"
                            busy={publish.isPending && publish.variables?.id === v.id}
                            onClick={() => publish.mutate(v)}
                          >
                            {v.state === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                          </Button>
                        )}
                        <Button tone="quiet" onClick={() => setDialog({ kind: 'edit', v })}>
                          Edit
                        </Button>
                        {v.moderation === 'REJECTED' &&
                          (v.appeal === 'OPEN' ? (
                            <p className="self-center text-sm text-dim">Appeal sent</p>
                          ) : (
                            <Button tone="quiet" onClick={() => setDialog({ kind: 'appeal', v })}>
                              Appeal
                            </Button>
                          ))}
                        <Button tone="danger" onClick={() => setDialog({ kind: 'delete', v })}>
                          Delete
                        </Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )
        }
      </Loaded>
      {dialog?.kind === 'edit' && (
        <Sheet title="Edit video" onClose={close}>
          <div className="p-5">
            <ApiForm
              button="Save changes"
              submit={(d) =>
                save.mutateAsync({
                  id: dialog.v.id,
                  caption: str(d, 'caption'),
                  visibility: str(d, 'visibility'),
                })
              }
            >
              {() => (
                <>
                  <Area
                    label="Caption"
                    name="caption"
                    defaultValue={dialog.v.caption}
                    maxLength={2200}
                    hint="Changing the caption of a live video sends it back for review"
                  />
                  <Pick
                    label="Who can watch"
                    name="visibility"
                    value={dialog.v.visibility}
                    options={[
                      ['PUBLIC', 'Everyone'],
                      ['PREMIUM', 'Subscribers only'],
                    ]}
                  />
                </>
              )}
            </ApiForm>
          </div>
        </Sheet>
      )}
      {dialog?.kind === 'appeal' && (
        <Sheet title="Appeal this decision" onClose={close}>
          <div className="p-5">
            <ApiForm
              button="Send appeal"
              submit={async (d) => {
                await api(`/videos/${dialog.v.id}/appeal`, { body: { message: str(d, 'message') } });
                await q.refetch();
                close();
              }}
            >
              {(e) => (
                <Area
                  label="Why should this video be approved?"
                  name="message"
                  maxLength={1000}
                  error={e.message}
                />
              )}
            </ApiForm>
          </div>
        </Sheet>
      )}
      {dialog?.kind === 'delete' && (
        <Sheet title="Delete video" onClose={close}>
          <div className="space-y-4 p-5">
            <p>This removes the video for everyone. You cannot undo it.</p>
            <Button
              tone="danger"
              className="w-full"
              busy={remove.isPending}
              onClick={() => remove.mutate(dialog.v.id)}
            >
              Delete video
            </Button>
            <Button tone="quiet" className="w-full" onClick={close}>
              Keep it
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}
