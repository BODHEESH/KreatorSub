import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  Module,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CreatorApplyBody,
  DAY_MS,
  PageQuery,
  PlanBody,
  UpdateCreatorBody,
  UpdatePlanBody,
  VerifyCreatorBody,
  type PlanView,
} from '@kreator/contracts';
import {
  accountBalance,
  ACCOUNTS,
  isUniqueViolation,
  notify,
  type Creator,
  type Plan,
  type User,
} from '@kreator/database';
import type { z } from 'zod';
import { CurrentUser, Limit, Public } from '../common/context.js';
import { Core } from '../common/core.js';
import { encrypt } from '../common/crypto.js';
import { AppError, conflict, forbidden, notFound } from '../common/errors.js';
import { byNewest, cursorWhere, toPage } from '../common/page.js';
import { ZBody, ZQuery } from '../common/zod.js';
import { CardService } from '../feed/cards.js';

const planView = (p: Plan): PlanView => ({
  id: p.id,
  name: p.name,
  description: p.description,
  pricePaise: p.pricePaise,
  active: p.active,
});

@Injectable()
export class CreatorsService {
  constructor(private readonly core: Core) {}
  /** The caller's own creator account. Every studio query is scoped by this id. */
  async mine(user: User): Promise<Creator> {
    const c = await this.core.db.creator.findUnique({ where: { userId: user.id } });
    if (!c) throw forbidden('Set up a creator account first', 'NOT_A_CREATOR');
    return c;
  }
}

@ApiTags('Creators')
@Controller('creators')
class CreatorsController {
  constructor(
    private readonly core: Core,
    private readonly creators: CreatorsService,
    private readonly cards: CardService,
  ) {}

  @Limit(10, 3600)
  @Post('apply')
  async apply(@CurrentUser() user: User, @ZBody(CreatorApplyBody) body: z.infer<typeof CreatorApplyBody>) {
    if (!user.emailVerifiedAt) throw forbidden('Confirm your email first', 'EMAIL_UNVERIFIED');
    const { acceptCreatorTerms: _, ...data } = body;
    try {
      const c = await this.core.db.$transaction(async (tx) => {
        const created = await tx.creator.create({ data: { ...data, userId: user.id } });
        await tx.user.update({ where: { id: user.id }, data: { roles: { push: 'CREATOR' } } });
        await tx.consentRecord.create({
          data: { userId: user.id, kind: 'creator-agreement', version: '2026-12-draft' },
        });
        return created;
      });
      return { id: c.id, slug: c.slug, status: c.status };
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      if (await this.core.db.creator.findUnique({ where: { userId: user.id } }))
        throw conflict('ALREADY_CREATOR', 'You already have a creator account');
      throw new AppError(409, 'SLUG_TAKEN', 'That page address is taken', {
        slug: 'That page address is taken',
      });
    }
  }

  @Get('me')
  async me(@CurrentUser() user: User) {
    const { identityEnc: _, ...c } = await this.creators.mine(user);
    const partnership = await this.core.db.partnership.findUnique({
      where: { creatorId: c.id },
      select: { status: true, checklist: true },
    });
    return { ...c, partnership };
  }
  @HttpCode(204)
  @Patch('me')
  async update(@CurrentUser() user: User, @ZBody(UpdateCreatorBody) body: z.infer<typeof UpdateCreatorBody>) {
    const c = await this.creators.mine(user);
    await this.core.db.creator.update({ where: { id: c.id }, data: body });
  }
  @Limit(5, 3600)
  @HttpCode(204)
  @Post('verify')
  async verify(@CurrentUser() user: User, @ZBody(VerifyCreatorBody) body: z.infer<typeof VerifyCreatorBody>) {
    const c = await this.creators.mine(user);
    if (c.verification === 'VERIFIED' || c.verification === 'PENDING')
      throw conflict('ALREADY_SENT', 'Your verification is already in progress or done');
    await this.core.db.creator.update({
      where: { id: c.id },
      data: {
        verification: 'PENDING',
        identityEnc: encrypt(this.core.config.DATA_ENCRYPTION_KEY, JSON.stringify(body)),
      },
    });
  }

  @Get('dashboard')
  async dashboard(@CurrentUser() user: User) {
    const c = await this.creators.mine(user);
    const { db } = this.core;
    const since = new Date(Date.now() - 30 * DAY_MS);
    const [followers, subscribers, monthly, videos, balancePaise, earned, views] = await Promise.all([
      db.follow.count({ where: { creatorId: c.id } }),
      db.membership.count({ where: { creatorId: c.id, status: { in: ['ACTIVE', 'PAST_DUE'] } } }),
      db.membership.aggregate({
        where: { creatorId: c.id, status: 'ACTIVE', cancelAtPeriodEnd: false },
        _sum: { pricePaise: true },
      }),
      db.video.groupBy({ by: ['state'], where: { creatorId: c.id }, _count: true }),
      accountBalance(db, ACCOUNTS.creatorPayable(c.id)),
      db.payment.aggregate({
        where: { creatorId: c.id, capturedAt: { gte: since } },
        _sum: { creatorPaise: true },
      }),
      db.video.aggregate({ where: { creatorId: c.id }, _sum: { viewCount: true, likeCount: true } }),
    ]);
    const top = await db.video.findMany({
      where: { creatorId: c.id, state: 'PUBLISHED' },
      orderBy: { viewCount: 'desc' },
      take: 5,
      include: { asset: true },
    });
    return {
      status: c.status,
      verification: c.verification,
      followers,
      subscribers,
      monthlyPaise: monthly._sum.pricePaise ?? 0,
      balancePaise,
      earned30dPaise: earned._sum.creatorPaise ?? 0,
      views: views._sum.viewCount ?? 0,
      likes: views._sum.likeCount ?? 0,
      videos: Object.fromEntries(videos.map((v) => [v.state, v._count])),
      top: top.map((v) => ({
        id: v.id,
        caption: v.caption,
        views: v.viewCount,
        likes: v.likeCount,
        posterUrl: v.asset ? this.core.storage.publicUrl(v.asset.posterKey) : null,
      })),
    };
  }

  @Get('me/subscribers')
  async subscribers(@CurrentUser() user: User, @ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    const c = await this.creators.mine(user);
    const rows = await this.core.db.membership.findMany({
      where: { creatorId: c.id, status: { not: 'PENDING' }, ...cursorWhere(q.cursor, 'createdAt') },
      include: { user: true, plan: true },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    // Creators see public profile details only, never the email address.
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (m) => ({
        id: m.id,
        handle: m.user.handle,
        displayName: m.user.displayName,
        avatarUrl: this.core.avatarUrl(m.user.avatarKey),
        plan: m.plan.name,
        pricePaise: m.pricePaise,
        status: m.status,
        cancelAtPeriodEnd: m.cancelAtPeriodEnd,
        since: m.createdAt,
        currentPeriodEnd: m.currentPeriodEnd,
      }),
    );
  }

  @Get('me/plans')
  async myPlans(@CurrentUser() user: User) {
    const c = await this.creators.mine(user);
    const plans = await this.core.db.plan.findMany({
      where: { creatorId: c.id },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { memberships: { where: { status: { in: ['ACTIVE', 'PAST_DUE'] } } } } } },
    });
    return plans.map((p) => ({ ...planView(p), subscribers: p._count.memberships }));
  }
  @Post('me/plans')
  async addPlan(@CurrentUser() user: User, @ZBody(PlanBody) body: z.infer<typeof PlanBody>) {
    const c = await this.creators.mine(user);
    if ((await this.core.db.plan.count({ where: { creatorId: c.id, active: true } })) >= 5)
      throw conflict('TOO_MANY_PLANS', 'You can offer up to 5 plans at a time');
    return planView(await this.core.db.plan.create({ data: { ...body, creatorId: c.id } }));
  }
  /** Price is fixed once created: existing subscribers agreed to it. Offer a new plan to change it. */
  @HttpCode(204)
  @Patch('me/plans/:id')
  async editPlan(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(UpdatePlanBody) body: z.infer<typeof UpdatePlanBody>,
  ) {
    const c = await this.creators.mine(user);
    const r = await this.core.db.plan.updateMany({ where: { id, creatorId: c.id }, data: body });
    if (!r.count) throw notFound('That plan');
  }

  @Public()
  @Get(':slug')
  async storefront(@CurrentUser() viewer: User | null, @Param('slug') slug: string) {
    const c = await this.core.db.creator.findFirst({
      where: { slug: slug.toLowerCase(), status: 'APPROVED', user: { status: 'ACTIVE' } },
    });
    if (!c) throw notFound('That creator');
    const [card, followers, posts, plans, membership] = await Promise.all([
      this.cards.creators([c.id], viewer?.id ?? null).then((m) => m.get(c.id)!),
      this.core.db.follow.count({ where: { creatorId: c.id } }),
      this.core.db.video.count({ where: { creatorId: c.id, state: 'PUBLISHED', moderation: 'APPROVED' } }),
      this.core.db.plan.findMany({
        where: { creatorId: c.id, active: true },
        orderBy: { pricePaise: 'asc' },
      }),
      viewer
        ? this.core.db.membership.findFirst({
            where: { userId: viewer.id, creatorId: c.id, status: { in: ['ACTIVE', 'PAST_DUE'] } },
            select: { id: true, planId: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true },
          })
        : null,
    ]);
    return {
      ...card,
      bio: c.bio,
      category: c.category,
      followers,
      posts,
      plans: plans.map(planView),
      membership,
    };
  }
  @Public()
  @Get(':id/plans')
  async plans(@Param('id', ParseUUIDPipe) creatorId: string) {
    return (
      await this.core.db.plan.findMany({
        where: { creatorId, active: true, creator: { status: 'APPROVED' } },
        orderBy: { pricePaise: 'asc' },
      })
    ).map(planView);
  }

  @Limit(120, 3600)
  @HttpCode(204)
  @Put(':id/follow')
  async follow(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) creatorId: string) {
    const c = await this.core.db.creator.findFirst({ where: { id: creatorId, status: 'APPROVED' } });
    if (!c) throw notFound('That creator');
    if (c.userId === user.id) throw conflict('OWN_ACCOUNT', 'You cannot follow yourself');
    const r = await this.core.db.follow.createMany({
      data: [{ userId: user.id, creatorId }],
      skipDuplicates: true,
    });
    if (r.count) await notify(this.core.db, c.userId, 'FOLLOW', `${user.displayName} started following you`);
  }
  @HttpCode(204)
  @Delete(':id/follow')
  async unfollow(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) creatorId: string) {
    await this.core.db.follow.deleteMany({ where: { userId: user.id, creatorId } });
  }
}

@Module({
  controllers: [CreatorsController],
  providers: [CreatorsService, CardService],
  exports: [CreatorsService, CardService],
})
export class CreatorsModule {}
