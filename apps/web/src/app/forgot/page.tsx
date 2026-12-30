'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AuthCard } from '@/components/auth-card';
import { ApiForm, str } from '@/components/form';
import { Field } from '@/components/ui';
import { api } from '@/lib/api';
import { useUi } from '@/lib/store';

export default function Forgot() {
  const [email, setEmail] = useState('');
  const router = useRouter();
  const say = useUi((s) => s.say);
  return (
    <AuthCard title="Reset your password">
      {!email ? (
        <ApiForm
          key="1"
          button="Send code"
          submit={async (d) => {
            await api('/auth/send-otp', { body: { email: str(d, 'email'), purpose: 'RESET_PASSWORD' } });
            setEmail(str(d, 'email'));
          }}
        >
          {(e) => <Field label="Email" name="email" type="email" autoComplete="email" error={e.email} />}
        </ApiForm>
      ) : (
        <ApiForm
          key="2"
          button="Change password"
          submit={async (d) => {
            await api('/auth/reset-password', {
              body: { email, code: str(d, 'code'), password: str(d, 'password') },
            });
            say('Password changed. Log in with the new one.');
            router.push('/login');
          }}
        >
          {(e) => (
            <>
              <p className="text-sm text-dim">If {email} has an account, a 6 digit code is on its way.</p>
              <Field
                label="Code"
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                error={e.code}
              />
              <Field
                label="New password"
                name="password"
                type="password"
                autoComplete="new-password"
                hint="At least 10 characters"
                error={e.password}
              />
            </>
          )}
        </ApiForm>
      )}
    </AuthCard>
  );
}
