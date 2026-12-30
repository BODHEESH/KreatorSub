'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useUi } from '@/lib/store';
import { ApiForm, str } from './form';
import { Button, Field, Sheet } from './ui';

/** A staff decision. Always asks for a reason, which is kept in the audit log. */
export function Decide({
  label,
  title,
  tone = 'quiet',
  path,
  body,
  method = 'POST',
  refresh,
  done,
  extra,
}: {
  label: string;
  title?: string;
  tone?: 'quiet' | 'danger' | 'primary';
  path: string;
  body: object;
  method?: string;
  refresh: string[];
  done: string;
  extra?: { name: string; label: string; type?: string; value?: string; map: (v: string) => object };
}) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  return (
    <>
      <Button tone={tone} onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open && (
        <Sheet title={title ?? label} onClose={() => setOpen(false)}>
          <div className="p-5">
            <ApiForm
              button={label}
              tone={tone === 'danger' ? 'danger' : 'primary'}
              submit={async (d) => {
                await api(path, {
                  method,
                  body: { ...body, reason: str(d, 'reason'), ...extra?.map(str(d, extra.name)) },
                });
                await Promise.all(refresh.map((k) => client.invalidateQueries({ queryKey: [k] })));
                say(done);
                setOpen(false);
              }}
            >
              {(e) => (
                <>
                  {extra && (
                    <Field
                      label={extra.label}
                      name={extra.name}
                      type={extra.type}
                      step="0.01"
                      defaultValue={extra.value}
                      error={e[extra.name] ?? e.amountPaise}
                    />
                  )}
                  <Field
                    label="Reason"
                    name="reason"
                    maxLength={500}
                    hint="Kept in the audit log"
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
