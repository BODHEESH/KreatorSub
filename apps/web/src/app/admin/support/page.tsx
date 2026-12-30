'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Area, Empty, Heading, Loaded } from '@/components/ui';
import { api, dateTime } from '@/lib/api';
import { useGet } from '@/lib/hooks';

const KEY = '/admin/support';
export default function SupportDesk() {
  const q =
    useGet<
      {
        id: string;
        handle: string;
        subject: string;
        message: string;
        reply: string | null;
        createdAt: string;
      }[]
    >(KEY);
  const client = useQueryClient();
  return (
    <div className="max-w-2xl">
      <Heading title="Support" />
      <Loaded q={q}>
        {(rows) =>
          !rows.length ? (
            <Empty title="No requests" />
          ) : (
            <ul className="space-y-8">
              {rows.map((t) => (
                <li key={t.id} className="border-b border-line pb-8">
                  <p className="font-semibold">{t.subject}</p>
                  <p className="text-sm text-dim">
                    {t.handle}, {dateTime(t.createdAt)}
                  </p>
                  <p className="my-3 whitespace-pre-wrap">{t.message}</p>
                  {t.reply ? (
                    <p className="whitespace-pre-wrap text-sm">Replied: {t.reply}</p>
                  ) : (
                    <ApiForm
                      button="Send reply"
                      submit={async (d) => {
                        await api(`${KEY}/${t.id}/reply`, { body: { reply: str(d, 'reply') } });
                        await client.invalidateQueries({ queryKey: [KEY] });
                      }}
                    >
                      {(e) => <Area label="Reply" name="reply" maxLength={2000} error={e.reply} />}
                    </ApiForm>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </div>
  );
}
