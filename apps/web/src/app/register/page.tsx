'use client';
import Link from 'next/link';
import { AuthCard, useEnter } from '@/components/auth-card';
import { ApiForm, str } from '@/components/form';
import { Field } from '@/components/ui';
import { api } from '@/lib/api';

function Form() {
  const { enter, next } = useEnter();
  return (
    <>
      <ApiForm
        button="Create account"
        submit={async (d) => {
          await api('/auth/register', {
            body: {
              email: str(d, 'email'),
              password: str(d, 'password'),
              displayName: str(d, 'displayName'),
              handle: str(d, 'handle'),
              isAdult: d.has('isAdult'),
              acceptTerms: d.has('acceptTerms'),
            },
          });
          await enter(`/settings?verify=1&next=${encodeURIComponent(next)}`);
        }}
      >
        {(e) => (
          <>
            <Field label="Your name" name="displayName" autoComplete="name" error={e.displayName} />
            <Field
              label="Username"
              name="handle"
              autoComplete="username"
              autoCapitalize="none"
              error={e.handle}
            />
            <Field label="Email" name="email" type="email" autoComplete="email" error={e.email} />
            <Field
              label="Password"
              name="password"
              type="password"
              autoComplete="new-password"
              hint="At least 10 characters"
              error={e.password}
            />
            <label className="flex gap-3 text-sm">
              <input type="checkbox" name="isAdult" />
              <span>
                I am 18 or older{e.isAdult && <span className="block text-heart">{e.isAdult}</span>}
              </span>
            </label>
            <label className="flex gap-3 text-sm">
              <input type="checkbox" name="acceptTerms" />
              <span>
                I accept the{' '}
                <Link className="underline" href="/legal/terms">
                  terms
                </Link>{' '}
                and{' '}
                <Link className="underline" href="/legal/privacy">
                  privacy notice
                </Link>
                {e.acceptTerms && <span className="block text-heart">{e.acceptTerms}</span>}
              </span>
            </label>
          </>
        )}
      </ApiForm>
      <p className="mt-6 text-sm text-dim">
        Already have an account?{' '}
        <Link className="font-semibold text-white underline" href={`/login?next=${encodeURIComponent(next)}`}>
          Log in
        </Link>
      </p>
    </>
  );
}
export default function Register() {
  return (
    <AuthCard title="Create your account">
      <Form />
    </AuthCard>
  );
}
