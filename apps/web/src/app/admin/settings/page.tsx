'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Field, Heading, Loaded } from '@/components/ui';
import { api } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

const KEY = '/admin/settings';
export default function Settings() {
  const q = useGet<{ commissionBps: number; graceDays: number }>(KEY);
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  return (
    <div className="max-w-md">
      <Heading title="Settings" />
      <Loaded q={q}>
        {(s) => (
          <ApiForm
            button="Save changes"
            submit={async (d) => {
              await api(KEY, {
                method: 'PATCH',
                body: {
                  commissionBps: Math.round(Number(str(d, 'commissionBps')) * 100),
                  graceDays: Number(str(d, 'graceDays')),
                },
              });
              say('Changes saved');
              await client.invalidateQueries({ queryKey: [KEY] });
            }}
          >
            {(e) => (
              <>
                <Field
                  label="Commission, percent"
                  name="commissionBps"
                  type="number"
                  step="0.01"
                  min={0}
                  max={50}
                  defaultValue={s.commissionBps / 100}
                  hint="15 is only the example from the design document. New memberships use the new rate, and existing ones keep theirs."
                  error={e.commissionBps}
                />
                <Field
                  label="Days of access after a failed renewal"
                  name="graceDays"
                  type="number"
                  min={0}
                  max={30}
                  defaultValue={s.graceDays}
                  error={e.graceDays}
                />
              </>
            )}
          </ApiForm>
        )}
      </Loaded>
    </div>
  );
}
