'use client';
import { formatInr } from '@kreator/contracts';
import { useState } from 'react';
import { Decide } from '@/components/decide';
import { Button, Heading, Loaded, Sheet, Status, Table } from '@/components/ui';
import { api, day, errorText } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

const KEY = '/admin/payouts';
interface Row {
  id: string;
  creator: string;
  amountPaise: number;
  status: string;
  destination: string;
  reference: string | null;
  reason: string | null;
  createdAt: string;
}
export default function Payouts() {
  const q = useGet<Row[]>(KEY);
  const say = useUi((s) => s.say);
  const [to, setTo] = useState<{ upiId: string; holderName: string } | null>(null);
  return (
    <>
      <Heading title="Payouts" />
      <p className="mb-6 text-sm text-dim">
        This records decisions only. Someone with bank access makes the transfer, then marks it paid here with
        the bank reference.
      </p>
      <Loaded q={q}>
        {(rows) => (
          <Table
            head={['Requested', 'Creator', 'Amount', 'To', 'Status', 'Actions']}
            empty="No payout requests"
          >
            {rows.map((p) => {
              const act = (decision: string) => ({
                path: `${KEY}/${p.id}/decision`,
                body: { decision },
                refresh: [KEY],
              });
              const open = p.status === 'REQUESTED' || p.status === 'APPROVED';
              return (
                <tr key={p.id}>
                  <td>{day(p.createdAt)}</td>
                  <td>{p.creator}</td>
                  <td>{formatInr(p.amountPaise)}</td>
                  <td>{p.destination}</td>
                  <td>
                    <Status value={p.status} />
                    {p.reference && <span className="block text-dim">{p.reference}</span>}
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-2">
                      {p.status === 'REQUESTED' && (
                        <Decide
                          label="Approve"
                          title={`Approve ${formatInr(p.amountPaise)}`}
                          tone="primary"
                          {...act('APPROVE')}
                          done="Payout approved"
                        />
                      )}
                      {p.status === 'APPROVED' && (
                        <>
                          <Button
                            tone="quiet"
                            onClick={() =>
                              void api<{ upiId: string; holderName: string }>(
                                `${KEY}/${p.id}/destination`,
                              ).then(setTo, (e) => say(errorText(e)))
                            }
                          >
                            Show UPI ID
                          </Button>
                          <Decide
                            label="Mark paid"
                            title={`Mark ${formatInr(p.amountPaise)} as paid`}
                            tone="primary"
                            {...act('MARK_PAID')}
                            done="Marked as paid"
                            extra={{
                              name: 'reference',
                              label: 'Bank reference number',
                              map: (reference) => ({ reference }),
                            }}
                          />
                        </>
                      )}
                      {open && (
                        <Decide
                          label="Reject"
                          title={`Reject ${formatInr(p.amountPaise)}`}
                          tone="danger"
                          {...act('REJECT')}
                          done="Returned to the creator’s balance"
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Loaded>
      {to && (
        <Sheet title="Send to" onClose={() => setTo(null)}>
          <div className="p-5">
            <p className="text-lg font-semibold">{to.upiId}</p>
            <p className="text-dim">{to.holderName}</p>
          </div>
        </Sheet>
      )}
    </>
  );
}
