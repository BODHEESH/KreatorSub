'use client';
import type { Page, Role } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Decide } from '@/components/decide';
import { useFind } from '@/components/find';
import { ApiForm, str } from '@/components/form';
import { Button, Field, Heading, Loaded, Sheet, Status, Table } from '@/components/ui';
import { api, day, words } from '@/lib/api';
import { useGet, useMe } from '@/lib/hooks';

interface Row {
  id: string;
  email: string;
  handle: string;
  displayName: string;
  roles: Role[];
  status: string;
  mfa: boolean;
  createdAt: string;
}
export default function Users() {
  const { q, box } = useFind('Find by email or username');
  const key = `/admin/users?limit=50&q=${q}`;
  const list = useGet<Page<Row>>(key);
  const { me } = useMe();
  const client = useQueryClient();
  const [edit, setEdit] = useState<Row | null>(null);
  return (
    <>
      <Heading title="Users">{box}</Heading>
      <Loaded q={list}>
        {({ items }) => (
          <Table head={['User', 'Joined', 'Roles', 'Status', 'Actions']} empty="No users found">
            {items.map((u) => (
              <tr key={u.id}>
                <td>
                  <span className="font-semibold">{u.handle}</span>
                  <span className="block text-dim">{u.email}</span>
                </td>
                <td>{day(u.createdAt)}</td>
                <td>{u.roles.map(words).join(', ') || 'Subscriber'}</td>
                <td>
                  <Status value={u.status} />
                </td>
                <td>
                  {u.id !== me?.id && u.status !== 'DELETED' && (
                    <div className="flex flex-wrap gap-2">
                      <Button tone="quiet" onClick={() => setEdit(u)}>
                        Roles
                      </Button>
                      {u.status === 'ACTIVE' ? (
                        <Decide
                          label="Suspend"
                          title={`Suspend ${u.handle}`}
                          tone="danger"
                          path={`/admin/users/${u.id}/status`}
                          body={{ status: 'SUSPENDED' }}
                          refresh={[key]}
                          done="User suspended"
                        />
                      ) : (
                        <Decide
                          label="Restore"
                          title={`Restore ${u.handle}`}
                          path={`/admin/users/${u.id}/status`}
                          body={{ status: 'ACTIVE' }}
                          refresh={[key]}
                          done="User restored"
                        />
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Loaded>
      {edit && (
        <Sheet title={`Roles for ${edit.handle}`} onClose={() => setEdit(null)}>
          <div className="p-5">
            <ApiForm
              button="Save roles"
              submit={async (d) => {
                await api(`/admin/users/${edit.id}/roles`, {
                  method: 'PUT',
                  body: { roles: d.getAll('role'), reason: str(d, 'reason') },
                });
                await client.invalidateQueries({ queryKey: [key] });
                setEdit(null);
              }}
            >
              {(e) => (
                <>
                  {(['MODERATOR', 'FINANCE', 'ADMIN'] as const).map((r) => (
                    <label key={r} className="flex items-center gap-3">
                      <input type="checkbox" name="role" value={r} defaultChecked={edit.roles.includes(r)} />
                      {words(r)}
                    </label>
                  ))}
                  <Field
                    label="Reason"
                    name="reason"
                    hint="Kept in the audit log. The user is logged out."
                    error={e.reason}
                  />
                </>
              )}
            </ApiForm>
          </div>
        </Sheet>
      )}
    </>
  );
}
