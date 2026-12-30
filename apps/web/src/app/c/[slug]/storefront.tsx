'use client';
import type { CreatorCard, PlanView } from '@kreator/contracts';
import { BadgeCheck } from 'lucide-react';
import { useState } from 'react';
import { ReelGrid } from '@/components/grid';
import { PlanList, ReportSheet } from '@/components/sheets';
import { PageBody } from '@/components/shell';
import { useSocial } from '@/components/social';
import { Avatar, Button, ButtonLink, Empty, Loaded } from '@/components/ui';
import { count, day } from '@/lib/api';
import { useGet, useMe } from '@/lib/hooks';
import { useUi } from '@/lib/store';

export interface StorefrontData extends CreatorCard {
  bio: string;
  category: string;
  followers: number;
  posts: number;
  plans: PlanView[];
  membership: {
    id: string;
    planId: string;
    status: string;
    currentPeriodEnd: string;
    cancelAtPeriodEnd: boolean;
  } | null;
}

export function Storefront({ slug }: { slug: string }) {
  const q = useGet<StorefrontData>(`/creators/${slug}`);
  const social = useSocial();
  const { me } = useMe();
  const { say, askLogin } = useUi();
  const [report, setReport] = useState(false);
  const share = async () => {
    await navigator.clipboard.writeText(location.href).then(
      () => say('Link copied'),
      () => say(location.href),
    );
  };
  return (
    <PageBody wide>
      <Loaded q={q}>
        {(c) => (
          <>
            <header className="flex flex-col gap-6 pb-8 sm:flex-row sm:items-center md:gap-12">
              <Avatar src={c.avatarUrl} name={c.displayName} size={128} />
              <div className="min-w-0 space-y-3">
                <h1 className="flex items-center gap-2 text-2xl font-bold">
                  {c.displayName}
                  {c.verified && (
                    <BadgeCheck size={22} aria-label="Verified" className="fill-marigold text-black" />
                  )}
                </h1>
                <p className="text-dim">
                  @{c.slug}, {c.category}
                </p>
                <p className="flex gap-6 text-sm">
                  <span>
                    <b>{count(c.posts)}</b> reels
                  </span>
                  <span>
                    <b>{count(c.followers)}</b> followers
                  </span>
                </p>
                {c.bio && <p className="max-w-prose whitespace-pre-wrap">{c.bio}</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  {c.isMe ? (
                    <ButtonLink href="/studio/storefront" tone="quiet">
                      Edit page
                    </ButtonLink>
                  ) : (
                    <Button tone={c.following ? 'quiet' : 'primary'} onClick={() => social.follow(c)}>
                      {c.following ? 'Following' : 'Follow'}
                    </Button>
                  )}
                  <Button tone="quiet" onClick={() => void share()}>
                    Share page
                  </Button>
                  {!c.isMe && (
                    <Button
                      tone="quiet"
                      onClick={() => (me ? setReport(true) : askLogin('Log in to report a creator.'))}
                    >
                      Report
                    </Button>
                  )}
                </div>
              </div>
            </header>
            {c.plans.length > 0 && !c.isMe && (
              <section aria-label="Memberships" className="mb-10 max-w-xl">
                <h2 className="mb-3 text-lg font-semibold">
                  {c.membership ? 'Your membership' : 'Memberships'}
                </h2>
                {c.membership && (
                  <p className="mb-3 text-sm text-dim">
                    {c.membership.cancelAtPeriodEnd ? 'Ends' : 'Renews'} on{' '}
                    {day(c.membership.currentPeriodEnd)}.{' '}
                    <a className="font-semibold text-white underline" href="/subscriptions">
                      Manage
                    </a>
                  </p>
                )}
                <PlanList plans={c.plans} creatorName={c.displayName} currentPlanId={c.membership?.planId} />
              </section>
            )}
            <h2 className="mb-3 text-lg font-semibold">Reels</h2>
            <ReelGrid
              path={`/feed/reels?creator=${encodeURIComponent(c.slug)}`}
              empty={<Empty title="No reels yet">{c.displayName} has not published anything yet.</Empty>}
            />
            {report && <ReportSheet targetType="CREATOR" targetId={c.id} onClose={() => setReport(false)} />}
          </>
        )}
      </Loaded>
    </PageBody>
  );
}
