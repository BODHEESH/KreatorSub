'use client';
import { formatInr, type Page } from '@kreator/contracts';
import { Avatar, Heading, Loaded, Status, Table } from '@/components/ui';
import { day } from '@/lib/api';
import { useGet } from '@/lib/hooks';

interface Sub {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  plan: string;
  pricePaise: number;
  status: string;
  cancelAtPeriodEnd: boolean;
  since: string;
  currentPeriodEnd: string | null;
}
export default function Subscribers() {
  const q = useGet<Page<Sub>>('/creators/me/subscribers?limit=50');
  return (
    <>
      <Heading title="Subscribers" />
      <Loaded q={q}>
        {({ items }) => (
          <Table
            head={['Subscriber', 'Membership', 'Status', 'Since', 'Paid until']}
            empty="No subscribers yet"
          >
            {items.map((s) => (
              <tr key={s.id}>
                <td>
                  <span className="flex items-center gap-3">
                    <Avatar src={s.avatarUrl} name={s.displayName} />
                    {s.handle}
                  </span>
                </td>
                <td>
                  {s.plan}, {formatInr(s.pricePaise)}
                </td>
                <td>
                  <Status value={s.status} />
                  {s.cancelAtPeriodEnd && s.status === 'ACTIVE' && (
                    <span className="block text-dim">Not renewing</span>
                  )}
                </td>
                <td>{day(s.since)}</td>
                <td>{day(s.currentPeriodEnd)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
    </>
  );
}
