'use client';
import type { ReactNode } from 'react';
import { NeedLogin, PageBody } from '@/components/shell';
import { LinkTabs } from '@/components/tabs';
import { ButtonLink, Empty } from '@/components/ui';
import { useMe } from '@/lib/hooks';

const TABS: [string, string][] = [
  ['/studio', 'Overview'],
  ['/studio/upload', 'Upload'],
  ['/studio/library', 'Videos'],
  ['/studio/plans', 'Memberships'],
  ['/studio/subscribers', 'Subscribers'],
  ['/studio/earnings', 'Earnings'],
  ['/studio/storefront', 'Page'],
  ['/studio/verification', 'Verification'],
  ['/support', 'Support'],
];

function Gate({ children }: { children: ReactNode }) {
  const { me } = useMe();
  if (!me?.creatorSlug)
    return (
      <Empty title="You do not have a creator page yet">
        <ButtonLink tone="gold" href="/create">
          Become a creator
        </ButtonLink>
      </Empty>
    );
  return (
    <>
      <LinkTabs label="Creator studio" tabs={TABS} />
      {children}
    </>
  );
}
export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <PageBody wide>
      <NeedLogin why="Log in to open your studio">
        <Gate>{children}</Gate>
      </NeedLogin>
    </PageBody>
  );
}
