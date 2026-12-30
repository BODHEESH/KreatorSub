'use client';
import { CATEGORIES } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { ApiForm, str } from '@/components/form';
import { NeedLogin, PageBody } from '@/components/shell';
import { Area, ButtonLink, Empty, Field, Heading, Pick } from '@/components/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/hooks';

function Apply() {
  const { me } = useMe();
  const router = useRouter();
  const client = useQueryClient();
  const applied = useRef(false); // a new creator goes to the overview, which explains the review
  useEffect(() => {
    if (me?.creatorSlug && !applied.current) router.replace('/studio/upload');
  }, [me?.creatorSlug, router]);
  if (!me || me.creatorSlug) return null;
  if (!me.emailVerified)
    return (
      <Empty title="Confirm your email first">
        <p>Then you can set up your creator page.</p>
        <ButtonLink href="/settings?next=/create">Confirm email</ButtonLink>
      </Empty>
    );
  return (
    <>
      <Heading title="Become a creator" />
      <p className="mb-6 text-dim">
        Set up your page, add a monthly membership and upload reels. We review every new creator before their
        page goes live.
      </p>
      <ApiForm
        button="Apply"
        tone="gold"
        submit={async (d) => {
          await api('/creators/apply', {
            body: {
              slug: str(d, 'slug'),
              displayName: str(d, 'displayName'),
              bio: str(d, 'bio'),
              category: str(d, 'category'),
              acceptCreatorTerms: d.has('acceptCreatorTerms'),
            },
          });
          applied.current = true;
          router.push('/studio');
          await client.invalidateQueries();
        }}
      >
        {(e) => (
          <>
            <Field
              label="Creator name"
              name="displayName"
              defaultValue={me.displayName}
              maxLength={60}
              error={e.displayName}
            />
            <Field
              label="Page address"
              name="slug"
              defaultValue={me.handle}
              autoCapitalize="none"
              hint="Your page will be at /c/ followed by this"
              error={e.slug}
            />
            <Pick label="Category" name="category" value="Lifestyle" options={CATEGORIES} />
            <Area label="About you" name="bio" maxLength={500} error={e.bio} />
            <label className="flex gap-3 text-sm">
              <input type="checkbox" name="acceptCreatorTerms" />
              <span>
                I accept the{' '}
                <Link className="underline" href="/legal/creator-agreement">
                  creator agreement
                </Link>{' '}
                and{' '}
                <Link className="underline" href="/legal/content-policy">
                  content policy
                </Link>
                {e.acceptCreatorTerms && <span className="block text-heart">{e.acceptCreatorTerms}</span>}
              </span>
            </label>
          </>
        )}
      </ApiForm>
    </>
  );
}
export default function Create() {
  return (
    <PageBody>
      <NeedLogin why="Log in to start creating">
        <Apply />
      </NeedLogin>
    </PageBody>
  );
}
