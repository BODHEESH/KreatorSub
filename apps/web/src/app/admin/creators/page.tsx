'use client';
import type { Page } from '@kreator/contracts';
import { useState } from 'react';
import { Decide } from '@/components/decide';
import { useFind } from '@/components/find';
import { Button, Heading, Loaded, Sheet, Status, Table } from '@/components/ui';
import { api, day, errorText, words } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

interface Row {
  id: string;
  slug: string;
  displayName: string;
  category: string;
  status: string;
  verification: string;
  hasIdentity: boolean;
  createdAt: string;
}
interface Identity {
  legalName: string;
  documentType: string;
  documentLast4: string;
}
export default function Creators() {
  const { q, box } = useFind('Find a creator');
  const key = `/admin/creators?limit=50&q=${q}`;
  const list = useGet<Page<Row>>(key);
  const say = useUi((s) => s.say);
  const [identity, setIdentity] = useState<Identity | null>(null);
  return (
    <>
      <Heading title="Creators">{box}</Heading>
      <Loaded q={list}>
        {({ items }) => (
          <Table head={['Creator', 'Applied', 'Account', 'Identity', 'Actions']} empty="No creators found">
            {items.map((c) => {
              const act = (decision: string) => ({
                path: `/admin/creators/${c.id}/review`,
                body: { decision },
                refresh: [key],
              });
              return (
                <tr key={c.id}>
                  <td>
                    <a className="font-semibold hover:underline" href={`/c/${c.slug}`}>
                      {c.displayName}
                    </a>
                    <span className="block text-dim">
                      @{c.slug}, {c.category}
                    </span>
                  </td>
                  <td>{day(c.createdAt)}</td>
                  <td>
                    <Status value={c.status} />
                  </td>
                  <td>
                    <Status value={c.verification} />
                  </td>
                  <td>
                    <div className="flex flex-wrap gap-2">
                      {c.status !== 'APPROVED' && (
                        <Decide
                          label="Approve"
                          title={`Approve ${c.displayName}`}
                          tone="primary"
                          {...act('APPROVE')}
                          done="Creator approved"
                        />
                      )}
                      {c.status === 'PENDING' && (
                        <Decide
                          label="Reject"
                          title={`Reject ${c.displayName}`}
                          tone="danger"
                          {...act('REJECT')}
                          done="Application rejected"
                        />
                      )}
                      {c.status === 'APPROVED' && (
                        <Decide
                          label="Suspend"
                          title={`Suspend ${c.displayName}`}
                          tone="danger"
                          {...act('SUSPEND')}
                          done="Creator suspended"
                        />
                      )}
                      {c.hasIdentity && (
                        <Button
                          tone="quiet"
                          onClick={() =>
                            void api<Identity>(`/admin/creators/${c.id}/identity`).then(setIdentity, (e) =>
                              say(errorText(e)),
                            )
                          }
                        >
                          View identity
                        </Button>
                      )}
                      {c.verification === 'PENDING' && (
                        <>
                          <Decide
                            label="Verify"
                            title={`Verify ${c.displayName}`}
                            {...act('VERIFY')}
                            done="Identity verified"
                          />
                          <Decide
                            label="Not verified"
                            tone="danger"
                            {...act('REJECT_VERIFICATION')}
                            done="Verification rejected"
                          />
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Loaded>
      {identity && (
        <Sheet title="Identity" onClose={() => setIdentity(null)}>
          <dl className="space-y-3 p-5">
            <div>
              <dt className="text-sm text-dim">Legal name</dt>
              <dd>{identity.legalName}</dd>
            </div>
            <div>
              <dt className="text-sm text-dim">Document</dt>
              <dd>
                {words(identity.documentType)}, ending {identity.documentLast4}
              </dd>
            </div>
          </dl>
        </Sheet>
      )}
    </>
  );
}
