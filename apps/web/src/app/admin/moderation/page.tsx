'use client';
import { useRef, useState } from 'react';
import { Decide } from '@/components/decide';
import { Button, Empty, Heading, Loaded, Sheet } from '@/components/ui';
import { dateTime, words } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useReelPlayer } from '@/lib/use-reel-player';

const KEY = '/admin/moderation';
interface Queue {
  videos: {
    id: string;
    caption: string;
    visibility: string;
    creator: string;
    durationSec: number;
    createdAt: string;
    posterUrl: string | null;
  }[];
  reports: {
    id: string;
    targetType: string;
    targetId: string;
    reason: string;
    detail: string;
    evidence: Record<string, string>;
    createdAt: string;
  }[];
  appeals: {
    id: string;
    message: string;
    createdAt: string;
    videoId: string;
    caption: string;
    creator: string;
    rejectedFor: string | null;
  }[];
}
function Preview({ id, onClose }: { id: string; onClose: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const { state } = useReelPlayer(ref, id, { load: true, active: true, autoplay: true });
  return (
    <Sheet title="Preview" onClose={onClose}>
      <video ref={ref} controls playsInline className="mx-auto max-h-[65dvh] bg-black" />
      {state === 'error' && (
        <p role="alert" className="p-4 text-heart">
          This video could not play.
        </p>
      )}
    </Sheet>
  );
}
export default function Moderation() {
  const q = useGet<Queue>(KEY, true, 15_000);
  const [preview, setPreview] = useState<string | null>(null);
  return (
    <>
      <Loaded q={q}>
        {(d) => (
          <>
            <Heading title={`Videos to review (${d.videos.length})`} />
            {!d.videos.length && <Empty title="Nothing to review" />}
            <ul className="space-y-6">
              {d.videos.map((v) => (
                <li key={v.id} data-review={v.id} className="flex gap-4 border-b border-line pb-6">
                  <button
                    type="button"
                    aria-label="Watch"
                    onClick={() => setPreview(v.id)}
                    className="h-40 w-[90px] shrink-0 overflow-hidden rounded-md bg-raised"
                  >
                    {v.posterUrl && <img src={v.posterUrl} alt="" className="h-full w-full object-cover" />}
                  </button>
                  <div className="min-w-0">
                    <p className="font-semibold">{v.creator}</p>
                    <p className="whitespace-pre-wrap break-words">{v.caption || 'No caption'}</p>
                    <p className="mt-1 text-sm text-dim">
                      {v.visibility === 'PREMIUM' ? 'Subscribers only' : 'Everyone'}, {v.durationSec} seconds,{' '}
                      {dateTime(v.createdAt)}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button tone="quiet" onClick={() => setPreview(v.id)}>
                        Watch
                      </Button>
                      <Decide
                        label="Approve"
                        tone="primary"
                        path={`${KEY}/videos/${v.id}`}
                        body={{ decision: 'APPROVE' }}
                        refresh={[KEY]}
                        done="Approved"
                      />
                      <Decide
                        label="Reject"
                        tone="danger"
                        path={`${KEY}/videos/${v.id}`}
                        body={{ decision: 'REJECT' }}
                        refresh={[KEY]}
                        done="Rejected"
                      />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-12">
              <Heading title={`Reports (${d.reports.length})`} />
            </div>
            {!d.reports.length && <Empty title="No open reports" />}
            <ul className="space-y-6">
              {d.reports.map((r) => (
                <li key={r.id} className="border-b border-line pb-6">
                  <p className="font-semibold">
                    {r.reason}, {words(r.targetType).toLowerCase()}
                  </p>
                  {r.detail && <p>{r.detail}</p>}
                  <dl className="mt-2 text-sm">
                    {Object.entries(r.evidence).map(([k, v]) => (
                      <div key={k} className="flex gap-2">
                        <dt className="text-dim">{k}</dt>
                        <dd className="min-w-0 break-words">{String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {r.evidence.videoId && (
                      <Button tone="quiet" onClick={() => setPreview(r.evidence.videoId!)}>
                        Watch
                      </Button>
                    )}
                    <Decide
                      label="Dismiss"
                      path={`${KEY}/reports/${r.id}`}
                      body={{ decision: 'DISMISS' }}
                      refresh={[KEY]}
                      done="Dismissed"
                    />
                    {r.targetType !== 'CREATOR' && (
                      <Decide
                        label="Remove content"
                        tone="danger"
                        path={`${KEY}/reports/${r.id}`}
                        body={{ decision: 'REMOVE_CONTENT' }}
                        refresh={[KEY]}
                        done="Content removed"
                      />
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className="mt-12">
              <Heading title={`Appeals (${d.appeals.length})`} />
            </div>
            {!d.appeals.length && <Empty title="No open appeals" />}
            <ul className="space-y-6">
              {d.appeals.map((a) => (
                <li key={a.id} className="border-b border-line pb-6">
                  <p className="font-semibold">
                    {a.creator}: {a.caption}
                  </p>
                  <p className="text-sm text-dim">Rejected for: {a.rejectedFor}</p>
                  <p className="mt-2">{a.message}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button tone="quiet" onClick={() => setPreview(a.videoId)}>
                      Watch
                    </Button>
                    <Decide
                      label="Put it back"
                      tone="primary"
                      path={`${KEY}/appeals/${a.id}`}
                      body={{ decision: 'REINSTATE' }}
                      refresh={[KEY]}
                      done="Video is back"
                    />
                    <Decide
                      label="Keep it down"
                      tone="danger"
                      path={`${KEY}/appeals/${a.id}`}
                      body={{ decision: 'UPHOLD' }}
                      refresh={[KEY]}
                      done="Decision kept"
                    />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
      {preview && <Preview id={preview} onClose={() => setPreview(null)} />}
    </>
  );
}
