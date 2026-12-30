import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountBalance, ACCOUNTS } from '../../packages/database/dist/index.js';
import { expireMemberships, runDeletions } from '../../apps/workers/dist/maintenance.js';
import { PASSWORD, startApi, type Api } from './helpers.js';

let api: Api;
beforeAll(async () => {
  api = await startApi();
});
afterAll(async () => {
  const [debit, credit] = await api.ledgerTotals();
  await api.stop();
  expect(debit).toBe(credit);
  expect(debit).toBeGreaterThan(0);
});

const owed = (creatorId: string) => accountBalance(api.db, ACCOUNTS.creatorPayable(creatorId));
const pair = () => Promise.all([api.creator(), api.person()]);
const membership = (id: string) => api.db.membership.findUniqueOrThrow({ where: { id } });
async function deliver(event: object, signature?: string) {
  const raw = Buffer.from(JSON.stringify({ eventId: randomUUID(), currency: 'INR', ...event }));
  const res = await fetch(`${api.origin}/api/v1/payments/webhook/provider`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-mock-signature': signature ?? api.provider.sign(raw) },
    body: raw,
  });
  return res.status;
}

describe('checkout', () => {
  it('starting a checkout gives no access; the signed event does', async () => {
    const [creator, fan] = await pair();
    const id = await api.checkout(fan, creator.planId);
    expect(
      (await api.db.payment.findUniqueOrThrow({ where: { id }, include: { membership: true } })).membership
        .status,
    ).toBe('PENDING');
    await fan.post(`/payments/mock/${id}`, { outcome: 'success' });
    const p = await api.db.payment.findUniqueOrThrow({ where: { id }, include: { membership: true } });
    expect(p).toMatchObject({
      status: 'CAPTURED',
      commissionPaise: 2985,
      creatorPaise: 16_915,
      membership: { status: 'ACTIVE' },
    });
    expect(await owed(creator.creatorId)).toBe(16_915);
  });
  it('a declined payment gives no access and records no money', async () => {
    const [creator, fan] = await pair();
    const id = await api.checkout(fan, creator.planId);
    await fan.post(`/payments/mock/${id}`, { outcome: 'failure' });
    expect(
      (await api.db.payment.findUniqueOrThrow({ where: { id }, include: { membership: true } })).membership
        .status,
    ).toBe('CANCELLED');
    expect(await owed(creator.creatorId)).toBe(0);
  });
  it('repeating a request with the same key makes one payment', async () => {
    const [creator, fan] = await pair();
    const body = { planId: creator.planId, idempotencyKey: randomUUID() };
    const replies = await Promise.all([1, 2, 3].map(() => fan.post('/memberships/checkout', body)));
    expect(new Set(replies.filter((r) => r.status === 201).map((r) => r.body.paymentId)).size).toBe(1);
    expect(await api.db.payment.count({ where: { userId: fan.id } })).toBe(1);
  });
  it('pressing pay twice charges once', async () => {
    const [creator, fan] = await pair();
    const id = await api.checkout(fan, creator.planId);
    await Promise.all([1, 2, 3].map(() => fan.post(`/payments/mock/${id}`, { outcome: 'success' })));
    expect(await api.db.payment.count({ where: { userId: fan.id } })).toBe(1);
    expect(await owed(creator.creatorId)).toBe(16_915);
  });
  it('two paid checkouts keep one membership and stop the other from billing', async () => {
    const [creator, fan] = await pair();
    const [a, b] = [await api.checkout(fan, creator.planId), await api.checkout(fan, creator.planId)];
    await Promise.all([a, b].map((id) => fan.post(`/payments/mock/${id}`, { outcome: 'success' })));
    const rows = await api.db.membership.findMany({ where: { userId: fan.id }, include: { mandate: true } });
    expect(rows.map((r) => r.status).sort()).toEqual(['ACTIVE', 'CANCELLED']);
    await api.webhooks.stopBilling();
    const after = await api.db.membership.findMany({ where: { userId: fan.id }, include: { mandate: true } });
    expect(after.map((r) => `${r.status} ${r.mandate!.status}`).sort()).toEqual([
      'ACTIVE ACTIVE',
      'CANCELLED REVOKED',
    ]);
  });
  it('nobody can subscribe to themselves or twice', async () => {
    const [creator, fan] = await pair();
    expect(
      (await creator.post('/memberships/checkout', { planId: creator.planId, idempotencyKey: randomUUID() }))
        .body.error.code,
    ).toBe('OWN_ACCOUNT');
    await api.subscribe(fan, creator.planId);
    expect(
      (await fan.post('/memberships/checkout', { planId: creator.planId, idempotencyKey: randomUUID() })).body
        .error.code,
    ).toBe('ALREADY_SUBSCRIBED');
  });
});

describe('provider events', () => {
  it('forged events are refused and leave no trace', async () => {
    const eventId = randomUUID();
    expect(await deliver({ eventId, type: 'charge.succeeded' }, 'f'.repeat(64))).toBe(401);
    expect(await api.db.webhookEvent.count({ where: { eventId } })).toBe(0);
  });
  it('the same event delivered many times at once counts once', async () => {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    const event = {
      eventId: randomUUID(),
      type: 'charge.succeeded',
      mandateRef: p.membership.mandate!.providerRef,
      providerPaymentId: `r_${randomUUID()}`,
      amountPaise: 19_900,
    };
    expect(await Promise.all(Array.from({ length: 6 }, () => deliver(event)))).toEqual(Array(6).fill(200));
    await deliver({ ...event, eventId: randomUUID() });
    expect(await owed(creator.creatorId)).toBe(2 * 16_915);
  });
  it('a charge for the wrong amount is held for a person, not applied', async () => {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    const eventId = randomUUID();
    await deliver({
      eventId,
      type: 'charge.succeeded',
      mandateRef: p.membership.mandate!.providerRef,
      providerPaymentId: `r_${randomUUID()}`,
      amountPaise: 1,
    });
    expect(await api.db.webhookEvent.findFirstOrThrow({ where: { eventId } })).toMatchObject({
      processedAt: null,
      attempts: 1,
    });
    expect(await owed(creator.creatorId)).toBe(16_915);
  });
  it('an event that arrives too early is applied on a later try', async () => {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    const early = `r_${randomUUID()}`;
    const eventId = randomUUID();
    await deliver({
      eventId,
      type: 'dispute.opened',
      providerPaymentId: early,
      disputeId: randomUUID(),
      amountPaise: 19_900,
    });
    await deliver({
      type: 'charge.succeeded',
      mandateRef: p.membership.mandate!.providerRef,
      providerPaymentId: early,
      amountPaise: 19_900,
    });
    await api.db.webhookEvent.updateMany({
      where: { eventId },
      data: { receivedAt: new Date(Date.now() - 60_000) },
    });
    await api.webhooks.retryPending();
    expect((await api.db.payment.findUniqueOrThrow({ where: { providerPaymentId: early } })).status).toBe(
      'DISPUTED',
    );
  });
  it('failed renewal keeps access for the grace period, then ends it', async () => {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    await deliver({
      type: 'charge.failed',
      mandateRef: p.membership.mandate!.providerRef,
      providerPaymentId: `r_${randomUUID()}`,
    });
    expect((await membership(p.membershipId)).status).toBe('PAST_DUE');
    await api.db.membership.update({
      where: { id: p.membershipId },
      data: { currentPeriodEnd: new Date(Date.now() - 4 * 86_400_000) },
    });
    await expireMemberships(api.db);
    expect((await membership(p.membershipId)).status).toBe('EXPIRED');
  });
  it('cancelling keeps the paid time', async () => {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    expect((await fan.post(`/memberships/${p.membershipId}/cancel`)).status).toBe(204);
    expect(await membership(p.membershipId)).toMatchObject({ status: 'ACTIVE', cancelAtPeriodEnd: true });
  });
});

describe('refunds and disputes', () => {
  it('partial then full refund returns every paisa, ends access and stops billing', async () => {
    const [[creator, fan], finance] = await Promise.all([pair(), api.staff('FINANCE')]);
    const p = await api.subscribe(fan, creator.planId);
    const refund = (amountPaise: number, idempotencyKey: string = randomUUID()) =>
      finance.post(`/admin/payments/${p.id}/refund`, {
        amountPaise,
        reason: 'Asked for a refund',
        idempotencyKey,
      });
    const key = randomUUID();
    expect((await refund(5_000, key)).body.status).toBe('PROCESSED');
    await refund(5_000, key);
    expect((await api.db.payment.findUniqueOrThrow({ where: { id: p.id } })).refundedPaise).toBe(5_000);
    expect((await membership(p.membershipId)).status).toBe('ACTIVE');
    expect((await refund(14_901)).body.error.code).toBe('TOO_MUCH');
    const both = await Promise.all([refund(14_900), refund(14_900)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await owed(creator.creatorId)).toBe(0);
    expect((await membership(p.membershipId)).status).toBe('CANCELLED');
    await api.webhooks.stopBilling();
    expect(
      (await api.db.paymentMandate.findUniqueOrThrow({ where: { membershipId: p.membershipId } })).status,
    ).toBe('REVOKED');
  });
  it('a dispute holds the money, and winning gives it back', async () => {
    const [[creator, fan], finance] = await Promise.all([pair(), api.staff('FINANCE')]);
    const p = await api.subscribe(fan, creator.planId);
    const simulate = (event: string) => finance.post(`/admin/payments/${p.id}/simulate`, { event });
    await simulate('dispute_opened');
    expect(await owed(creator.creatorId)).toBe(0);
    await simulate('dispute_won');
    expect(await owed(creator.creatorId)).toBe(16_915);
    await simulate('dispute_opened');
    await simulate('dispute_lost');
    expect(await owed(creator.creatorId)).toBe(0);
    expect((await membership(p.membershipId)).status).toBe('CANCELLED');
  });
});

describe('payouts and the books', () => {
  async function earning() {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    await api.db.creator.update({ where: { id: creator.creatorId }, data: { verification: 'VERIFIED' } });
    await creator.put('/creator/payout-account', { holderName: 'Test Person', upiId: 'someone@okbank' });
    return { creator, fan, p };
  }
  it('cannot be overdrawn by parallel requests', async () => {
    const { creator } = await earning();
    const r = await Promise.all(
      [1, 2, 3].map(() => creator.post('/creator/payouts', { amountPaise: 16_000 })),
    );
    expect(r.map((x) => x.status).sort()).toEqual([201, 409, 409]);
    expect(await owed(creator.creatorId)).toBe(915);
  });
  it('goes request, approve, paid; rejection returns the money', async () => {
    const [{ creator }, finance] = await Promise.all([earning(), api.staff('FINANCE')]);
    const decide = (id: string, decision: string, extra = {}) =>
      finance.post(`/admin/payouts/${id}/decision`, { decision, reason: 'Checked the details', ...extra });
    const a = (await creator.post('/creator/payouts', { amountPaise: 10_000 })).body.id;
    expect((await decide(a, 'MARK_PAID', { reference: 'UTR1' })).status).toBe(409);
    expect((await decide(a, 'REJECT')).status).toBe(204);
    expect(await owed(creator.creatorId)).toBe(16_915);
    const b = (await creator.post('/creator/payouts', { amountPaise: 16_915 })).body.id;
    expect((await decide(b, 'APPROVE')).status).toBe(204);
    expect((await decide(b, 'MARK_PAID')).status).toBe(422);
    expect((await decide(b, 'MARK_PAID', { reference: 'UTR1' })).status).toBe(204);
    expect((await decide(b, 'MARK_PAID', { reference: 'UTR1' })).status).toBe(409);
    expect(await owed(creator.creatorId)).toBe(0);
  });
  it('bank details are encrypted at rest and masked to everyone else', async () => {
    const { creator } = await earning();
    const row = await api.db.payoutAccount.findUniqueOrThrow({ where: { creatorId: creator.creatorId } });
    expect(JSON.stringify(row)).not.toContain('someone@okbank');
    expect(JSON.stringify((await creator.get('/creator/payouts')).body)).not.toContain('someone@');
  });
  it('settlement files match once and flag differences', async () => {
    const [{ p }, finance] = await Promise.all([earning(), api.staff('FINANCE')]);
    const net = p.amountPaise - p.feePaise - p.feeTaxPaise;
    const csv = `provider_payment_id,amount_paise,settled_paise\n${p.providerPaymentId},${p.amountPaise},${net}\nnot_ours,100,90`;
    expect((await finance.post('/admin/reconciliation', { csv })).body).toMatchObject({
      matched: 1,
      unknown: ['not_ours'],
    });
    expect((await finance.post('/admin/reconciliation', { csv })).body).toMatchObject({
      matched: 0,
      alreadySettled: 1,
    });
    expect((await finance.get('/admin/reconciliation')).body).toMatchObject({
      balanced: true,
      paymentsWithoutLedger: [],
    });
  });
  it('the database itself refuses edited or unbalanced books', async () => {
    const entry = await api.db.ledgerEntry.findFirstOrThrow();
    await expect(
      api.db.ledgerEntry.update({ where: { id: entry.id }, data: { debitPaise: 1 } }),
    ).rejects.toThrow();
    await expect(api.db.ledgerEntry.delete({ where: { id: entry.id } })).rejects.toThrow();
    await expect(
      api.db.ledgerTransaction.create({
        data: {
          kind: 'test',
          reference: randomUUID(),
          description: '',
          entries: { create: [{ accountId: entry.accountId, debitPaise: 5, creditPaise: 0 }] },
        },
      }),
    ).rejects.toThrow();
    await expect(api.db.auditLog.deleteMany()).rejects.toThrow();
  });
});

describe('deleting an account', () => {
  it('erases the person, keeps the financial record and stops billing', async () => {
    const [creator, fan] = await pair();
    const p = await api.subscribe(fan, creator.planId);
    expect((await fan.post('/me/deletion', { password: 'wrong' })).status).toBe(401);
    expect((await fan.post('/me/deletion', { password: PASSWORD })).status).toBe(201);
    expect((await creator.post('/me/deletion', { password: PASSWORD })).body.error.code).toBe(
      'HAS_SUBSCRIBERS',
    );
    await runDeletions(api.db, api.storage, new Date(Date.now() + 15 * 86_400_000));
    const u = await api.db.user.findUniqueOrThrow({ where: { id: fan.id } });
    expect(JSON.stringify(u)).not.toContain(fan.email);
    expect(u.status).toBe('DELETED');
    expect((await api.db.payment.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('CAPTURED');
    await api.webhooks.stopBilling();
    expect(
      (await api.db.paymentMandate.findUniqueOrThrow({ where: { membershipId: p.membershipId } })).status,
    ).toBe('REVOKED');
    expect((await creator.post('/me/deletion', { password: PASSWORD })).body.error.code).toBe('HAS_BALANCE');
  });
});
