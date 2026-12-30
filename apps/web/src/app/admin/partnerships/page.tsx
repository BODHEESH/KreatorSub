'use client';
import type { Page } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiForm, str } from '@/components/form';
import { Area, Button, Heading, Loaded, Pick, Sheet, Status, Table } from '@/components/ui';
import { api } from '@/lib/api';
import { useGet } from '@/lib/hooks';

interface Row {
  id: string;
  creatorId: string;
  creator: string;
  manager: string;
  status: string;
  notes: string;
  checklist: { label: string; done: boolean }[];
}
const KEY = '/admin/partnerships';
export default function Partnerships() {
  const q = useGet<Row[]>(KEY);
  const creators = useGet<Page<{ id: string; displayName: string }>>('/admin/creators?limit=50');
  const client = useQueryClient();
  const [edit, setEdit] = useState<Row | 'new' | null>(null);
  const row = edit === 'new' ? null : edit;
  return (
    <>
      <Heading title="Partnerships">
        <Button onClick={() => setEdit('new')}>Add partnership</Button>
      </Heading>
      <p className="mb-6 text-sm text-dim">
        Assisted onboarding for selected creators. It gives them support, never extra permissions.
      </p>
      <Loaded q={q}>
        {(rows) => (
          <Table head={['Creator', 'Manager', 'Stage', 'Checklist', '']} empty="No partnerships yet">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="font-semibold">{r.creator}</td>
                <td>{r.manager}</td>
                <td>
                  <Status value={r.status} />
                </td>
                <td>
                  {r.checklist.filter((i) => i.done).length} of {r.checklist.length} done
                </td>
                <td>
                  <Button tone="quiet" onClick={() => setEdit(r)}>
                    Edit
                  </Button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      {edit && (
        <Sheet title={row ? row.creator : 'Add partnership'} onClose={() => setEdit(null)}>
          <div className="p-5">
            <ApiForm
              button="Save partnership"
              submit={async (d) => {
                const checklist = str(d, 'checklist')
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean)
                  .map((l) => ({ label: l.replace(/^\[x\]\s*/i, ''), done: /^\[x\]/i.test(l) }));
                await api(KEY, {
                  body: {
                    creatorId: row?.creatorId ?? str(d, 'creatorId'),
                    status: str(d, 'status'),
                    notes: str(d, 'notes'),
                    checklist,
                  },
                });
                await client.invalidateQueries({ queryKey: [KEY] });
                setEdit(null);
              }}
            >
              {() => (
                <>
                  {!row && (
                    <Pick
                      label="Creator"
                      name="creatorId"
                      options={(creators.data?.items ?? []).map((c): [string, string] => [
                        c.id,
                        c.displayName,
                      ])}
                    />
                  )}
                  <Pick
                    label="Stage"
                    name="status"
                    value={row?.status}
                    options={[
                      ['PROSPECT', 'Prospect'],
                      ['ONBOARDING', 'Onboarding'],
                      ['ACTIVE', 'Active'],
                      ['ENDED', 'Ended'],
                    ]}
                  />
                  <Area
                    label="Checklist"
                    name="checklist"
                    rows={5}
                    hint="One step per line. Start a finished step with [x]. The creator sees this."
                    defaultValue={
                      row
                        ? row.checklist.map((i) => `${i.done ? '[x] ' : ''}${i.label}`).join('\n')
                        : 'Page set up\nFirst membership added\nThree reels uploaded\nIdentity verified'
                    }
                  />
                  <Area label="Private notes" name="notes" defaultValue={row?.notes} />
                </>
              )}
            </ApiForm>
          </div>
        </Sheet>
      )}
    </>
  );
}
