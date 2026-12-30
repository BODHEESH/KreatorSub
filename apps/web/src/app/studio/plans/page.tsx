'use client';
import { formatInr, type PlanView } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Area, Button, Empty, Field, Heading, Loaded } from '@/components/ui';
import { api, count } from '@/lib/api';
import { useAction, useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

const KEY = '/creators/me/plans';
export default function Plans() {
  const q = useGet<(PlanView & { subscribers: number })[]>(KEY);
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  const toggle = useAction(
    (p: PlanView) => api(`/creators/me/plans/${p.id}`, { method: 'PATCH', body: { active: !p.active } }),
    { refresh: [[KEY]] },
  );
  return (
    <div className="max-w-2xl">
      <Heading title="Memberships" />
      <Loaded q={q}>
        {(plans) =>
          !plans.length ? (
            <Empty title="No memberships yet">
              Add one below so people can subscribe to your premium reels.
            </Empty>
          ) : (
            <ul className="space-y-5">
              {plans.map((p) => (
                <li key={p.id} className="flex items-start justify-between gap-4 border-b border-line pb-5">
                  <div>
                    <p className="font-semibold">
                      {p.name} <span className="font-normal text-dim">{formatInr(p.pricePaise)} a month</span>
                    </p>
                    <p className="text-sm text-dim">{p.description}</p>
                    <p className="mt-1 text-sm">
                      {count(p.subscribers)} subscribers{!p.active && ', closed to new ones'}
                    </p>
                  </div>
                  <Button tone="quiet" onClick={() => toggle.mutate(p)}>
                    {p.active ? 'Close' : 'Reopen'}
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      <h2 className="mb-1 mt-10 text-lg font-semibold">Add a membership</h2>
      <p className="mb-4 text-sm text-dim">
        The price cannot change later, because subscribers agree to it. To charge a new price, add a new
        membership and close the old one.
      </p>
      <ApiForm
        resetAfter
        button="Add membership"
        submit={async (d) => {
          await api(KEY, {
            body: {
              name: str(d, 'name'),
              description: str(d, 'description'),
              pricePaise: Math.round(Number(str(d, 'rupees')) * 100),
            },
          });
          say('Membership added');
          await client.invalidateQueries({ queryKey: [KEY] });
        }}
      >
        {(e) => (
          <>
            <Field label="Name" name="name" maxLength={40} error={e.name} />
            <Field
              label="Price a month, in rupees"
              name="rupees"
              type="number"
              inputMode="numeric"
              min={29}
              max={10000}
              error={e.pricePaise}
            />
            <Area label="What subscribers get" name="description" maxLength={300} error={e.description} />
          </>
        )}
      </ApiForm>
    </div>
  );
}
