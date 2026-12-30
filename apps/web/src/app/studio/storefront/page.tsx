'use client';
import { CATEGORIES } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Area, ButtonLink, Field, Heading, Loaded, Pick } from '@/components/ui';
import { api } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

interface Mine {
  slug: string;
  displayName: string;
  bio: string;
  category: string;
  partnership: { status: string; checklist: { label: string; done: boolean }[] } | null;
}
export default function StorefrontSettings() {
  const q = useGet<Mine>('/creators/me');
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  return (
    <div className="max-w-xl">
      <Loaded q={q}>
        {(c) => (
          <>
            <Heading title="Your page">
              <ButtonLink tone="quiet" href={`/c/${c.slug}`}>
                View page
              </ButtonLink>
            </Heading>
            <ApiForm
              button="Save changes"
              submit={async (d) => {
                await api('/creators/me', {
                  method: 'PATCH',
                  body: {
                    displayName: str(d, 'displayName'),
                    bio: str(d, 'bio'),
                    category: str(d, 'category'),
                  },
                });
                say('Changes saved');
                await client.invalidateQueries();
              }}
            >
              {(e) => (
                <>
                  <Field
                    label="Creator name"
                    name="displayName"
                    defaultValue={c.displayName}
                    maxLength={60}
                    error={e.displayName}
                  />
                  <Pick label="Category" name="category" value={c.category} options={CATEGORIES} />
                  <Area label="About you" name="bio" defaultValue={c.bio} maxLength={500} error={e.bio} />
                </>
              )}
            </ApiForm>
            <p className="mt-6 text-sm text-dim">
              Change your picture in{' '}
              <a className="underline" href="/settings">
                Settings
              </a>
              . Moving an audience from another app? Share your page link there and let people join
              themselves.
            </p>
            {c.partnership && c.partnership.checklist.length > 0 && (
              <section className="mt-10">
                <h2 className="mb-3 text-lg font-semibold">Onboarding with your partner manager</h2>
                <ul className="space-y-2">
                  {c.partnership.checklist.map((i) => (
                    <li key={i.label} className={i.done ? 'text-dim line-through' : ''}>
                      {i.label}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}
