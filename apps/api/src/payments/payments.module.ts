import { Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { CheckoutBody, MockPayBody, PageQuery, PayoutAccountBody, PayoutBody } from '@kreator/contracts';
import {
  accountBalance,
  ACCOUNTS,
  audit,
  getSettings,
  lockKey,
  postLedger,
  type User,
} from '@kreator/database';
import type { z } from 'zod';
import { CurrentUser, Limit, NoCsrf, Public, Req, type AppRequest } from '../common/context.js';
import { Core } from '../common/core.js';
import { encrypt } from '../common/crypto.js';
import { AppError, conflict, forbidden, notFound } from '../common/errors.js';
import { byNewest, cursorWhere, toPage } from '../common/page.js';
import { ZBody, ZQuery } from '../common/zod.js';
import { CreatorsModule, CreatorsService } from '../creators/creators.module.js';
import { MockProvider } from './provider.js';
import { WebhookService } from './webhooks.js';

@ApiTags('Memberships')
@Controller('memberships')
class MembershipsController {
  constructor(
    private readonly core: Core,
    private readonly webhooks: WebhookService,
  ) {}

  /** Starts a checkout. Access is only ever granted by a verified provider event. */
  @Limit(20, 600)
  @Post('checkout')
  async checkout(@CurrentUser() user: User, @ZBody(CheckoutBody) body: z.infer<typeof CheckoutBody>) {
    const { db } = this.core;
    if (!user.emailVerifiedAt) throw forbidden('Confirm your email first', 'EMAIL_UNVERIFIED');
    const plan = await db.plan.findFirst({
      where: { id: body.planId, active: true, creator: { status: 'APPROVED' } },
      include: { creator: true },
    });
    if (!plan) throw notFound('That plan');
    if (plan.creator.userId === user.id) throw conflict('OWN_ACCOUNT', 'You cannot subscribe to yourself');
    const settings = await getSettings(db);
    const payment = await db.$transaction(async (tx) => {
      await lockKey(tx, `subscriber:${user.id}:${plan.creatorId}`);
      const again = await tx.payment.findUnique({
        where: { userId_idempotencyKey: { userId: user.id, idempotencyKey: body.idempotencyKey } },
      });
      if (again) return again;
      if (
        await tx.membership.findFirst({
          where: { userId: user.id, creatorId: plan.creatorId, status: { in: ['ACTIVE', 'PAST_DUE'] } },
        })
      ) {
        throw conflict('ALREADY_SUBSCRIBED', 'You are already subscribed to this creator');
      }
      const m = await tx.membership.create({
        data: {
          userId: user.id,
          creatorId: plan.creatorId,
          planId: plan.id,
          pricePaise: plan.pricePaise,
          commissionBps: settings.commissionBps,
        },
      });
      return tx.payment.create({
        data: {
          membershipId: m.id,
          userId: user.id,
          creatorId: plan.creatorId,
          provider: this.webhooks.provider.name,
          idempotencyKey: body.idempotencyKey,
          amountPaise: plan.pricePaise,
        },
      });
    });
    const known = await db.paymentMandate.findUnique({ where: { membershipId: payment.membershipId } });
    if (known)
      return { paymentId: payment.id, checkoutUrl: known.checkoutUrl, mode: this.webhooks.provider.name };
    let started;
    try {
      started = await this.webhooks.provider.createCheckout({
        paymentId: payment.id,
        membershipId: payment.membershipId,
        planId: plan.id,
        planName: plan.name,
        providerPlanRef: plan.providerPlanRef,
        amountPaise: plan.pricePaise,
      });
    } catch (e) {
      console.error('checkout could not start:', (e as Error).message);
      throw new AppError(
        502,
        'PROVIDER_UNAVAILABLE',
        'The payment service is not responding. You have not been charged. Try again in a minute.',
      );
    }
    await db.paymentMandate.create({
      data: {
        membershipId: payment.membershipId,
        provider: this.webhooks.provider.name,
        providerRef: started.mandateRef,
        checkoutUrl: started.checkoutUrl,
      },
    });
    if (started.providerPlanRef)
      await db.plan.updateMany({
        where: { id: plan.id, providerPlanRef: null },
        data: { providerPlanRef: started.providerPlanRef },
      });
    return { paymentId: payment.id, checkoutUrl: started.checkoutUrl, mode: this.webhooks.provider.name };
  }

  @Get('me')
  async mine(@CurrentUser() user: User) {
    const rows = await this.core.db.membership.findMany({
      where: { userId: user.id, status: { not: 'PENDING' } },
      include: { creator: { include: { user: true } }, plan: true },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((m) => ({
      id: m.id,
      status: m.status,
      pricePaise: m.pricePaise,
      plan: m.plan.name,
      currentPeriodEnd: m.currentPeriodEnd,
      cancelAtPeriodEnd: m.cancelAtPeriodEnd,
      creator: {
        slug: m.creator.slug,
        displayName: m.creator.displayName,
        avatarUrl: this.core.avatarUrl(m.creator.user.avatarKey),
      },
    }));
  }
  @Get(':id')
  async one(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.core.db.membership.findFirst({
      where: { id, userId: user.id },
      omit: { commissionBps: true },
    });
    if (!m) throw notFound('That membership');
    return m;
  }
  @HttpCode(204)
  @Post(':id/cancel')
  async cancel(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const m = await this.core.db.membership.findFirst({
      where: { id, userId: user.id, status: { in: ['ACTIVE', 'PAST_DUE'] } },
      include: { mandate: true },
    });
    if (!m) throw notFound('That membership');
    if (m.cancelAtPeriodEnd) return;
    if (m.mandate) await this.webhooks.provider.cancelMandate(m.mandate.providerRef, true);
    await this.core.db.$transaction(async (tx) => {
      await tx.membership.update({ where: { id }, data: { cancelAtPeriodEnd: true } });
      await tx.paymentMandate.updateMany({ where: { membershipId: id }, data: { status: 'REVOKED' } });
      await audit(tx, { actorId: user.id, action: 'membership.cancelled', resource: `membership:${id}` });
    });
  }
}

@ApiTags('Payments')
@Controller('payments')
class PaymentsController {
  constructor(
    private readonly core: Core,
    private readonly webhooks: WebhookService,
  ) {}

  @Public()
  @NoCsrf()
  @HttpCode(200)
  @Post('webhook/provider')
  webhook(@Req() req: AppRequest) {
    return this.webhooks.receive(req.rawBody ?? Buffer.alloc(0), req.headers);
  }

  @Get('history')
  async history(@CurrentUser() user: User, @ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    const rows = await this.core.db.payment.findMany({
      where: { userId: user.id, status: { not: 'CREATED' }, ...cursorWhere(q.cursor, 'createdAt') },
      include: { creator: true },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (p) => ({
        id: p.id,
        creator: p.creator.displayName,
        amountPaise: p.amountPaise,
        refundedPaise: p.refundedPaise,
        status: p.status,
        createdAt: p.createdAt,
        test: p.provider === 'mock',
      }),
    );
  }
  @Get(':id')
  async one(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.core.db.payment.findFirst({
      where: { id, userId: user.id },
      include: { creator: true, membership: { include: { plan: true } } },
    });
    if (!p) throw notFound('That payment');
    return {
      id: p.id,
      status: p.status,
      amountPaise: p.amountPaise,
      mode: p.provider,
      plan: p.membership.plan.name,
      membershipStatus: p.membership.status,
      creator: { slug: p.creator.slug, displayName: p.creator.displayName },
    };
  }

  /** Test mode only: stands in for the provider's own payment page. It sends a signed event. */
  @HttpCode(200)
  @Post('mock/:id')
  async mockPay(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(MockPayBody) body: z.infer<typeof MockPayBody>,
  ) {
    const { provider } = this.webhooks;
    if (!(provider instanceof MockProvider)) throw notFound();
    const p = await this.core.db.payment.findFirst({
      where: { id, userId: user.id, status: 'CREATED' },
      include: { membership: { include: { mandate: true } } },
    });
    if (!p?.membership.mandate) throw notFound('That payment');
    await provider.emit({
      type: body.outcome === 'success' ? 'charge.succeeded' : 'charge.failed',
      mandateRef: p.membership.mandate.providerRef,
      providerPaymentId: `mock_pay_${p.id}`, // the same id if the button is pressed twice
      amountPaise: p.amountPaise,
      ...provider.fees(p.amountPaise),
    });
    return { sent: true };
  }
}

@ApiTags('Creator finance')
@Controller('creator')
class CreatorFinanceController {
  constructor(
    private readonly core: Core,
    private readonly creators: CreatorsService,
  ) {}

  @Get('ledger')
  async ledger(@CurrentUser() user: User, @ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    const c = await this.creators.mine(user);
    const code = ACCOUNTS.creatorPayable(c.id);
    const rows = await this.core.db.ledgerTransaction.findMany({
      where: { entries: { some: { account: { code } } }, ...cursorWhere(q.cursor, 'createdAt') },
      include: { entries: { where: { account: { code } } } },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    const page = toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (t) => ({
        id: t.id,
        kind: t.kind,
        description: t.description,
        createdAt: t.createdAt,
        amountPaise: t.entries.reduce((n, e) => n + e.creditPaise - e.debitPaise, 0),
      }),
    );
    return { ...page, balancePaise: await accountBalance(this.core.db, code) };
  }

  /** Monthly statements built from the ledger. Not tax invoices. */
  @Get('invoices')
  async invoices(@CurrentUser() user: User) {
    const c = await this.creators.mine(user);
    return this.core.db.$queryRaw`
      SELECT to_char(date_trunc('month', "capturedAt" AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM') AS month,
             COUNT(*)::int AS payments, SUM("amountPaise")::float8 AS "grossPaise", SUM("commissionPaise")::float8 AS "commissionPaise",
             SUM("creatorPaise")::float8 AS "creatorPaise", SUM("refundedPaise")::float8 AS "refundedPaise"
      FROM "Payment" WHERE "creatorId" = ${c.id}::uuid AND "capturedAt" IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 24`;
  }

  @Get('payouts')
  async payouts(@CurrentUser() user: User) {
    const c = await this.creators.mine(user);
    const [items, account, balancePaise] = await Promise.all([
      this.core.db.payout.findMany({
        where: { creatorId: c.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
        omit: { approvedBy: true, paidBy: true, creatorId: true },
      }),
      this.core.db.payoutAccount.findUnique({
        where: { creatorId: c.id },
        select: { holderName: true, upiMasked: true },
      }),
      accountBalance(this.core.db, ACCOUNTS.creatorPayable(c.id)),
    ]);
    return { items, account, balancePaise };
  }
  @HttpCode(204)
  @Put('payout-account')
  async setAccount(
    @CurrentUser() user: User,
    @ZBody(PayoutAccountBody) body: z.infer<typeof PayoutAccountBody>,
  ) {
    const c = await this.creators.mine(user);
    const [name = '', bank] = body.upiId.split('@');
    const data = {
      holderName: body.holderName,
      upiEnc: encrypt(this.core.config.DATA_ENCRYPTION_KEY, body.upiId),
      upiMasked: `${name.slice(0, 2)}•••@${bank}`,
    };
    await this.core.db.$transaction(async (tx) => {
      await tx.payoutAccount.upsert({
        where: { creatorId: c.id },
        create: { ...data, creatorId: c.id },
        update: data,
      });
      await audit(tx, { actorId: user.id, action: 'payout_account.changed', resource: `creator:${c.id}` });
    });
  }
  @Limit(10, 3600)
  @Post('payouts')
  async request(@CurrentUser() user: User, @ZBody(PayoutBody) { amountPaise }: z.infer<typeof PayoutBody>) {
    const c = await this.creators.mine(user);
    if (c.status !== 'APPROVED')
      throw forbidden('Your creator account must be approved first', 'CREATOR_NOT_APPROVED');
    if (c.verification !== 'VERIFIED')
      throw forbidden('Verify your identity before requesting a payout', 'NOT_VERIFIED');
    return this.core.db.$transaction(async (tx) => {
      const code = ACCOUNTS.creatorPayable(c.id);
      await lockKey(tx, code);
      const account = await tx.payoutAccount.findUnique({ where: { creatorId: c.id } });
      if (!account) throw conflict('NO_PAYOUT_ACCOUNT', 'Add your UPI ID first');
      if ((await accountBalance(tx, code)) < amountPaise)
        throw conflict('LOW_BALANCE', 'That is more than your available balance');
      const p = await tx.payout.create({
        data: { creatorId: c.id, amountPaise, destination: account.upiMasked },
      });
      await postLedger(tx, {
        kind: 'payout_requested',
        reference: p.id,
        description: 'Payout requested',
        lines: [
          { account: code, creatorId: c.id, debit: amountPaise },
          { account: ACCOUNTS.payoutsPending, credit: amountPaise },
        ],
      });
      await audit(tx, {
        actorId: user.id,
        action: 'payout.requested',
        resource: `payout:${p.id}`,
        detail: { amountPaise },
      });
      return { id: p.id, status: p.status };
    });
  }
}

@Module({
  imports: [CreatorsModule],
  controllers: [MembershipsController, PaymentsController, CreatorFinanceController],
  providers: [WebhookService],
  exports: [WebhookService],
})
export class PaymentsModule {}
