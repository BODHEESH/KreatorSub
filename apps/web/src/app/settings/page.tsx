'use client';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent, type ReactNode } from 'react';
import { ApiForm, str } from '@/components/form';
import { NeedLogin, PageBody } from '@/components/shell';
import { Area, Avatar, Button, Field, Heading, Loaded } from '@/components/ui';
import { api, dateTime, day, errorText } from '@/lib/api';
import { useAction, useGet, useMe } from '@/lib/hooks';
import { useUi } from '@/lib/store';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line py-7">
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
/** Shrink the picture in the browser so the upload is small and carries no location data. */
async function squareWebp(file: File) {
  const img = await createImageBitmap(file);
  const side = Math.min(img.width, img.height);
  const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 320 });
  canvas
    .getContext('2d')!
    .drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 320, 320);
  return new Promise<Blob>((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(new Error('This picture could not be read'))), 'image/webp', 0.85),
  );
}

function MfaSection({ enabled }: { enabled: boolean }) {
  const [secret, setSecret] = useState<string>();
  const client = useQueryClient();
  if (enabled) return <p className="text-sm text-dim">An authenticator app is set up for this account.</p>;
  if (!secret)
    return (
      <>
        <p className="mb-4 text-sm text-dim">Protect your account with a code from an authenticator app.</p>
        <Button
          tone="quiet"
          onClick={() =>
            void api<{ secret: string }>('/auth/mfa/setup', { method: 'POST' }).then((r) =>
              setSecret(r.secret),
            )
          }
        >
          Set up authenticator
        </Button>
      </>
    );
  return (
    <ApiForm
      button="Confirm"
      submit={async (d) => {
        await api('/auth/mfa/verify', { body: { code: str(d, 'code') } });
        await client.invalidateQueries({ queryKey: ['me'] });
      }}
    >
      {(e) => (
        <>
          <p className="text-sm text-dim">
            Add this key to your authenticator app, then enter the code it shows.
          </p>
          <code className="block select-all break-all rounded-lg bg-raised p-3">
            {secret.match(/.{4}/g)!.join(' ')}
          </code>
          <Field
            label="Code"
            name="code"
            inputMode="numeric"
            maxLength={6}
            autoComplete="one-time-code"
            error={e.code}
          />
        </>
      )}
    </ApiForm>
  );
}

function Settings() {
  const { me } = useMe();
  const client = useQueryClient();
  const router = useRouter();
  const say = useUi((s) => s.say);
  const sessions =
    useGet<{ id: string; userAgent: string; lastSeenAt: string; current: boolean }[]>('/auth/sessions');
  const deletion = useGet<{ scheduledFor: string | null }>('/me/deletion');
  const revoke = useAction((id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }), {
    done: 'Logged out on that device',
    refresh: [['/auth/sessions']],
  });
  const keep = useAction(() => api('/me/deletion', { method: 'DELETE' }), {
    done: 'Your account will be kept',
    refresh: [['/me/deletion']],
  });
  if (!me) return null;
  const refresh = () => client.invalidateQueries({ queryKey: ['me'] });

  async function picture(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const blob = await squareWebp(file);
      const { key, url } = await api<{ key: string; url: string }>('/me/avatar/initiate', {
        body: { sizeBytes: blob.size },
      });
      const put = await fetch(url, { method: 'PUT', body: blob });
      if (!put.ok) throw new Error('The picture did not upload. Try again.');
      await api('/me/avatar/complete', { body: { key } });
      await refresh();
      say('Picture updated');
    } catch (err) {
      say(errorText(err));
    }
  }
  async function download() {
    const data = await api('/me/export');
    const a = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })),
      download: 'kreatorsub-my-data.json',
    });
    a.click();
    URL.revokeObjectURL(a.href);
  }
  return (
    <>
      <Heading title="Settings" />
      {!me.emailVerified && (
        <section className="mb-7 rounded-xl bg-raised p-5">
          <h2 className="mb-1 font-semibold">Confirm your email</h2>
          <p className="mb-4 text-sm text-dim">
            We sent a 6 digit code to {me.email}. You need this before you subscribe or start creating. This
            local copy does not send real email, so{' '}
            <Link className="text-white underline" href="/dev/mailbox" target="_blank">
              open the test mailbox
            </Link>
            .
          </p>
          <ApiForm
            button="Confirm email"
            submit={async (d) => {
              await api('/auth/verify-otp', { body: { email: me.email, code: str(d, 'code') } });
              await refresh();
              say('Email confirmed');
              const next = new URLSearchParams(location.search).get('next');
              if (next && /^\/(?![/\\])/.test(next)) router.push(next);
            }}
          >
            {(e) => (
              <Field
                label="Code"
                name="code"
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                error={e.code}
              />
            )}
          </ApiForm>
          <button
            type="button"
            className="mt-4 text-sm font-semibold underline"
            onClick={() =>
              void api('/auth/send-otp', { body: { email: me.email, purpose: 'VERIFY_EMAIL' } }).then(
                () => say('New code sent'),
                (e) => say(errorText(e)),
              )
            }
          >
            Send a new code
          </button>
        </section>
      )}
      <section className="pb-7">
        <div className="mb-6 flex items-center gap-5">
          <Avatar src={me.avatarUrl} name={me.displayName} size={72} />
          <label className="cursor-pointer rounded-lg bg-raised2 px-4 py-2.5 text-sm font-semibold focus-within:outline-2 hover:bg-line">
            Change picture
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => void picture(e)} />
          </label>
        </div>
        <ApiForm
          button="Save changes"
          submit={async (d) => {
            await api('/me', {
              method: 'PATCH',
              body: { displayName: str(d, 'displayName'), bio: str(d, 'bio') },
            });
            await refresh();
            say('Changes saved');
          }}
        >
          {(e) => (
            <>
              <Field
                label="Name"
                name="displayName"
                defaultValue={me.displayName}
                maxLength={60}
                error={e.displayName}
              />
              <Area label="Bio" name="bio" defaultValue={me.bio} maxLength={300} error={e.bio} />
            </>
          )}
        </ApiForm>
      </section>
      <Section title="Authenticator app">
        <MfaSection enabled={me.mfaEnabled} />
      </Section>
      <Section title="Where you are logged in">
        <Loaded q={sessions}>
          {(list) => (
            <ul className="space-y-3">
              {list.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-4 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate">{s.userAgent || 'Unknown device'}</span>
                    <span className="text-dim">
                      {s.current ? 'This device' : `Last used ${dateTime(s.lastSeenAt)}`}
                    </span>
                  </span>
                  {!s.current && (
                    <Button tone="quiet" onClick={() => revoke.mutate(s.id)}>
                      Log out
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Loaded>
        <Button
          tone="quiet"
          className="mt-5"
          onClick={() =>
            void api('/auth/logout', { method: 'POST' }).then(() => {
              client.clear();
              router.push('/');
            })
          }
        >
          Log out here
        </Button>
      </Section>
      <Section title="Your data">
        <p className="mb-4 text-sm text-dim">
          Download a copy of what we hold about you, or read the{' '}
          <Link className="underline" href="/legal/privacy">
            privacy notice
          </Link>
          . Need a hand?{' '}
          <Link className="underline" href="/support">
            Contact support
          </Link>
          .
        </p>
        <Button tone="quiet" onClick={() => void download().catch((e) => say(errorText(e)))}>
          Download my data
        </Button>
      </Section>
      <Section title="Delete account">
        <Loaded q={deletion}>
          {({ scheduledFor }) =>
            scheduledFor ? (
              <>
                <p className="mb-4 text-sm">Your account will be deleted on {day(scheduledFor)}.</p>
                <Button onClick={() => keep.mutate()}>Keep my account</Button>
              </>
            ) : (
              <ApiForm
                tone="danger"
                button="Delete my account"
                submit={async (d) => {
                  await api('/me/deletion', { body: { password: str(d, 'password') } });
                  await client.invalidateQueries({ queryKey: ['/me/deletion'] });
                }}
              >
                {(e) => (
                  <>
                    <p className="text-sm text-dim">
                      Your profile, comments, likes and videos are erased after 14 days. You can change your
                      mind until then. Payment records are kept without your name, as the law requires.
                    </p>
                    <Field
                      label="Password"
                      name="password"
                      type="password"
                      autoComplete="current-password"
                      error={e.password}
                    />
                  </>
                )}
              </ApiForm>
            )
          }
        </Loaded>
      </Section>
    </>
  );
}
export default function SettingsPage() {
  return (
    <PageBody>
      <NeedLogin why="Log in to change your settings">
        <Settings />
      </NeedLogin>
    </PageBody>
  );
}
