'use client';
import { ReelGrid } from '@/components/grid';
import { NeedLogin, PageBody } from '@/components/shell';
import { Avatar, ButtonLink, Empty } from '@/components/ui';
import { useMe } from '@/lib/hooks';

function Profile() {
  const { me } = useMe();
  if (!me) return null;
  const staff = me.roles.some((r) => r !== 'CREATOR');
  return (
    <>
      <header className="mb-8 flex items-center gap-6">
        <Avatar src={me.avatarUrl} name={me.displayName} size={88} />
        <div className="min-w-0">
          <h1 className="truncate text-xl font-bold">{me.displayName}</h1>
          <p className="text-dim">@{me.handle}</p>
          {me.bio && <p className="mt-2 whitespace-pre-wrap text-sm">{me.bio}</p>}
        </div>
      </header>
      <div className="mb-10 flex flex-wrap gap-2">
        <ButtonLink tone="quiet" href="/settings">
          Settings
        </ButtonLink>
        <ButtonLink tone="quiet" href="/subscriptions">
          Subscriptions
        </ButtonLink>
        {me.creatorSlug ? (
          <>
            <ButtonLink tone="quiet" href="/studio">
              Creator studio
            </ButtonLink>
            <ButtonLink tone="quiet" href={`/c/${me.creatorSlug}`}>
              My page
            </ButtonLink>
          </>
        ) : (
          <ButtonLink tone="gold" href="/create">
            Become a creator
          </ButtonLink>
        )}
        {staff && (
          <ButtonLink tone="quiet" href="/admin">
            Admin
          </ButtonLink>
        )}
      </div>
      <h2 className="mb-3 text-lg font-semibold">Saved</h2>
      <ReelGrid
        path="/feed/saved"
        empty={
          <Empty title="Nothing saved">
            Tap the bookmark on a reel to keep it here. Only you can see this.
          </Empty>
        }
      />
    </>
  );
}
export default function ProfilePage() {
  return (
    <PageBody wide>
      <NeedLogin why="Log in to see your profile">
        <Profile />
      </NeedLogin>
    </PageBody>
  );
}
