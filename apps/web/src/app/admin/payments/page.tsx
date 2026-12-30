'use client';
import { formatInr, type Page } from '@kreator/contracts';
import { useMemo } from 'react';
import { Decide } from '@/components/decide';
import { Heading, Loaded, Status, Table } from '@/components/ui';
import { api, dateTime } from '@/lib/api';
import { useAction, useGet } from '@/lib/hooks';

const KEY = '/admin/payments?limit=50';
interface Row {
  id: string;
  user: string;
  creator: string;
  provider: string;
  providerPaymentId: string | null;
  status: string;
  amountPaise: number;
  refundedPaise: number;
  commissionPaise: number;
  creatorPaise: number;
  feePaise: number;
  feeTaxPaise: number;
  createdAt: string;
}

function Refund({ p }: { p: Row }) {
  const left = p.amountPaise - p.refundedPaise;
  const key = useMemo(() => `${p.id}-${p.refundedPaise}-${Date.now()}`, [p.id, p.refundedPaise]);
  return (
    <Decide
      label="Refund"
      title={`Refund ${p.user}`}
      tone="danger"
      path={`/admin/payments/${p.id}/refund`}
      body={{ idempotencyKey: key }}
      refresh={[KEY]}
      done="Refund sent to the provider"
      extra={{
        name: 'rupees',
        label: 'Amount, in rupees',
        type: 'number',
        value: String(left / 100),
        map: (v) => ({ amountPaise: Math.round(Number(v) * 100) }),
      }}
    />
  );
}
export default function Payments() {
  const q = useGet<Page<Row>>(KEY);
  const simulate = useAction(
    (a: { id: string; event: string }) =>
      api(`/admin/payments/${a.id}/simulate`, { body: { event: a.event } }),
    { done: 'Test event sent', refresh: [[KEY]] },
  );
  return (
    <>
      <Heading title="Payments" />
      <Loaded q={q}>
        {({ items }) => (
          <Table
            head={['When', 'From', 'To', 'Amount', 'Split', 'Status', 'Actions']}
            empty="No payments yet"
          >
            {items.map((p) => (
              <tr key={p.id} data-payment={p.id}>
                <td>{dateTime(p.createdAt)}</td>
                <td>{p.user}</td>
                <td>{p.creator}</td>
                <td>
                  {formatInr(p.amountPaise)}
                  {p.refundedPaise > 0 && (
                    <span className="block text-dim">{formatInr(p.refundedPaise)} returned</span>
                  )}
                </td>
                <td className="text-dim">
                  Creator {formatInr(p.creatorPaise)}
                  <br />
                  Platform {formatInr(p.commissionPaise)}
                  <br />
                  Fees {formatInr(p.feePaise + p.feeTaxPaise)}
                </td>
                <td>
                  <Status value={p.status} />
                  {p.provider === 'mock' && <span className="block text-dim">Test</span>}
                </td>
                <td>
                  <div className="flex flex-wrap items-center gap-2">
                    {['CAPTURED', 'PARTIALLY_REFUNDED'].includes(p.status) && <Refund p={p} />}
                    {p.provider === 'mock' && (
                      <select
                        aria-label="Send a test event"
                        className="!w-44 !py-2 !text-sm"
                        value=""
                        onChange={(e) =>
                          e.target.value && simulate.mutate({ id: p.id, event: e.target.value })
                        }
                      >
                        <option value="">Send test event…</option>
                        <option value="renewal">Next month paid</option>
                        <option value="renewal_failed">Next month failed</option>
                        <option value="mandate_revoked">Mandate revoked</option>
                        <option value="dispute_opened">Dispute opened</option>
                        <option value="dispute_won">Dispute won</option>
                        <option value="dispute_lost">Dispute lost</option>
                      </select>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
    </>
  );
}
