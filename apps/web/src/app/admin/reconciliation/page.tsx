'use client';
import { formatInr } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Area, Heading, Loaded, Table } from '@/components/ui';
import { api, dateTime, words } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

const KEY = '/admin/reconciliation';
interface Summary {
  lines: number;
  matched: number;
  alreadySettled: number;
  mismatched: { id: string; expected: string; got: string }[];
  unknown: string[];
}
interface Recon {
  balanced: boolean;
  totals: { debit: number; credit: number };
  paymentsWithoutLedger: string[];
  creatorOwedPaise: number;
  accounts: { code: string; balancePaise: number }[];
  unsettledOver3Days: number;
  webhookBacklog: {
    id: string;
    type: string;
    attempts: number;
    lastError: string | null;
    receivedAt: string;
  }[];
  runs: { id: string; createdAt: string; summary: Summary }[];
}

export default function Reconciliation() {
  const q = useGet<Recon>(KEY);
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  return (
    <>
      <Heading title="Reconciliation" />
      <Loaded q={q}>
        {(r) => (
          <>
            <ul className="mb-8 space-y-2">
              <li className={r.balanced ? 'text-ok' : 'text-heart'}>
                {r.balanced ? 'The books balance' : 'The books do not balance'}: {formatInr(r.totals.debit)}{' '}
                in debits, {formatInr(r.totals.credit)} in credits
              </li>
              <li className={r.paymentsWithoutLedger.length ? 'text-heart' : 'text-ok'}>
                {r.paymentsWithoutLedger.length
                  ? `${r.paymentsWithoutLedger.length} payments are missing from the ledger`
                  : 'Every payment is in the ledger'}
              </li>
              <li className={r.unsettledOver3Days ? 'text-marigold' : 'text-ok'}>
                {r.unsettledOver3Days} payments older than 3 days are not settled yet
              </li>
              <li>Owed to creators: {formatInr(r.creatorOwedPaise)}</li>
            </ul>
            <h2 className="mb-2 text-lg font-semibold">Accounts</h2>
            <Table head={['Account', 'Credit balance']} empty="No accounts">
              {r.accounts.map((a) => (
                <tr key={a.code}>
                  <td>{words(a.code.toUpperCase())}</td>
                  <td>{formatInr(a.balancePaise)}</td>
                </tr>
              ))}
            </Table>
            {r.webhookBacklog.length > 0 && (
              <>
                <h2 className="mb-2 mt-10 text-lg font-semibold">Payment events that could not be applied</h2>
                <Table head={['Received', 'Event', 'Tries', 'Problem']} empty="">
                  {r.webhookBacklog.map((w) => (
                    <tr key={w.id}>
                      <td>{dateTime(w.receivedAt)}</td>
                      <td>{w.type}</td>
                      <td>{w.attempts}</td>
                      <td>{w.lastError}</td>
                    </tr>
                  ))}
                </Table>
              </>
            )}
            <h2 className="mb-3 mt-10 text-lg font-semibold">Check a settlement file</h2>
            <ApiForm
              resetAfter
              button="Compare"
              submit={async (d) => {
                const s = await api<Summary>(KEY, { body: { csv: str(d, 'csv') } });
                say(`${s.matched} matched, ${s.mismatched.length} different, ${s.unknown.length} unknown`);
                await client.invalidateQueries({ queryKey: [KEY] });
              }}
            >
              {() => (
                <Area
                  label="Paste the provider’s lines"
                  name="csv"
                  rows={6}
                  hint="One per line: payment id, amount in paise, settled amount in paise"
                />
              )}
            </ApiForm>
            {r.runs.length > 0 && (
              <>
                <h2 className="mb-2 mt-10 text-lg font-semibold">Earlier checks</h2>
                <Table head={['When', 'Lines', 'Matched', 'Different', 'Unknown']} empty="">
                  {r.runs.map((x) => (
                    <tr key={x.id}>
                      <td>{dateTime(x.createdAt)}</td>
                      <td>{x.summary.lines}</td>
                      <td>{x.summary.matched}</td>
                      <td>
                        {x.summary.mismatched.map((m) => (
                          <span key={m.id} className="block">
                            {m.id}: expected {m.expected}, got {m.got}
                          </span>
                        ))}
                        {!x.summary.mismatched.length && 0}
                      </td>
                      <td>{x.summary.unknown.join(', ') || 0}</td>
                    </tr>
                  ))}
                </Table>
              </>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}
