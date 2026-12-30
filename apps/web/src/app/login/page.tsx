'use client';
import type { Me } from '@kreator/contracts';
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
        button="Log in"
        submit={async (d) => {
          await api<Me>('/auth/login', { body: { email: str(d, 'email'), password: str(d, 'password') } });
          await enter();
        }}
      >
        {(e) => (
          <>
            <Field label="Email" name="email" type="email" autoComplete="email" error={e.email} />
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
      <p className="mt-6 text-sm text-dim">
        <Link className="font-semibold text-white underline" href="/forgot">
          Forgot your password?
        </Link>
      </p>
      <p className="mt-3 text-sm text-dim">
        New here?{' '}
        <Link
          className="font-semibold text-white underline"
          href={`/register?next=${encodeURIComponent(next)}`}
        >
          Create an account
        </Link>
      </p>
    </>
  );
}
export default function Login() {
  return (
    <AuthCard title="Log in to KreatorSub">
      <Form />
    </AuthCard>
  );
}
