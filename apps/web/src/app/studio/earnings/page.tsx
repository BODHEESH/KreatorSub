'use client';
import { formatInr, type Page } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Field, Heading, Loaded, Status, Table } from '@/components/ui';
import { api, day, words } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

interface Payouts {
  items: {
    id: string;
    amountPaise: number;
    status: string;
    destination: string;
    reference: string | null;
    reason: string | null;
    createdAt: string;
  }[];
  account: { holderName: string; upiMasked: string } | null;
  balancePaise: number;
}
interface Row {
  id: string;
  kind: string;
  description: string;
  createdAt: string;
  amountPaise: number;
}
interface Month {
  month: string;
  payments: number;
  grossPaise: number;
  commissionPaise: number;
  creatorPaise: number;
  refundedPaise: number;
}

export default function Earnings() {
  const payouts = useGet<Payouts>('/creator/payouts');
  const ledger = useGet<Page<Row>>('/creator/ledger?limit=50');
  const months = useGet<Month[]>('/creator/invoices');
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  const refresh = () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ['/creator/payouts'] }),
      client.invalidateQueries({ queryKey: ['/creator/ledger?limit=50'] }),
    ]);
  return (
    <>
      <Heading title="Earnings" />
      <Loaded q={payouts}>
        {(p) => (
          <div className="mb-12 grid gap-10 md:grid-cols-2">
            <section>
              <p className="text-sm text-dim">Available balance</p>
              <p data-testid="balance" className="mb-6 text-4xl font-bold">
                {formatInr(p.balancePaise)}
              </p>
              {p.account && (
                <ApiForm
                  resetAfter
                  tone="gold"
                  button="Request payout"
                  submit={async (d) => {
                    await api('/creator/payouts', {
                      body: { amountPaise: Math.round(Number(str(d, 'rupees')) * 100) },
                    });
                    say('Payout requested');
                    await refresh();
                  }}
                >
                  {(e) => (
                    <Field
                      label="Amount, in rupees"
                      name="rupees"
                      type="number"
                      inputMode="decimal"
                      min={100}
                      step="0.01"
                      hint={`Goes to ${p.account!.upiMasked} after a person reviews it`}
                      error={e.amountPaise}
                    />
                  )}
                </ApiForm>
              )}
            </section>
            <section>
              <h2 className="mb-4 text-lg font-semibold">
                {p.account ? 'Change where payouts go' : 'Where should payouts go?'}
              </h2>
              <ApiForm
                resetAfter
                button="Save UPI ID"
                submit={async (d) => {
                  await api('/creator/payout-account', {
                    method: 'PUT',
                    body: { holderName: str(d, 'holderName'), upiId: str(d, 'upiId') },
                  });
                  say('UPI ID saved');
                  await refresh();
                }}
              >
                {(e) => (
                  <>
                    <Field
                      label="Name on the account"
                      name="holderName"
                      autoComplete="off"
                      error={e.holderName}
                    />
                    <Field
                      label="UPI ID"
                      name="upiId"
                      autoComplete="off"
                      autoCapitalize="none"
                      error={e.upiId}
                    />
                  </>
                )}
              </ApiForm>
            </section>
          </div>
        )}
      </Loaded>
      <h2 className="mb-2 text-lg font-semibold">Payouts</h2>
      <Loaded q={payouts}>
        {({ items }) => (
          <Table head={['Date', 'Amount', 'To', 'Status']} empty="No payouts yet">
            {items.map((x) => (
              <tr key={x.id}>
                <td>{day(x.createdAt)}</td>
                <td>{formatInr(x.amountPaise)}</td>
                <td>{x.destination}</td>
                <td>
                  <Status value={x.status} />
                  {x.reference && <span className="block text-dim">Reference {x.reference}</span>}
                  {x.status === 'REJECTED' && <span className="block text-dim">{x.reason}</span>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      <h2 className="mb-2 mt-10 text-lg font-semibold">Every change to your balance</h2>
      <Loaded q={ledger}>
        {({ items }) => (
          <Table head={['Date', 'What', 'Amount']} empty="Nothing yet">
            {items.map((x) => (
              <tr key={x.id}>
                <td>{day(x.createdAt)}</td>
                <td>
                  {words(x.kind.toUpperCase())}
                  <span className="block text-dim">{x.description}</span>
                </td>
                <td className={x.amountPaise < 0 ? 'text-heart' : 'text-ok'}>
                  {x.amountPaise > 0 ? '+' : ''}
                  {formatInr(x.amountPaise)}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      <h2 className="mb-2 mt-10 text-lg font-semibold">Monthly statements</h2>
      <Loaded q={months}>
        {(rows) => (
          <Table
            head={['Month', 'Payments', 'Collected', 'Commission', 'Your share', 'Refunded']}
            empty="Nothing yet"
          >
            {rows.map((m) => (
              <tr key={m.month}>
                <td>{m.month}</td>
                <td>{m.payments}</td>
                <td>{formatInr(m.grossPaise)}</td>
                <td>{formatInr(m.commissionPaise)}</td>
                <td>{formatInr(m.creatorPaise)}</td>
                <td>{formatInr(m.refundedPaise)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      <p className="mt-3 text-sm text-dim">These are summaries, not tax invoices.</p>
    </>
  );
}
