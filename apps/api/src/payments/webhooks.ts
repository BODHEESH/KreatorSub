import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { addMonth, splitCharge, splitRefund } from '@kreator/contracts';
import {
  ACCOUNTS,
  audit,
  lockKey,
  notify,
  postLedger,
  type Membership,
  type Payment,
  type Prisma,
  type Tx,
} from '@kreator/database';
import { Core } from '../common/core.js';
import { AppError } from '../common/errors.js';
import {
  createProvider,
  MockProvider,
  type Headers,
  type PaymentEvent,
  type PaymentProvider,
} from './provider.js';

const MAX_ATTEMPTS = 10;

/** Receives provider events: verify, store once, then apply in one database transaction. */
@Injectable()
export class WebhookService implements OnModuleInit, OnModuleDestroy {
  readonly provider: PaymentProvider;
  private timer?: NodeJS.Timeout;
  constructor(private readonly core: Core) {
    this.provider = createProvider(core.config);
    if (this.provider instanceof MockProvider)
      this.provider.deliver = (raw, headers) => this.receive(raw, headers);
  }
  onModuleInit() {
    this.timer = setInterval(() => {
      for (const task of [() => this.retryPending(), () => this.stopBilling()])
        void task().catch((e) => console.error('payment upkeep:', (e as Error).message));
    }, 30_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async receive(raw: Buffer, headers: Headers) {
    const event = this.provider.parseWebhook(raw, headers);
    if (!event) throw new AppError(401, 'BAD_SIGNATURE', 'The webhook signature is not valid');
    const key = { provider: this.provider.name, eventId: event.eventId };
    await this.core.db.webhookEvent.createMany({
      data: [{ ...key, type: event.type, payload: event as unknown as Prisma.InputJsonObject }],
      skipDuplicates: true,
    });
    const row = await this.core.db.webhookEvent.findUniqueOrThrow({ where: { provider_eventId: key } });
    // Once stored we own it. A processing error is retried here, not by the provider.
    if (!row.processedAt) await this.process(row.id);
    return { received: true };
  }

  async retryPending() {
    const rows = await this.core.db.webhookEvent.findMany({
      where: {
        processedAt: null,
        attempts: { lt: MAX_ATTEMPTS },
        receivedAt: { lt: new Date(Date.now() - 5_000) },
      },
      orderBy: { receivedAt: 'asc' },
      take: 50,
    });
    for (const r of rows) await this.process(r.id);
  }

  /**
   * Nobody may be charged again for access they no longer have. This covers full refunds, lost
   * disputes, duplicate checkouts, deleted accounts and suspended creators, and retries until the
   * provider confirms.
   */
  async stopBilling() {
    const stale = await this.core.db.paymentMandate.findMany({
      where: {
        status: 'ACTIVE',
        membership: {
          OR: [
            { status: { in: ['CANCELLED', 'EXPIRED'] } },
            { creator: { status: { in: ['SUSPENDED', 'REJECTED'] } } },
          ],
        },
      },
      take: 50,
    });
    for (const m of stale) {
      try {
        await this.provider.cancelMandate(m.providerRef, false);
      } catch (e) {
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'could not stop billing',
            mandate: m.id,
            error: (e as Error).message,
          }),
        );
        continue;
      }
      await this.core.db.$transaction(async (tx) => {
        await tx.paymentMandate.update({ where: { id: m.id }, data: { status: 'REVOKED' } });
        await tx.membership.updateMany({
          where: { id: m.membershipId, status: { in: ['ACTIVE', 'PAST_DUE'] } },
          data: { cancelAtPeriodEnd: true },
        });
        await audit(tx, { action: 'mandate.stopped', resource: `membership:${m.membershipId}` });
      });
    }
    return stale.length;
  }

  async process(id: string): Promise<boolean> {
    try {
      await this.core.db.$transaction(
        async (tx) => {
          await lockKey(tx, `webhook:${id}`);
          const row = await tx.webhookEvent.findUniqueOrThrow({ where: { id } });
          if (row.processedAt) return;
          await this.apply(tx, row.payload as unknown as PaymentEvent);
          await tx.webhookEvent.update({
            where: { id },
            data: { processedAt: new Date(), attempts: { increment: 1 }, lastError: null },
          });
        },
        { timeout: 15_000 },
      );
      return true;
    } catch (e) {
      const lastError = String((e as Error).message).slice(0, 500);
      console.error(JSON.stringify({ level: 'error', msg: 'webhook not applied', id, error: lastError }));
      await this.core.db.webhookEvent.updateMany({
        where: { id, processedAt: null },
        data: { attempts: { increment: 1 }, lastError },
      });
      return false;
    }
  }

  private async apply(tx: Tx, e: PaymentEvent) {
    switch (e.type) {
      case 'charge.succeeded':
      case 'charge.failed':
      case 'mandate.revoked': {
        const mandate = await tx.paymentMandate.findUnique({ where: { providerRef: e.mandateRef ?? '' } });
        if (!mandate) throw new Error('unknown mandate');
        await lockKey(tx, `membership:${mandate.membershipId}`);
        const m = await tx.membership.findUniqueOrThrow({
          where: { id: mandate.membershipId },
          include: { creator: true },
        });
        if (e.type === 'charge.succeeded') return this.charged(tx, e, m);
        if (e.type === 'charge.failed') return this.chargeFailed(tx, e, m);
        return this.revoked(tx, m);
      }
      case 'refund.processed':
      case 'refund.failed':
      case 'dispute.opened':
      case 'dispute.won':
      case 'dispute.lost': {
        const found = await tx.payment.findUnique({
          where: { providerPaymentId: e.providerPaymentId ?? '' },
        });
        if (!found) throw new Error('unknown payment');
        await lockKey(tx, `payment:${found.id}`);
        const p = await tx.payment.findUniqueOrThrow({ where: { id: found.id } });
        if (e.type.startsWith('refund')) return this.refunded(tx, e, p);
        if (e.type === 'dispute.opened') return this.disputeOpened(tx, e, p);
        return this.disputeClosed(tx, e, p);
      }
      case 'ignored':
        return;
    }
  }

  private async charged(
    tx: Tx,
    e: PaymentEvent,
    m: Membership & { creator: { displayName: string; slug: string; userId: string } },
  ) {
    if (!e.providerPaymentId) throw new Error('charge without a payment id');
    if (e.amountPaise !== m.pricePaise || e.currency !== 'INR')
      throw new Error('charged amount does not match the membership price');
    const known = await tx.payment.findUnique({ where: { providerPaymentId: e.providerPaymentId } });
    if (known?.capturedAt) return;

    const now = new Date();
    const split = splitCharge(m.pricePaise, m.commissionBps);
    const captured = {
      providerPaymentId: e.providerPaymentId,
      status: 'CAPTURED' as const,
      capturedAt: now,
      feePaise: e.feePaise ?? 0,
      feeTaxPaise: e.feeTaxPaise ?? 0,
      commissionPaise: split.commissionPaise,
      creatorPaise: split.creatorPaise,
    };
    const open = known ?? (await tx.payment.findFirst({ where: { membershipId: m.id, status: 'CREATED' } }));
    const payment = open
      ? await tx.payment.update({ where: { id: open.id }, data: captured })
      : await tx.payment.create({
          data: {
            ...captured,
            membershipId: m.id,
            userId: m.userId,
            creatorId: m.creatorId,
            provider: this.provider.name,
            amountPaise: m.pricePaise,
          },
        });

    const cost = captured.feePaise + captured.feeTaxPaise;
    await postLedger(tx, {
      kind: 'charge',
      reference: payment.id,
      description: `Membership payment to ${m.creator.displayName}`,
      lines: [
        { account: ACCOUNTS.clearing, debit: payment.amountPaise - cost },
        { account: ACCOUNTS.fees, debit: captured.feePaise },
        { account: ACCOUNTS.feeTax, debit: captured.feeTaxPaise },
        { account: ACCOUNTS.commission, credit: split.commissionPaise },
        { account: ACCOUNTS.creatorPayable(m.creatorId), creatorId: m.creatorId, credit: split.creatorPaise },
      ],
    });
    await tx.paymentMandate.updateMany({
      where: { membershipId: m.id, status: 'CREATED' },
      data: { status: 'ACTIVE' },
    });

    await lockKey(tx, `subscriber:${m.userId}:${m.creatorId}`);
    const other = await tx.membership.findFirst({
      where: {
        userId: m.userId,
        creatorId: m.creatorId,
        status: { in: ['ACTIVE', 'PAST_DUE'] },
        id: { not: m.id },
      },
    });
    if (other) {
      // Two checkouts were paid. Keep the first, record the money, and leave the refund to a person.
      await tx.membership.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
      await audit(tx, {
        action: 'payment.duplicate_membership',
        resource: `payment:${payment.id}`,
        detail: { keptMembership: other.id },
      });
      return;
    }
    const start = e.periodStart
      ? new Date(e.periodStart)
      : m.currentPeriodEnd && m.currentPeriodEnd > now
        ? m.currentPeriodEnd
        : now;
    const end = e.periodEnd ? new Date(e.periodEnd) : addMonth(start);
    const first = m.status === 'PENDING';
    await tx.membership.update({
      where: { id: m.id },
      data: { status: 'ACTIVE', currentPeriodStart: start, currentPeriodEnd: end },
    });
    await notify(
      tx,
      m.userId,
      'MEMBERSHIP',
      first
        ? `You are now subscribed to ${m.creator.displayName}`
        : `Your membership to ${m.creator.displayName} renewed`,
      `/c/${m.creator.slug}`,
    );
    if (first)
      await notify(tx, m.creator.userId, 'SUBSCRIBER', 'You have a new subscriber', '/studio/subscribers');
  }

  private async chargeFailed(
    tx: Tx,
    e: PaymentEvent,
    m: Membership & { creator: { displayName: string; slug: string } },
  ) {
    if (
      e.providerPaymentId &&
      (await tx.payment.findUnique({ where: { providerPaymentId: e.providerPaymentId } }))
    )
      return;
    const open = await tx.payment.findFirst({ where: { membershipId: m.id, status: 'CREATED' } });
    if (open)
      await tx.payment.update({
        where: { id: open.id },
        data: { status: 'FAILED', providerPaymentId: e.providerPaymentId },
      });
    else
      await tx.payment.create({
        data: {
          membershipId: m.id,
          userId: m.userId,
          creatorId: m.creatorId,
          provider: this.provider.name,
          amountPaise: m.pricePaise,
          status: 'FAILED',
          providerPaymentId: e.providerPaymentId,
        },
      });
    if (m.status === 'ACTIVE') {
      await tx.membership.update({ where: { id: m.id }, data: { status: 'PAST_DUE' } });
      await notify(
        tx,
        m.userId,
        'MEMBERSHIP',
        `Your payment for ${m.creator.displayName} failed. Update it to keep access.`,
        '/subscriptions',
      );
    } else if (m.status === 'PENDING')
      await tx.membership.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
  }

  private async revoked(tx: Tx, m: Membership) {
    await tx.paymentMandate.updateMany({ where: { membershipId: m.id }, data: { status: 'REVOKED' } });
    // Paid time is kept. Only future renewals stop.
    if (m.status === 'PENDING')
      await tx.membership.update({ where: { id: m.id }, data: { status: 'CANCELLED' } });
    else if (m.status === 'ACTIVE' || m.status === 'PAST_DUE')
      await tx.membership.update({ where: { id: m.id }, data: { cancelAtPeriodEnd: true } });
  }

  /** A fully returned payment ends the access it bought. */
  private async endAccess(tx: Tx, p: Payment) {
    const newer = await tx.payment.count({
      where: { membershipId: p.membershipId, capturedAt: { gt: p.capturedAt ?? new Date() } },
    });
    if (!newer)
      await tx.membership.updateMany({
        where: { id: p.membershipId, status: { in: ['ACTIVE', 'PAST_DUE'] } },
        data: { status: 'CANCELLED', currentPeriodEnd: new Date() },
      });
  }

  private async refunded(tx: Tx, e: PaymentEvent, p: Payment) {
    const ours = e.refundId
      ? await tx.refund.findFirst({ where: { id: e.refundId, paymentId: p.id } })
      : await tx.refund.findFirst({ where: { providerRefundId: e.providerRefundId ?? '', paymentId: p.id } });
    if (e.type === 'refund.failed') {
      if (ours?.status === 'PENDING')
        await tx.refund.update({
          where: { id: ours.id },
          data: { status: 'FAILED', providerRefundId: e.providerRefundId },
        });
      return;
    }
    if (ours && ours.status !== 'PENDING') return;
    if (!e.providerRefundId || !e.amountPaise) throw new Error('refund event is missing its id or amount');
    if (ours && ours.amountPaise !== e.amountPaise)
      throw new Error('refunded amount does not match the request');
    const split = splitRefund(
      { grossPaise: p.amountPaise, commissionPaise: p.commissionPaise },
      p.refundedPaise,
      e.amountPaise,
    );
    const refund = ours
      ? await tx.refund.update({
          where: { id: ours.id },
          data: { status: 'PROCESSED', providerRefundId: e.providerRefundId },
        })
      : await tx.refund.create({
          data: {
            paymentId: p.id,
            amountPaise: e.amountPaise,
            reason: 'Started in the provider dashboard',
            status: 'PROCESSED',
            idempotencyKey: e.providerRefundId,
            providerRefundId: e.providerRefundId,
            actorId: p.userId,
          },
        });
    await postLedger(tx, {
      kind: 'refund',
      reference: refund.id,
      description: 'Refund to subscriber',
      lines: [
        { account: ACCOUNTS.commission, debit: split.commissionPaise },
        { account: ACCOUNTS.creatorPayable(p.creatorId), creatorId: p.creatorId, debit: split.creatorPaise },
        { account: ACCOUNTS.clearing, credit: e.amountPaise },
      ],
    });
    const refundedPaise = p.refundedPaise + e.amountPaise;
    const full = refundedPaise === p.amountPaise;
    await tx.payment.update({
      where: { id: p.id },
      data: { refundedPaise, status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED' },
    });
    if (full) await this.endAccess(tx, p);
    await notify(tx, p.userId, 'PAYMENT', 'A refund is on its way to you', '/subscriptions');
  }

  private async disputeOpened(tx: Tx, e: PaymentEvent, p: Payment) {
    if (!e.disputeId) throw new Error('dispute without an id');
    if (await tx.dispute.findUnique({ where: { providerDisputeId: e.disputeId } })) return;
    const amountPaise = Math.min(e.amountPaise ?? p.amountPaise, p.amountPaise - p.refundedPaise);
    const split = splitRefund(
      { grossPaise: p.amountPaise, commissionPaise: p.commissionPaise },
      p.refundedPaise,
      amountPaise,
    );
    const d = await tx.dispute.create({
      data: {
        paymentId: p.id,
        providerDisputeId: e.disputeId,
        amountPaise,
        commissionPaise: split.commissionPaise,
      },
    });
    await tx.payment.update({ where: { id: p.id }, data: { status: 'DISPUTED' } });
    await postLedger(tx, {
      kind: 'dispute_opened',
      reference: d.id,
      description: 'Disputed amount held',
      lines: [
        { account: ACCOUNTS.commission, debit: split.commissionPaise },
        { account: ACCOUNTS.creatorPayable(p.creatorId), creatorId: p.creatorId, debit: split.creatorPaise },
        { account: ACCOUNTS.disputeHold, credit: amountPaise },
      ],
    });
  }

  private async disputeClosed(tx: Tx, e: PaymentEvent, p: Payment) {
    const d = await tx.dispute.findUnique({ where: { providerDisputeId: e.disputeId ?? '' } });
    if (!d) throw new Error('unknown dispute');
    if (d.status !== 'OPEN') return;
    const won = e.type === 'dispute.won';
    await tx.dispute.update({
      where: { id: d.id },
      data: { status: won ? 'WON' : 'LOST', resolvedAt: new Date() },
    });
    await postLedger(tx, {
      kind: won ? 'dispute_won' : 'dispute_lost',
      reference: d.id,
      description: won ? 'Dispute won, hold released' : 'Dispute lost, money returned',
      lines: won
        ? [
            { account: ACCOUNTS.disputeHold, debit: d.amountPaise },
            { account: ACCOUNTS.commission, credit: d.commissionPaise },
            {
              account: ACCOUNTS.creatorPayable(p.creatorId),
              creatorId: p.creatorId,
              credit: d.amountPaise - d.commissionPaise,
            },
          ]
        : [
            { account: ACCOUNTS.disputeHold, debit: d.amountPaise },
            { account: ACCOUNTS.clearing, credit: d.amountPaise },
          ],
    });
    const refundedPaise = won ? p.refundedPaise : p.refundedPaise + d.amountPaise;
    const status =
      refundedPaise === 0 ? 'CAPTURED' : refundedPaise === p.amountPaise ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
    await tx.payment.update({ where: { id: p.id }, data: { refundedPaise, status } });
    if (status === 'REFUNDED') await this.endAccess(tx, p);
  }
}
