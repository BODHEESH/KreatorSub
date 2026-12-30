'use client';
import type { Page } from '@kreator/contracts';
import { useFind } from '@/components/find';
import { Heading, Loaded, Table } from '@/components/ui';
import { dateTime } from '@/lib/api';
import { useGet } from '@/lib/hooks';

interface Row {
  id: string;
  actor: string;
  action: string;
  resource: string;
  detail: Record<string, unknown>;
  createdAt: string;
}
export default function Audit() {
  const { q, box } = useFind('Find an action or item');
  const list = useGet<Page<Row>>(`/admin/audit-logs?limit=50&q=${q}`);
  return (
    <>
      <Heading title="Audit log">{box}</Heading>
      <Loaded q={list}>
        {({ items }) => (
          <Table head={['When', 'Who', 'Action', 'Item', 'Detail']} empty="Nothing recorded">
            {items.map((r) => (
              <tr key={r.id}>
                <td>{dateTime(r.createdAt)}</td>
                <td>{r.actor}</td>
                <td>{r.action}</td>
                <td className="break-all">{r.resource}</td>
                <td className="max-w-xs break-words text-dim">
                  {Object.keys(r.detail).length ? JSON.stringify(r.detail) : ''}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
    </>
  );
}
