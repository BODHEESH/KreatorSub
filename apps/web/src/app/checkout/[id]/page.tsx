'use client';
import { formatInr } from '@kreator/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { NeedLogin, PageBody } from '@/components/shell';
import { Button, ButtonLink, Loaded } from '@/components/ui';
import { api, errorText } from '@/lib/api';
import { useGet } from '@/lib/hooks';
import { useUi } from '@/lib/store';

interface Payment {
  id: string;
  status: string;
  amountPaise: number;
  mode: string;
  plan: string;
  creator: { slug: string; displayName: string };
}

function Checkout() {
  const { id } = useParams<{ id: string }>();
  const client = useQueryClient();
  const say = useUi((s) => s.say);
  const [busy, setBusy] = useState(false);
  const q = useGet<Payment>(`/payments/${id}`, true, busy ? 1000 : false);
  async function pay(outcome: 'success' | 'failure') {
    setBusy(true);
    try {
      await api(`/payments/mock/${id}`, { body: { outcome } });
      await client.invalidateQueries();
    } catch (e) {
      say(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Loaded q={q}>
      {(p) =>
        p.status === 'CAPTURED' ? (
          <div className="space-y-4 py-10 text-center">
            <h1 className="text-2xl font-bold">You are subscribed to {p.creator.displayName}</h1>
            <p className="text-dim">Their premium reels are unlocked.</p>
            <div className="flex justify-center gap-3">
              <ButtonLink tone="gold" href={`/c/${p.creator.slug}`}>
                Watch now
              </ButtonLink>
              <ButtonLink tone="quiet" href="/subscriptions">
                Manage
              </ButtonLink>
            </div>
          </div>
        ) : p.status === 'FAILED' ? (
          <div className="space-y-4 py-10 text-center">
            <h1 className="text-2xl font-bold">The payment did not go through</h1>
            <p className="text-dim">You were not charged. You can try again from the creator’s page.</p>
            <ButtonLink href={`/c/${p.creator.slug}`}>Back to {p.creator.displayName}</ButtonLink>
          </div>
        ) : (
          <div className="space-y-6">
            <p className="rounded-lg bg-marigold px-4 py-3 text-sm font-semibold text-black">
              Test mode. This page stands in for a real payment provider and no money moves.
            </p>
            <div>
              <h1 className="text-2xl font-bold">{p.plan}</h1>
              <p className="text-dim">{p.creator.displayName}</p>
            </div>
            <p>
              <span className="text-3xl font-bold">{formatInr(p.amountPaise)}</span>{' '}
              <span className="text-dim">every month until you cancel</span>
            </p>
            {p.mode === 'mock' ? (
              <div className="space-y-3">
                <Button tone="gold" className="w-full" busy={busy} onClick={() => void pay('success')}>
                  Approve test payment
                </Button>
                <Button tone="quiet" className="w-full" disabled={busy} onClick={() => void pay('failure')}>
                  Make the payment fail
                </Button>
              </div>
            ) : (
              <p>Waiting for the payment provider to confirm.</p>
            )}
          </div>
        )
      }
    </Loaded>
  );
}
export default function CheckoutPage() {
  return (
    <PageBody>
      <NeedLogin why="Log in to finish subscribing">
        <Checkout />
      </NeedLogin>
    </PageBody>
  );
}
