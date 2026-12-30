'use client';
import { formatInr } from '@kreator/contracts';
import { ButtonLink, Heading, Loaded } from '@/components/ui';
import { count } from '@/lib/api';
import { useGet } from '@/lib/hooks';

interface Dash {
  status: string;
  verification: string;
  followers: number;
  subscribers: number;
  monthlyPaise: number;
  balancePaise: number;
  earned30dPaise: number;
  views: number;
  likes: number;
  videos: Record<string, number>;
  top: { id: string; caption: string; views: number; likes: number; posterUrl: string | null }[];
}

export default function Studio() {
  const q = useGet<Dash>('/creators/dashboard');
  return (
    <>
      <Heading title="Overview">
        <ButtonLink tone="gold" href="/studio/upload">
          Upload a reel
        </ButtonLink>
      </Heading>
      <Loaded q={q}>
        {(d) => (
          <>
            {d.status !== 'APPROVED' && (
              <p className="mb-8 rounded-lg bg-raised px-4 py-3">
                {d.status === 'PENDING'
                  ? 'Your application is being reviewed. You can upload and set up memberships now. They go live once you are approved.'
                  : 'Your creator account is not active. Contact support for help.'}
              </p>
            )}
            <dl className="mb-10 grid grid-cols-2 gap-x-8 gap-y-6 md:grid-cols-4">
              {(
                [
                  ['Available balance', formatInr(d.balancePaise)],
                  ['Earned in 30 days', formatInr(d.earned30dPaise)],
                  ['Subscribers', count(d.subscribers)],
                  ['Monthly renewals', formatInr(d.monthlyPaise)],
                  ['Followers', count(d.followers)],
                  ['Views', count(d.views)],
                  ['Likes', count(d.likes)],
                  ['Live reels', count(d.videos.PUBLISHED ?? 0)],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-sm text-dim">{k}</dt>
                  <dd className="mt-0.5 text-2xl font-bold">{v}</dd>
                </div>
              ))}
            </dl>
            {d.top.length > 0 && (
              <>
                <h2 className="mb-3 text-lg font-semibold">Most watched</h2>
                <ul className="space-y-3">
                  {d.top.map((v) => (
                    <li key={v.id} className="flex items-center gap-4">
                      {v.posterUrl && (
                        <img src={v.posterUrl} alt="" className="h-16 w-9 rounded object-cover" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{v.caption || 'No caption'}</span>
                      <span className="text-sm text-dim">{count(v.views)} views</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
