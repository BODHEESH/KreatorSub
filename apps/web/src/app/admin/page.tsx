'use client';
import { formatInr } from '@kreator/contracts';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Heading, Loaded } from '@/components/ui';
import { api, count, dateTime, words } from '@/lib/api';
import { useAction, useGet, useMe } from '@/lib/hooks';

interface Stats {
  users: number;
  newUsers: number;
  creators: number;
  activeMemberships: number;
  videos: number;
  grossPaise: number;
  commissionPaise: number;
  refundedPaise: number;
  playback: Record<string, number>;
  startupMs: { p75: number | null; p95: number | null };
}
interface Health {
  dbMs: number;
  queue: Record<string, number>;
  oldestWaitingSec: number;
  webhookBacklog: number;
  failedVideosLastHour: number;
  redis: string;
  deadJobs: { id: string; kind: string; lastError: string; finishedAt: string }[];
  mode: Record<string, string>;
}

function Facts({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="mb-10 grid grid-cols-2 gap-x-8 gap-y-6 md:grid-cols-4">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-sm text-dim">{k}</dt>
          <dd className="mt-0.5 text-xl font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
export default function AdminHome() {
  const { me } = useMe();
  const router = useRouter();
  const admin = me?.roles.includes('ADMIN') ?? false;
  useEffect(() => {
    if (me && !admin)
      router.replace(me.roles.includes('MODERATOR') ? '/admin/moderation' : '/admin/payments');
  }, [me, admin, router]);
  const stats = useGet<Stats>('/admin/analytics', admin);
  const health = useGet<Health>('/admin/health', admin, 10_000);
  const retry = useAction((id: string) => api(`/admin/jobs/${id}/retry`, { method: 'POST' }), {
    done: 'Queued again',
    refresh: [['/admin/health']],
  });
  if (!admin) return null;
  const s = (ms: number | null) => (ms === null ? 'No data' : `${(ms / 1000).toFixed(1)} s`);
  return (
    <>
      <Heading title="Last 30 days" />
      <Loaded q={stats}>
        {(d) => (
          <Facts
            rows={[
              ['Users', count(d.users)],
              ['New users', count(d.newUsers)],
              ['Creators', count(d.creators)],
              ['Active memberships', count(d.activeMemberships)],
              ['Live reels', count(d.videos)],
              ['Collected', formatInr(d.grossPaise)],
              ['Commission', formatInr(d.commissionPaise)],
              ['Refunded', formatInr(d.refundedPaise)],
              ['Plays', count(d.playback.START ?? 0)],
              ['Playback errors', count(d.playback.ERROR ?? 0)],
              ['Start time, 75% under', s(d.startupMs.p75)],
              ['Start time, 95% under', s(d.startupMs.p95)],
            ]}
          />
        )}
      </Loaded>
      <Heading title="Health" />
      <Loaded q={health}>
        {(h) => (
          <>
            <Facts
              rows={[
                ['Database', `${h.dbMs} ms`],
                ['Redis', words(h.redis)],
                ['Jobs waiting', String(h.queue.QUEUED ?? 0)],
                ['Longest wait', `${h.oldestWaitingSec} s`],
                ['Jobs given up', String(h.queue.DEAD ?? 0)],
                ['Payment events waiting', String(h.webhookBacklog)],
                ['Failed videos, last hour', String(h.failedVideosLastHour)],
                ...Object.entries(h.mode).map(([k, v]): [string, string] => [words(k), words(v)]),
              ]}
            />
            {h.deadJobs.length > 0 && (
              <ul className="space-y-4">
                {h.deadJobs.map((j) => (
                  <li key={j.id} className="flex items-start justify-between gap-4 border-t border-line pt-4">
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {j.kind}, {dateTime(j.finishedAt)}
                      </p>
                      <p className="break-words text-sm text-dim">{j.lastError}</p>
                    </div>
                    <Button tone="quiet" onClick={() => retry.mutate(j.id)}>
                      Retry
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
