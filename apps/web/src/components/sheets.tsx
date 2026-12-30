'use client';
import {
  REPORT_REASONS,
  formatInr,
  type CommentView,
  type Page,
  type PlanView,
  type Reel,
} from '@kreator/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { ago, api, ApiError, errorText } from '@/lib/api';
import { useGet, useMe } from '@/lib/hooks';
import { useUi } from '@/lib/store';
import { Avatar, Button, ButtonLink, Empty, Loaded, Problem, Sheet, Spinner } from './ui';

export function CommentsSheet({ reel, onClose }: { reel: Reel; onClose: () => void }) {
  const { me } = useMe();
  const { say } = useUi();
  const client = useQueryClient();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const key = ['comments', reel.id];
  const q = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      api<Page<CommentView>>(`/videos/${reel.id}/comments${pageParam ? `?cursor=${pageParam}` : ''}`, {
        signal,
      }),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextCursor ?? undefined,
    enabled: !reel.locked,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: key }),
      client.invalidateQueries({ queryKey: ['reels'] }),
    ]);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setBusy(true);
    try {
      await api(`/videos/${reel.id}/comments`, { body: { body } });
      setBody('');
      await refresh();
    } catch (err) {
      say(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const remove = async (id: string) => {
    try {
      await api(`/videos/${reel.id}/comments/${id}`, { method: 'DELETE' });
      await refresh();
    } catch (err) {
      say(errorText(err));
    }
  };
  return (
    <Sheet title="Comments" onClose={onClose} side>
      {reel.locked ? (
        <Empty title="Comments are for subscribers">
          Subscribe to {reel.creator.displayName} to read and join in.
        </Empty>
      ) : (
        <>
          <div className="min-h-48 flex-1 overflow-y-auto p-4">
            {q.isPending ? (
              <Spinner />
            ) : q.error ? (
              <Problem error={q.error} retry={() => void q.refetch()} />
            ) : !items.length ? (
              <Empty title="No comments yet">Start the conversation.</Empty>
            ) : (
              <ul className="space-y-5">
                {items.map((c) => (
                  <li key={c.id} className="flex gap-3 text-sm">
                    <Avatar src={c.author.avatarUrl} name={c.author.displayName} />
                    <div className="min-w-0">
                      <p className="break-words">
                        <span className="mr-2 font-semibold">{c.author.handle}</span>
                        {c.body}
                      </p>
                      <p className="mt-1 flex gap-4 text-xs text-dim">
                        <span>{ago(c.createdAt)}</span>
                        {(c.mine || reel.creator.isMe) && (
                          <button
                            type="button"
                            className="font-semibold hover:text-white"
                            onClick={() => void remove(c.id)}
                          >
                            Delete
                          </button>
                        )}
                        {me && !c.mine && <ReportButton targetType="COMMENT" targetId={c.id} />}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {q.hasNextPage && (
              <Button
                tone="quiet"
                className="mt-5 w-full"
                busy={q.isFetchingNextPage}
                onClick={() => void q.fetchNextPage()}
              >
                Load more comments
              </Button>
            )}
          </div>
          {me ? (
            <form
              onSubmit={send}
              className="flex items-center gap-2 border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
            >
              <Avatar src={me.avatarUrl} name={me.displayName} />
              <input
                aria-label="Add a comment"
                placeholder="Add a comment…"
                value={body}
                maxLength={500}
                onChange={(e) => setBody(e.target.value)}
                className="!rounded-full"
              />
              <Button type="submit" tone="quiet" busy={busy} disabled={!body.trim()}>
                Post
              </Button>
            </form>
          ) : (
            <div className="border-t border-line p-4">
              <ButtonLink href="/login" className="w-full">
                Log in to comment
              </ButtonLink>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

function ReportButton(p: { targetType: 'VIDEO' | 'COMMENT' | 'CREATOR'; targetId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="font-semibold hover:text-white" onClick={() => setOpen(true)}>
        Report
      </button>
      {open && <ReportSheet {...p} onClose={() => setOpen(false)} />}
    </>
  );
}
export function ReportSheet({
  targetType,
  targetId,
  onClose,
}: {
  targetType: 'VIDEO' | 'COMMENT' | 'CREATOR';
  targetId: string;
  onClose: () => void;
}) {
  const say = useUi((s) => s.say);
  const [reason, setReason] = useState<string>();
  const [detail, setDetail] = useState('');
  const [busy, setBusy] = useState(false);
  async function send() {
    setBusy(true);
    try {
      await api('/reports', { body: { targetType, targetId, reason, detail } });
      say('Report sent. A person will review it.');
      onClose();
    } catch (e) {
      say(errorText(e));
      setBusy(false);
    }
  }
  return (
    <Sheet title="Report" onClose={onClose}>
      <div className="space-y-4 p-5">
        <fieldset className="space-y-3">
          <legend className="mb-3 text-dim">What is wrong with this?</legend>
          {REPORT_REASONS.map((r) => (
            <label key={r} className="flex items-center gap-3">
              <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} />
              {r}
            </label>
          ))}
        </fieldset>
        <textarea
          aria-label="More detail (optional)"
          placeholder="More detail (optional)"
          rows={2}
          maxLength={1000}
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
        />
        <Button className="w-full" disabled={!reason} busy={busy} onClick={() => void send()}>
          Send report
        </Button>
      </div>
    </Sheet>
  );
}

export function SubscribeSheet({
  creator,
  onClose,
}: {
  creator: { id: string; displayName: string };
  onClose: () => void;
}) {
  const q = useGet<PlanView[]>(`/creators/${creator.id}/plans`);
  return (
    <Sheet title={`Subscribe to ${creator.displayName}`} onClose={onClose}>
      <div className="p-5">
        <Loaded q={q}>
          {(plans) =>
            plans.length ? (
              <PlanList plans={plans} creatorName={creator.displayName} />
            ) : (
              <Empty title="No memberships yet">{creator.displayName} has not opened memberships.</Empty>
            )
          }
        </Loaded>
      </div>
    </Sheet>
  );
}

export function PlanList({
  plans,
  creatorName,
  currentPlanId,
}: {
  plans: PlanView[];
  creatorName: string;
  currentPlanId?: string;
}) {
  const router = useRouter();
  const { me } = useMe();
  const { say, askLogin } = useUi();
  const [busy, setBusy] = useState<string>();
  const keys = useRef(new Map<string, string>());
  async function start(planId: string) {
    if (!me) return askLogin(`Log in to subscribe to ${creatorName}.`);
    setBusy(planId);
    // The same key on every retry, so a double tap can never start two payments.
    const idempotencyKey = keys.current.get(planId) ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    keys.current.set(planId, idempotencyKey);
    try {
      const r = await api<{ checkoutUrl: string }>('/memberships/checkout', {
        body: { planId, idempotencyKey },
      });
      if (r.checkoutUrl.startsWith('/')) router.push(r.checkoutUrl);
      else location.assign(r.checkoutUrl);
    } catch (e) {
      say(errorText(e));
      if (e instanceof ApiError && e.code === 'EMAIL_UNVERIFIED') router.push('/settings');
      setBusy(undefined);
    }
  }
  return (
    <ul className="space-y-3">
      {plans.map((p) => (
        <li key={p.id} className="rounded-xl border border-line p-4">
          <div className="flex items-baseline justify-between gap-4">
            <h3 className="font-semibold">{p.name}</h3>
            <p className="shrink-0">
              <span className="text-xl font-bold">{formatInr(p.pricePaise)}</span>{' '}
              <span className="text-sm text-dim">a month</span>
            </p>
          </div>
          {p.description && <p className="mt-1 text-sm text-dim">{p.description}</p>}
          {currentPlanId === p.id ? (
            <p className="mt-4 text-sm font-semibold text-ok">Your plan</p>
          ) : (
            !currentPlanId && (
              <Button
                tone="gold"
                className="mt-4 w-full"
                busy={busy === p.id}
                onClick={() => void start(p.id)}
              >
                Subscribe
              </Button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}
