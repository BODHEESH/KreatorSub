'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { NeedLogin, PageBody } from '@/components/shell';
import { Area, Field, Heading, Loaded } from '@/components/ui';
import { api, day } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

function Support() {
  const q =
    useGet<{ id: string; subject: string; message: string; reply: string | null; createdAt: string }[]>(
      '/me/support',
    );
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  return (
    <>
      <ApiForm
        resetAfter
        button="Send"
        submit={async (d) => {
          await api('/me/support', { body: { subject: str(d, 'subject'), message: str(d, 'message') } });
          say('Sent. The reply will appear here.');
          await client.invalidateQueries({ queryKey: ['/me/support'] });
        }}
      >
        {(e) => (
          <>
            <Field label="What is it about?" name="subject" maxLength={120} error={e.subject} />
            <Area label="Tell us what happened" name="message" maxLength={2000} rows={5} error={e.message} />
          </>
        )}
      </ApiForm>
      <Loaded q={q}>
        {(items) =>
          items.length ? (
            <ul className="mt-10 space-y-6">
              {items.map((t) => (
                <li key={t.id} className="border-t border-line pt-5">
                  <p className="font-semibold">{t.subject}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-dim">{t.message}</p>
                  <p className="mt-3 whitespace-pre-wrap text-sm">
                    {t.reply ? `Reply: ${t.reply}` : `Sent ${day(t.createdAt)}, waiting for a reply`}
                  </p>
                </li>
              ))}
            </ul>
          ) : null
        }
      </Loaded>
    </>
  );
}
export default function SupportPage() {
  return (
    <PageBody>
      <Heading title="Support" />
      <NeedLogin why="Log in to contact support">
        <Support />
      </NeedLogin>
    </PageBody>
  );
}
