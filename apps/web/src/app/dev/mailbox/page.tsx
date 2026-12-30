'use client';
import { PageBody } from '@/components/shell';
import { Empty, Heading, Loaded } from '@/components/ui';
import { dateTime } from '@/lib/api';
import { useGet } from '@/lib/hooks';

export default function Mailbox() {
  const q = useGet<{ id: string; to: string; subject: string; body: string; createdAt: string }[]>(
    '/dev/mailbox',
    true,
    4000,
  );
  return (
    <PageBody>
      <Heading title="Test mailbox" />
      <p className="mb-6 text-sm text-dim">
        Messages this local copy would have emailed. Nothing here was really sent, and this page does not
        exist outside your computer.
      </p>
      <Loaded q={q}>
        {(items) =>
          items.length ? (
            <ul className="space-y-5">
              {items.map((m) => (
                <li key={m.id} className="border-t border-line pt-4">
                  <p className="font-semibold">{m.subject}</p>
                  <p className="text-sm text-dim">
                    To {m.to}, {dateTime(m.createdAt)}
                  </p>
                  <p className="mt-2">{m.body}</p>
                </li>
              ))}
            </ul>
          ) : (
            <Empty title="No messages yet" />
          )
        }
      </Loaded>
    </PageBody>
  );
}
