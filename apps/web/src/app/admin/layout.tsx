'use client';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiForm, str } from '@/components/form';
import { NeedLogin, PageBody } from '@/components/shell';
import { LinkTabs } from '@/components/tabs';
import { ButtonLink, Empty, Field } from '@/components/ui';
import { api } from '@/lib/api';
import { useMe } from '@/lib/hooks';

const TABS: [string, string, string][] = [
  ['/admin', 'Overview', 'ADMIN'],
  ['/admin/moderation', 'Moderation', 'MODERATOR'],
  ['/admin/creators', 'Creators', 'ADMIN'],
  ['/admin/users', 'Users', 'ADMIN'],
  ['/admin/partnerships', 'Partnerships', 'ADMIN'],
  ['/admin/payments', 'Payments', 'FINANCE'],
  ['/admin/payouts', 'Payouts', 'FINANCE'],
  ['/admin/reconciliation', 'Reconciliation', 'FINANCE'],
  ['/admin/support', 'Support', 'ADMIN'],
  ['/admin/settings', 'Settings', 'ADMIN'],
  ['/admin/audit', 'Audit', 'ADMIN'],
];
function Gate({ children }: { children: ReactNode }) {
  const { me } = useMe();
  const client = useQueryClient();
  if (!me) return null;
  const tabs = TABS.filter(([, , role]) => me.roles.includes(role as never));
  if (!tabs.length)
    return (
      <Empty title="This area is for staff">
        <ButtonLink href="/">Go to reels</ButtonLink>
      </Empty>
    );
  if (me.mfaRequired && !me.mfaPassed) {
    return (
      <div className="mx-auto max-w-sm py-12">
        <h1 className="mb-4 text-2xl font-bold">
          {me.mfaEnabled ? 'Enter your authenticator code' : 'Set up an authenticator first'}
        </h1>
        {me.mfaEnabled ? (
          <ApiForm
            button="Continue"
            submit={async (d) => {
              await api('/auth/mfa/verify', { body: { code: str(d, 'code') } });
              await client.invalidateQueries();
            }}
          >
            {(e) => (
              <Field
                label="6 digit code"
                name="code"
                inputMode="numeric"
                maxLength={6}
                autoComplete="one-time-code"
                error={e.code}
              />
            )}
          </ApiForm>
        ) : (
          <>
            <p className="mb-6 text-dim">Staff accounts need one before they can open this area.</p>
            <ButtonLink href="/settings">Go to settings</ButtonLink>
          </>
        )}
      </div>
    );
  }
  return (
    <>
      <LinkTabs label="Admin" tabs={tabs.map(([h, t]) => [h, t])} />
      {children}
    </>
  );
}
export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <PageBody wide>
      <NeedLogin why="Log in with a staff account">
        <Gate>{children}</Gate>
      </NeedLogin>
    </PageBody>
  );
}
