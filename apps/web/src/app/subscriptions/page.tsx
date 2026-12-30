'use client';
import { formatInr, type Page } from '@kreator/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { NeedLogin, PageBody } from '@/components/shell';
import { Avatar, Button, ButtonLink, Empty, Heading, Loaded, Sheet, Status, Table } from '@/components/ui';
import { api, day } from '@/lib/api';
import { useAction, useGet } from '@/lib/hooks';

interface Membership {
  id: string;
  status: string;
  pricePaise: number;
  plan: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  creator: { slug: string; displayName: string; avatarUrl: string | null };
}
interface Paid {
  id: string;
  creator: string;
  amountPaise: number;
  refundedPaise: number;
  status: string;
  createdAt: string;
  test: boolean;
}

function List() {
  const q = useGet<Membership[]>('/memberships/me');
  const paid = useGet<Page<Paid>>('/payments/history?limit=50');
  const [ending, setEnding] = useState<Membership | null>(null);
  const cancel = useAction((id: string) => api(`/memberships/${id}/cancel`, { method: 'POST' }), {
    done: 'Cancelled. You keep access until the paid month ends.',
    refresh: [['/memberships/me']],
    after: () => setEnding(null),
  });
  return (
    <>
      <Loaded q={q}>
        {(items) =>
          !items.length ? (
            <Empty title="No subscriptions yet">
              <p>Subscribe to a creator to unlock their premium reels.</p>
              <ButtonLink href="/explore">Find creators</ButtonLink>
            </Empty>
          ) : (
            <ul className="space-y-5">
              {items.map((m) => {
                const live = m.status === 'ACTIVE' || m.status === 'PAST_DUE';
                return (
                  <li key={m.id} className="flex flex-wrap items-center gap-4">
                    <Avatar src={m.creator.avatarUrl} name={m.creator.displayName} size={48} />
                    <div className="min-w-0 flex-1">
                      <Link href={`/c/${m.creator.slug}`} className="font-semibold hover:underline">
                        {m.creator.displayName}
                      </Link>
                      <p className="text-sm text-dim">
                        {m.plan}, {formatInr(m.pricePaise)} a month
                      </p>
                      <p className="text-sm">
                        {live ? (
                          <>
                            {m.status === 'PAST_DUE' ? (
                              <span className="text-heart">Payment failed. </span>
                            ) : null}
                            {m.cancelAtPeriodEnd ? 'Ends' : 'Renews'} on {day(m.currentPeriodEnd)}
                          </>
                        ) : (
                          <Status value={m.status} label="Ended" />
                        )}
                      </p>
                    </div>
                    {live && !m.cancelAtPeriodEnd && (
                      <Button tone="quiet" onClick={() => setEnding(m)}>
                        Cancel
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        }
      </Loaded>
      <h2 className="mb-2 mt-12 text-lg font-semibold">Payments</h2>
      <Loaded q={paid}>
        {({ items }) => (
          <Table head={['Date', 'Creator', 'Amount', 'Status']} empty="No payments yet">
            {items.map((p) => (
              <tr key={p.id}>
                <td>{day(p.createdAt)}</td>
                <td>{p.creator}</td>
                <td>
                  {formatInr(p.amountPaise)}
                  {p.refundedPaise > 0 && (
                    <span className="block text-dim">{formatInr(p.refundedPaise)} refunded</span>
                  )}
                </td>
                <td>
                  <Status value={p.status} label={p.status === 'CAPTURED' ? 'Paid' : undefined} />
                  {p.test && <span className="block text-dim">Test, no real money</span>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      {ending && (
        <Sheet title="Cancel subscription" onClose={() => setEnding(null)}>
          <div className="space-y-4 p-5">
            <p>
              You keep {ending.creator.displayName}’s premium reels until {day(ending.currentPeriodEnd)}.
              After that you will not be charged again.
            </p>
            <Button
              tone="danger"
              className="w-full"
              busy={cancel.isPending}
              onClick={() => cancel.mutate(ending.id)}
            >
              Cancel subscription
            </Button>
            <Button tone="quiet" className="w-full" onClick={() => setEnding(null)}>
              Keep it
            </Button>
          </div>
        </Sheet>
      )}
    </>
  );
}
export default function Subscriptions() {
  return (
    <PageBody>
      <Heading title="Subscriptions" />
      <NeedLogin why="Log in to see your subscriptions">
        <List />
      </NeedLogin>
    </PageBody>
  );
}
