'use client';
import type { Page } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect } from 'react';
import { NeedLogin, PageBody } from '@/components/shell';
import { Empty, Heading, Loaded } from '@/components/ui';
import { ago, api } from '@/lib/api';
import { useGet } from '@/lib/hooks';

interface Note {
  id: string;
  title: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

function List() {
  const q = useGet<Page<Note>>('/me/notifications?limit=50');
  const client = useQueryClient();
  const loaded = Boolean(q.data);
  useEffect(() => {
    if (loaded)
      void api('/me/notifications/read', { method: 'POST' })
        .then(() => client.invalidateQueries({ queryKey: ['me'] }))
        .catch(() => {});
  }, [loaded, client]);
  return (
    <Loaded q={q}>
      {({ items }) =>
        !items.length ? (
          <Empty title="Nothing yet">Likes, comments, new subscribers and account updates appear here.</Empty>
        ) : (
          <ul>
            {items.map((n) => {
              const inner = (
                <>
                  <span
                    aria-hidden
                    className={`mt-2 h-2 w-2 shrink-0 rounded-full ${n.readAt ? '' : 'bg-marigold'}`}
                  />
                  <span className="min-w-0 flex-1 break-words">{n.title}</span>
                  <span className="text-sm text-dim">{ago(n.createdAt)}</span>
                </>
              );
              return (
                <li key={n.id}>
                  {n.link ? (
                    <Link href={n.link} className="flex gap-3 rounded-lg px-2 py-3 hover:bg-white/5">
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex gap-3 px-2 py-3">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )
      }
    </Loaded>
  );
}
export default function Activity() {
  return (
    <PageBody>
      <Heading title="Activity" />
      <NeedLogin why="Log in to see your activity">
        <List />
      </NeedLogin>
    </PageBody>
  );
}
