import { randomUUID } from 'node:crypto';
import { Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  DAY_MS,
  PageQuery,
  PartnershipBody,
  PayoutDecisionBody,
  ReconcileBody,
  RefundBody,
  ReviewCreatorBody,
  SettingsBody,
  SimulateBody,
  SupportReplyBody,
  UserRolesBody,
  UserStatusBody,
} from '@kreator/contracts';
import {
  accountBalance,
  ACCOUNTS,
  audit,
  getSettings,
  lockKey,
  notify,
  postLedger,
  type Prisma,
  type User,
} from '@kreator/database';
import { z } from 'zod';
import { CurrentUser, Req, Staff, type AppRequest } from '../common/context.js';
import { Core } from '../common/core.js';
import { decrypt } from '../common/crypto.js';
import { AppError, conflict, notFound } from '../common/errors.js';
import { byNewest, cursorWhere, toPage } from '../common/page.js';
import { ZBody, ZQuery } from '../common/zod.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { MockProvider } from '../payments/provider.js';
import { WebhookService } from '../payments/webhooks.js';

const ListQuery = PageQuery.extend({ q: z.string().trim().max(80).optional() });
type List = z.infer<typeof ListQuery>;

@ApiTags('Admin')
@Staff('ADMIN')
@Controller('admin')
class AdminController {
  constructor(private readonly core: Core) {}

  @Get('users')
  async users(@ZQuery(ListQuery) q: List) {
    const match = q.q
      ? {
          OR: [
            { email: { contains: q.q, mode: 'insensitive' as const } },
            { handle: { contains: q.q, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const rows = await this.core.db.user.findMany({
      where: { AND: [match, cursorWhere(q.cursor, 'createdAt')] },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (u) => ({
        id: u.id,
        email: u.email,
        handle: u.handle,
        displayName: u.displayName,
        roles: u.roles,
        status: u.status,
        mfa: Boolean(u.totpEnabledAt),
        createdAt: u.createdAt,
      }),
    );
  }
  @HttpCode(204)
  @Post('users/:id/status')
  async userStatus(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(UserStatusBody) body: z.infer<typeof UserStatusBody>,
  ) {
    if (id === req.user!.id) throw conflict('SELF', 'You cannot change your own account here');
    await this.core.db.$transaction(async (tx) => {
      const r = await tx.user.updateMany({
        where: { id, status: { not: 'DELETED' } },
        data: { status: body.status },
      });
      if (!r.count) throw notFound('That user');
      if (body.status === 'SUSPENDED') await tx.session.deleteMany({ where: { userId: id } });
      await audit(tx, {
        actorId: req.user!.id,
        action: `user.${body.status.toLowerCase()}`,
        resource: `user:${id}`,
        detail: { reason: body.reason },
        correlationId: req.correlationId,
      });
    });
  }
  @HttpCode(204)
  @Put('users/:id/roles')
  async userRoles(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(UserRolesBody) body: z.infer<typeof UserRolesBody>,
  ) {
    if (id === req.user!.id) throw conflict('SELF', 'Another administrator has to change your roles');
    await this.core.db.$transaction(async (tx) => {
      const u = await tx.user.findUnique({ where: { id } });
      if (!u) throw notFound('That user');
      const roles = [...new Set([...u.roles.filter((r) => r === 'CREATOR'), ...body.roles])];
      await tx.user.update({ where: { id }, data: { roles } });
      await tx.session.deleteMany({ where: { userId: id } });
      await audit(tx, {
        actorId: req.user!.id,
        action: 'user.roles_changed',
        resource: `user:${id}`,
        detail: { from: u.roles, to: roles, reason: body.reason },
        correlationId: req.correlationId,
      });
    });
  }

  @Get('creators')
  async creators(@ZQuery(ListQuery) q: List) {
    const match = q.q
      ? {
          OR: [
            { slug: { contains: q.q, mode: 'insensitive' as const } },
            { displayName: { contains: q.q, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const rows = await this.core.db.creator.findMany({
      where: { AND: [match, cursorWhere(q.cursor, 'createdAt')] },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      ({ identityEnc, ...c }) => ({ ...c, hasIdentity: Boolean(identityEnc) }),
    );
  }
  /** Opening identity details is itself recorded. */
  @Get('creators/:id/identity')
  async identity(@Req() req: AppRequest, @Param('id', ParseUUIDPipe) id: string) {
    const c = await this.core.db.creator.findUnique({ where: { id } });
    if (!c?.identityEnc) throw notFound('Identity information');
    await audit(this.core.db, {
      actorId: req.user!.id,
      action: 'creator.identity_viewed',
      resource: `creator:${id}`,
      correlationId: req.correlationId,
    });
    return JSON.parse(decrypt(this.core.config.DATA_ENCRYPTION_KEY, c.identityEnc)) as object;
  }
  @HttpCode(204)
  @Post('creators/:id/review')
  async reviewCreator(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(ReviewCreatorBody) { decision, reason }: z.infer<typeof ReviewCreatorBody>,
  ) {
    const change = {
      APPROVE: [{ status: 'APPROVED' }, 'Your creator account was approved'],
      REJECT: [{ status: 'REJECTED' }, 'Your creator application was not approved'],
      SUSPEND: [{ status: 'SUSPENDED' }, 'Your creator account was suspended'],
      VERIFY: [{ verification: 'VERIFIED' }, 'Your identity was verified'],
      REJECT_VERIFICATION: [
        { verification: 'REJECTED' },
        'Your identity could not be verified. Check the details and send them again.',
      ],
    } as const;
    const [data, title] = change[decision];
    await this.core.db.$transaction(async (tx) => {
      const c = await tx.creator.findUnique({ where: { id } });
      if (!c) throw notFound('That creator');
      if (decision === 'VERIFY' && !c.identityEnc)
        throw conflict('NO_IDENTITY', 'This creator has not sent identity details');
      await tx.creator.update({ where: { id }, data });
      await notify(tx, c.userId, 'CREATOR', title, '/studio');
      await audit(tx, {
        actorId: req.user!.id,
        action: `creator.${decision.toLowerCase()}`,
        resource: `creator:${id}`,
        detail: { reason },
        correlationId: req.correlationId,
      });
    });
  }

  @Get('partnerships')
  async partnerships() {
    const rows = await this.core.db.partnership.findMany({
      include: { creator: true },
      orderBy: { updatedAt: 'desc' },
      take: 200,
    });
    const managers = await this.core.db.user.findMany({
      where: { id: { in: rows.map((r) => r.managerId) } },
      select: { id: true, displayName: true },
    });
    return rows.map((r) => ({
      id: r.id,
      creatorId: r.creatorId,
      creator: r.creator.displayName,
      slug: r.creator.slug,
      manager: managers.find((m) => m.id === r.managerId)?.displayName ?? '',
      status: r.status,
      notes: r.notes,
      checklist: r.checklist,
    }));
  }
  @HttpCode(204)
  @Post('partnerships')
  async savePartnership(
    @Req() req: AppRequest,
    @ZBody(PartnershipBody) { creatorId, ...data }: z.infer<typeof PartnershipBody>,
  ) {
    if (!(await this.core.db.creator.findUnique({ where: { id: creatorId } })))
      throw notFound('That creator');
    await this.core.db.$transaction(async (tx) => {
      await tx.partnership.upsert({
        where: { creatorId },
        create: { creatorId, managerId: req.user!.id, ...data },
        update: data,
      });
      await audit(tx, {
        actorId: req.user!.id,
        action: 'partnership.saved',
        resource: `creator:${creatorId}`,
        detail: { status: data.status },
        correlationId: req.correlationId,
      });
    });
  }

  @Get('settings')
  settings() {
    return getSettings(this.core.db);
  }
  /** Applies to new memberships only. Existing ones keep the rate they started with. */
  @HttpCode(204)
  @Patch('settings')
  async saveSettings(@Req() req: AppRequest, @ZBody(SettingsBody) body: z.infer<typeof SettingsBody>) {
    await this.core.db.$transaction(async (tx) => {
      const before = await getSettings(tx);
      for (const [key, value] of Object.entries(body))
        await tx.platformSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
      await audit(tx, {
        actorId: req.user!.id,
        action: 'settings.changed',
        resource: 'platform',
        detail: { before: { ...before }, change: { ...body } },
        correlationId: req.correlationId,
      });
    });
  }

  @Get('audit-logs')
  async auditLogs(@ZQuery(ListQuery) q: List) {
    const match = q.q ? { OR: [{ action: { contains: q.q } }, { resource: { contains: q.q } }] } : {};
    const rows = await this.core.db.auditLog.findMany({
      where: { AND: [match, cursorWhere(q.cursor, 'createdAt')] },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    const actors = await this.core.db.user.findMany({
      where: { id: { in: rows.flatMap((r) => r.actorId ?? []) } },
      select: { id: true, handle: true },
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (r) => ({ ...r, actor: actors.find((a) => a.id === r.actorId)?.handle ?? 'system' }),
    );
  }

  @Get('analytics')
  async analytics() {
    const { db } = this.core;
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [users, newUsers, creators, activeMemberships, videos, paid, events, startup] = await Promise.all([
      db.user.count({ where: { status: 'ACTIVE' } }),
      db.user.count({ where: { createdAt: { gte: since } } }),
      db.creator.count({ where: { status: 'APPROVED' } }),
      db.membership.count({ where: { status: 'ACTIVE' } }),
      db.video.count({ where: { state: 'PUBLISHED', moderation: 'APPROVED' } }),
      db.payment.aggregate({
        where: { capturedAt: { gte: since } },
        _sum: { amountPaise: true, commissionPaise: true, refundedPaise: true },
      }),
      db.playbackEvent.groupBy({ by: ['kind'], where: { createdAt: { gte: since } }, _count: true }),
      db.$queryRaw<
        { p75: number | null; p95: number | null }[]
      >`SELECT percentile_cont(0.75) WITHIN GROUP (ORDER BY "valueMs") AS p75, percentile_cont(0.95) WITHIN GROUP (ORDER BY "valueMs") AS p95 FROM "PlaybackEvent" WHERE kind = 'START' AND "valueMs" IS NOT NULL AND "createdAt" >= ${since}`,
    ]);
    return {
      users,
      newUsers,
      creators,
      activeMemberships,
      videos,
      grossPaise: paid._sum.amountPaise ?? 0,
      commissionPaise: paid._sum.commissionPaise ?? 0,
      refundedPaise: paid._sum.refundedPaise ?? 0,
      playback: Object.fromEntries(events.map((e) => [e.kind, e._count])),
      startupMs: startup[0],
    };
  }

  @Get('health')
  async health() {
    const { db, config } = this.core;
    const hourAgo = new Date(Date.now() - 3_600_000);
    const t0 = performance.now();
    await db.$queryRaw`SELECT 1`;
    const dbMs = Math.round(performance.now() - t0);
    const [jobs, oldest, webhooks, failedVideos, dead] = await Promise.all([
      db.job.groupBy({ by: ['status'], _count: true }),
      db.job.findFirst({
        where: { status: 'QUEUED', runAt: { lte: new Date() } },
        orderBy: { runAt: 'asc' },
        select: { runAt: true },
      }),
      db.webhookEvent.count({ where: { processedAt: null } }),
      db.video.count({ where: { state: 'FAILED', updatedAt: { gte: hourAgo } } }),
      db.job.findMany({
        where: { status: 'DEAD' },
        orderBy: { finishedAt: 'desc' },
        take: 10,
        select: { id: true, kind: true, lastError: true, finishedAt: true },
      }),
    ]);
    return {
      dbMs,
      queue: Object.fromEntries(jobs.map((j) => [j.status, j._count])),
      oldestWaitingSec: oldest ? Math.round((Date.now() - oldest.runAt.getTime()) / 1000) : 0,
      webhookBacklog: webhooks,
      failedVideosLastHour: failedVideos,
      deadJobs: dead,
      redis: this.core.redis ? this.core.redis.status : 'not used',
      mode: {
        environment: config.APP_ENV,
        payments: config.PAYMENT_PROVIDER,
        storage: config.STORAGE_DRIVER,
        queue: config.QUEUE_DRIVER,
        mail: config.MAIL_DRIVER,
      },
    };
  }
  @HttpCode(204)
  @Post('jobs/:id/retry')
  async retry(@Req() req: AppRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.core.db.$transaction(async (tx) => {
      const r = await tx.job.updateMany({
        where: { id, status: 'DEAD' },
        data: { status: 'QUEUED', attempts: 0, runAt: new Date(), dispatchedAt: null, finishedAt: null },
      });
      if (!r.count) throw notFound('That job');
      const job = await tx.job.findUniqueOrThrow({ where: { id } });
      const videoId = (job.payload as { videoId?: string }).videoId;
      if (videoId)
        await tx.video.updateMany({
          where: { id: videoId, state: 'FAILED' },
          data: { state: 'PROCESSING', failureReason: null },
        });
      await audit(tx, {
        actorId: req.user!.id,
        action: 'job.retried',
        resource: `job:${id}`,
        correlationId: req.correlationId,
      });
    });
  }

  @Get('support')
  async support() {
    const rows = await this.core.db.supportTicket.findMany({
      include: { user: { select: { handle: true } } },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return rows.map(({ user, userId: _, ...t }) => ({ ...t, handle: user.handle }));
  }
  @HttpCode(204)
  @Post('support/:id/reply')
  async reply(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(SupportReplyBody) { reply }: z.infer<typeof SupportReplyBody>,
  ) {
    await this.core.db.$transaction(async (tx) => {
      const t = await tx.supportTicket.findUnique({ where: { id } });
      if (!t) throw notFound('That request');
      await tx.supportTicket.update({ where: { id }, data: { reply, status: 'DONE' } });
      await notify(tx, t.userId, 'SUPPORT', `Support replied: ${t.subject}`, '/support');
      await audit(tx, {
        actorId: req.user!.id,
        action: 'support.replied',
        resource: `ticket:${id}`,
        correlationId: req.correlationId,
      });
    });
  }
}

@ApiTags('Admin: finance')
@Staff('FINANCE')
@Controller('admin')
class FinanceController {
  constructor(
    private readonly core: Core,
    private readonly webhooks: WebhookService,
  ) {}

  @Get('payments')
  async payments(@ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    const rows = await this.core.db.payment.findMany({
      where: { status: { not: 'CREATED' }, ...cursorWhere(q.cursor, 'createdAt') },
      include: {
        user: { select: { handle: true } },
        creator: { select: { slug: true } },
        disputes: { select: { status: true, amountPaise: true } },
      },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      ({ idempotencyKey: _, user, creator, ...p }) => ({ ...p, user: user.handle, creator: creator.slug }),
    );
  }

  @Get('refunds')
  refunds() {
    return this.core.db.refund.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
  }
  @Post('payments/:id/refund')
  async refund(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(RefundBody) body: z.infer<typeof RefundBody>,
  ) {
    const { refund, payment } = await this.core.db.$transaction(async (tx) => {
      await lockKey(tx, `payment:${id}`);
      const payment = await tx.payment.findUnique({
        where: { id },
        include: { refunds: { where: { status: 'PENDING' } } },
      });
      if (!payment) throw notFound('That payment');
      const again = await tx.refund.findUnique({ where: { idempotencyKey: body.idempotencyKey } });
      if (again) {
        if (again.paymentId !== id) throw conflict('KEY_REUSED', 'Reload the page and try again');
        return { refund: again, payment };
      }
      if (!payment.providerPaymentId || !['CAPTURED', 'PARTIALLY_REFUNDED'].includes(payment.status))
        throw conflict('NOT_REFUNDABLE', 'This payment cannot be refunded now');
      const pending = payment.refunds.reduce((n, r) => n + r.amountPaise, 0);
      if (body.amountPaise > payment.amountPaise - payment.refundedPaise - pending)
        throw conflict('TOO_MUCH', 'That is more than what is left to refund');
      const refund = await tx.refund.create({
        data: {
          paymentId: id,
          amountPaise: body.amountPaise,
          reason: body.reason,
          idempotencyKey: body.idempotencyKey,
          actorId: user.id,
        },
      });
      await audit(tx, {
        actorId: user.id,
        action: 'refund.requested',
        resource: `payment:${id}`,
        detail: { amountPaise: body.amountPaise, reason: body.reason },
      });
      return { refund, payment };
    });
    if (refund.status === 'PENDING' && !refund.providerRefundId) {
      try {
        const r = await this.webhooks.provider.refund({
          refundId: refund.id,
          providerPaymentId: payment.providerPaymentId!,
          amountPaise: refund.amountPaise,
        });
        await this.core.db.refund.updateMany({
          where: { id: refund.id, providerRefundId: null },
          data: { providerRefundId: r.providerRefundId },
        });
      } catch (e) {
        // The provider may still have accepted it, so leave it pending rather than call it failed.
        console.error('refund call:', (e as Error).message);
        throw new AppError(
          502,
          'PROVIDER_UNAVAILABLE',
          'The payment service did not confirm the refund. Check its dashboard before trying again.',
        );
      }
    }
    return this.core.db.refund.findUniqueOrThrow({ where: { id: refund.id } });
  }

  /** Test mode only: make the pretend provider send a later event for this payment. */
  @HttpCode(204)
  @Post('payments/:id/simulate')
  async simulate(
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(SimulateBody) { event }: z.infer<typeof SimulateBody>,
  ) {
    const { provider } = this.webhooks;
    if (!(provider instanceof MockProvider)) throw notFound();
    const p = await this.core.db.payment.findUnique({
      where: { id },
      include: { disputes: { where: { status: 'OPEN' } }, membership: { include: { mandate: true } } },
    });
    if (!p?.membership.mandate) throw notFound('That payment');
    const mandateRef = p.membership.mandate.providerRef;
    const providerPaymentId = `mock_pay_${randomUUID()}`;
    if (event === 'renewal')
      await provider.emit({
        type: 'charge.succeeded',
        mandateRef,
        providerPaymentId,
        amountPaise: p.amountPaise,
        ...provider.fees(p.amountPaise),
      });
    else if (event === 'renewal_failed')
      await provider.emit({ type: 'charge.failed', mandateRef, providerPaymentId });
    else if (event === 'mandate_revoked') await provider.emit({ type: 'mandate.revoked', mandateRef });
    else {
      if (!p.providerPaymentId) throw conflict('NOT_CAPTURED', 'This payment was never captured');
      const open = p.disputes[0];
      if (event !== 'dispute_opened' && !open) throw conflict('NO_DISPUTE', 'There is no open dispute');
      if (event === 'dispute_opened' && (open || p.status === 'REFUNDED'))
        throw conflict('CANNOT_DISPUTE', 'This payment cannot be disputed now');
      const type = (
        {
          dispute_opened: 'dispute.opened',
          dispute_won: 'dispute.won',
          dispute_lost: 'dispute.lost',
        } as const
      )[event];
      await provider.emit({
        type,
        providerPaymentId: p.providerPaymentId,
        disputeId: open?.providerDisputeId ?? `mock_disp_${randomUUID()}`,
        amountPaise: open?.amountPaise ?? p.amountPaise - p.refundedPaise,
      });
    }
  }

  @Get('payouts')
  async payouts() {
    const rows = await this.core.db.payout.findMany({
      include: {
        creator: {
          select: { slug: true, displayName: true, payoutAccount: { select: { holderName: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(({ creator, ...p }) => ({
      ...p,
      creator: creator.displayName,
      slug: creator.slug,
      holderName: creator.payoutAccount?.holderName ?? '',
    }));
  }
  /** The full UPI ID, for the person making the transfer. Each view is recorded. */
  @Get('payouts/:id/destination')
  async destination(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const p = await this.core.db.payout.findUnique({
      where: { id },
      include: { creator: { include: { payoutAccount: true } } },
    });
    if (!p?.creator.payoutAccount) throw notFound('That payout');
    await audit(this.core.db, {
      actorId: user.id,
      action: 'payout.destination_viewed',
      resource: `payout:${id}`,
    });
    return {
      upiId: decrypt(this.core.config.DATA_ENCRYPTION_KEY, p.creator.payoutAccount.upiEnc),
      holderName: p.creator.payoutAccount.holderName,
    };
  }
  /** Records decisions. The transfer itself is made by a person at the bank, never by this app. */
  @HttpCode(204)
  @Post('payouts/:id/decision')
  async decidePayout(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(PayoutDecisionBody) { decision, reference, reason }: z.infer<typeof PayoutDecisionBody>,
  ) {
    await this.core.db.$transaction(async (tx) => {
      await lockKey(tx, `payout:${id}`);
      const p = await tx.payout.findUnique({ where: { id }, include: { creator: true } });
      if (!p) throw notFound('That payout');
      const from = { APPROVE: ['REQUESTED'], REJECT: ['REQUESTED', 'APPROVED'], MARK_PAID: ['APPROVED'] }[
        decision
      ];
      if (!from.includes(p.status))
        throw conflict('WRONG_STATE', `This payout is already ${p.status.toLowerCase()}`);
      if (decision === 'MARK_PAID' && !reference)
        throw new AppError(422, 'VALIDATION', 'Enter the bank reference number', { reference: 'Required' });
      const payable = { account: ACCOUNTS.creatorPayable(p.creatorId), creatorId: p.creatorId };
      if (decision === 'APPROVE')
        await tx.payout.update({ where: { id }, data: { status: 'APPROVED', approvedBy: user.id, reason } });
      if (decision === 'REJECT') {
        await tx.payout.update({ where: { id }, data: { status: 'REJECTED', reason } });
        await postLedger(tx, {
          kind: 'payout_rejected',
          reference: id,
          description: 'Payout returned to balance',
          lines: [
            { account: ACCOUNTS.payoutsPending, debit: p.amountPaise },
            { ...payable, credit: p.amountPaise },
          ],
        });
      }
      if (decision === 'MARK_PAID') {
        await tx.payout.update({
          where: { id },
          data: { status: 'PAID', paidBy: user.id, reference, reason },
        });
        await postLedger(tx, {
          kind: 'payout_paid',
          reference: id,
          description: 'Payout sent',
          lines: [
            { account: ACCOUNTS.payoutsPending, debit: p.amountPaise },
            { account: ACCOUNTS.bank, credit: p.amountPaise },
          ],
        });
      }
      const title = {
        APPROVE: 'Your payout was approved',
        REJECT: 'Your payout was returned to your balance',
        MARK_PAID: 'Your payout was sent',
      }[decision];
      await notify(tx, p.creator.userId, 'PAYOUT', title, '/studio/earnings');
      await audit(tx, {
        actorId: user.id,
        action: `payout.${decision.toLowerCase()}`,
        resource: `payout:${id}`,
        detail: { amountPaise: p.amountPaise, reference: reference ?? null, reason },
      });
    });
  }

  @Get('reconciliation')
  async reconciliation() {
    const { db } = this.core;
    const [totals] = await db.$queryRaw<
      { debit: number; credit: number }[]
    >`SELECT COALESCE(SUM("debitPaise"),0)::float8 AS debit, COALESCE(SUM("creditPaise"),0)::float8 AS credit FROM "LedgerEntry"`;
    const missing = await db.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM "Payment" p WHERE p."capturedAt" IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM "LedgerTransaction" t WHERE t.kind = 'charge' AND t.reference = p.id::text) LIMIT 50`;
    const [creatorOwed] = await db.$queryRaw<
      { paise: number }[]
    >`SELECT COALESCE(SUM(e."creditPaise" - e."debitPaise"),0)::float8 AS paise FROM "LedgerEntry" e JOIN "LedgerAccount" a ON a.id = e."accountId" WHERE a."creatorId" IS NOT NULL`;
    const codes = [
      ACCOUNTS.clearing,
      ACCOUNTS.bank,
      ACCOUNTS.fees,
      ACCOUNTS.feeTax,
      ACCOUNTS.commission,
      ACCOUNTS.disputeHold,
      ACCOUNTS.payoutsPending,
    ];
    const accounts = await Promise.all(
      codes.map(async (code) => ({ code, balancePaise: await accountBalance(db, code) })),
    );
    const [unsettled, webhookBacklog, runs] = await Promise.all([
      db.payment.count({ where: { capturedAt: { lt: new Date(Date.now() - 3 * DAY_MS) }, settledAt: null } }),
      db.webhookEvent.findMany({
        where: { processedAt: null },
        orderBy: { receivedAt: 'asc' },
        take: 50,
        select: { id: true, type: true, attempts: true, lastError: true, receivedAt: true },
      }),
      db.reconciliationRun.findMany({ orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);
    return {
      balanced: totals!.debit === totals!.credit,
      totals,
      paymentsWithoutLedger: missing.map((m) => m.id),
      creatorOwedPaise: creatorOwed!.paise,
      accounts,
      unsettledOver3Days: unsettled,
      webhookBacklog,
      runs,
    };
  }

  /** Compare a provider settlement file with our records. Columns: provider_payment_id, amount_paise, settled_paise. */
  @HttpCode(200)
  @Post('reconciliation')
  async reconcile(@CurrentUser() user: User, @ZBody(ReconcileBody) { csv }: z.infer<typeof ReconcileBody>) {
    const lines = csv
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !/^provider_payment_id/i.test(l));
    if (!lines.length) throw new AppError(422, 'VALIDATION', 'Paste at least one settlement line');
    const rows = lines.map((l, i) => {
      const [id = '', amount = '', settled = ''] = l.split(',').map((x) => x.trim());
      if (!id || !/^\d+$/.test(amount) || !/^\d+$/.test(settled))
        throw new AppError(
          422,
          'VALIDATION',
          `Line ${i + 1} is not "payment id, amount in paise, settled paise"`,
        );
      return { id, amount: Number(amount), settled: Number(settled) };
    });
    return this.core.db.$transaction(
      async (tx) => {
        const matched: string[] = [];
        const mismatched: { id: string; expected: string; got: string }[] = [];
        const unknown: string[] = [];
        let alreadySettled = 0;
        for (const r of rows) {
          const p = await tx.payment.findUnique({ where: { providerPaymentId: r.id } });
          if (!p?.capturedAt) {
            unknown.push(r.id);
            continue;
          }
          const net = p.amountPaise - p.feePaise - p.feeTaxPaise;
          if (r.amount !== p.amountPaise || r.settled !== net) {
            mismatched.push({
              id: r.id,
              expected: `${p.amountPaise}/${net}`,
              got: `${r.amount}/${r.settled}`,
            });
            continue;
          }
          const fresh = await postLedger(tx, {
            kind: 'settlement',
            reference: p.id,
            description: 'Provider settlement received',
            lines: [
              { account: ACCOUNTS.bank, debit: net },
              { account: ACCOUNTS.clearing, credit: net },
            ],
          });
          if (!fresh) {
            alreadySettled++;
            continue;
          }
          await tx.payment.update({ where: { id: p.id }, data: { settledAt: new Date() } });
          matched.push(r.id);
        }
        const summary = {
          lines: rows.length,
          matched: matched.length,
          alreadySettled,
          mismatched,
          unknown,
        } satisfies Prisma.InputJsonObject;
        const run = await tx.reconciliationRun.create({ data: { actorId: user.id, summary } });
        await audit(tx, {
          actorId: user.id,
          action: 'reconciliation.run',
          resource: `reconciliation:${run.id}`,
          detail: { matched: matched.length, mismatched: mismatched.length, unknown: unknown.length },
        });
        return summary;
      },
      { timeout: 60_000 },
    );
  }
}

@Module({ imports: [PaymentsModule], controllers: [AdminController, FinanceController] })
export class AdminModule {}
