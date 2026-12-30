import { randomUUID } from 'node:crypto';
import { Controller, Delete, Get, HttpCode, Module, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AvatarCompleteBody,
  AvatarInitiateBody,
  DAY_MS,
  DeletionBody,
  PageQuery,
  SupportBody,
  UpdateMeBody,
} from '@kreator/contracts';
import { accountBalance, ACCOUNTS, audit, type User } from '@kreator/database';
import type { z } from 'zod';
import { CurrentUser, Limit } from '../common/context.js';
import { Core } from '../common/core.js';
import { checkPassword } from '../common/crypto.js';
import { AppError, conflict } from '../common/errors.js';
import { byNewest, cursorWhere, toPage } from '../common/page.js';
import { ZBody, ZQuery } from '../common/zod.js';

const DELETION_WAIT_DAYS = 14;

function imageType(b: Buffer) {
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP')
    return ['webp', 'image/webp'] as const;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['jpg', 'image/jpeg'] as const;
  if (b.toString('hex', 0, 8) === '89504e470d0a1a0a') return ['png', 'image/png'] as const;
  return null;
}

@ApiTags('Account')
@Controller('me')
class AccountController {
  constructor(private readonly core: Core) {}

  @HttpCode(204)
  @Patch()
  async update(@CurrentUser() user: User, @ZBody(UpdateMeBody) body: z.infer<typeof UpdateMeBody>) {
    await this.core.db.user.update({ where: { id: user.id }, data: body });
  }

  @Limit(20, 3600)
  @Post('avatar/initiate')
  async avatarStart(@CurrentUser() user: User, @ZBody(AvatarInitiateBody) _body: unknown) {
    const key = `avatar-uploads/${user.id}/${randomUUID()}`;
    return { key, url: await this.core.storage.signSmallPut(key) };
  }
  @HttpCode(204)
  @Post('avatar/complete')
  async avatarDone(
    @CurrentUser() user: User,
    @ZBody(AvatarCompleteBody) body: z.infer<typeof AvatarCompleteBody>,
  ) {
    if (!body.key.startsWith(`avatar-uploads/${user.id}/`))
      throw new AppError(400, 'BAD_UPLOAD', 'Upload the picture again');
    const bytes = await this.core.storage.readSmall('uploads', body.key, 1_000_000).catch(() => null);
    const type = bytes && imageType(bytes);
    if (!bytes || !type) throw new AppError(400, 'BAD_IMAGE', 'Use a JPG, PNG or WebP picture under 1 MB');
    const key = `avatars/${user.id}/${randomUUID()}.${type[0]}`;
    await this.core.storage.putBuffer('media', key, bytes, type[1]);
    await this.core.db.user.update({ where: { id: user.id }, data: { avatarKey: key } });
    await this.core.storage.deletePrefix('uploads', body.key);
  }

  @Get('notifications')
  async notifications(@CurrentUser() user: User, @ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    const rows = await this.core.db.notification.findMany({
      where: { userId: user.id, ...cursorWhere(q.cursor, 'createdAt') },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      ({ userId: _, ...r }) => r,
    );
  }
  @HttpCode(204)
  @Post('notifications/read')
  async read(@CurrentUser() user: User) {
    await this.core.db.notification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /** A copy of the personal data we hold, for access requests. */
  @Limit(5, 3600)
  @Get('export')
  async export(@CurrentUser() user: User) {
    const userId = user.id;
    const { db } = this.core;
    const [consents, memberships, payments, comments, likes, saves, follows, reports, support, creator] =
      await Promise.all([
        db.consentRecord.findMany({ where: { userId } }),
        db.membership.findMany({ where: { userId } }),
        db.payment.findMany({
          where: { userId },
          select: { id: true, amountPaise: true, status: true, createdAt: true, refundedPaise: true },
        }),
        db.comment.findMany({ where: { userId } }),
        db.like.findMany({ where: { userId } }),
        db.save.findMany({ where: { userId } }),
        db.follow.findMany({ where: { userId } }),
        db.report.findMany({
          where: { reporterId: userId },
          select: { targetType: true, reason: true, detail: true, status: true, createdAt: true },
        }),
        db.supportTicket.findMany({ where: { userId } }),
        db.creator.findUnique({
          where: { userId },
          select: {
            slug: true,
            displayName: true,
            bio: true,
            category: true,
            status: true,
            videos: { select: { id: true, caption: true, visibility: true, state: true, createdAt: true } },
          },
        }),
      ]);
    const { email, handle, displayName, bio, createdAt } = user;
    return {
      exportedAt: new Date(),
      profile: { email, handle, displayName, bio, createdAt },
      consents,
      memberships,
      payments,
      comments,
      likes,
      saves,
      follows,
      reports,
      support,
      creator,
    };
  }

  @Get('deletion')
  async deletion(@CurrentUser() user: User) {
    const r = await this.core.db.deletionRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } });
    return { scheduledFor: r?.scheduledFor ?? null };
  }
  @Limit(5, 3600)
  @Post('deletion')
  async requestDeletion(@CurrentUser() user: User, @ZBody(DeletionBody) body: z.infer<typeof DeletionBody>) {
    if (!(await checkPassword(body.password, user.passwordHash)))
      throw new AppError(401, 'BAD_PASSWORD', 'The password is wrong');
    const { db } = this.core;
    if (await db.deletionRequest.findFirst({ where: { userId: user.id, status: 'PENDING' } }))
      throw conflict('ALREADY_REQUESTED', 'Deletion is already scheduled');
    const live = await db.membership.count({
      where: { creator: { userId: user.id }, status: { in: ['ACTIVE', 'PAST_DUE'] } },
    });
    if (live)
      throw conflict(
        'HAS_SUBSCRIBERS',
        'You still have paying subscribers. Contact support to close the creator account first.',
      );
    const creator = await db.creator.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (creator && (await accountBalance(db, ACCOUNTS.creatorPayable(creator.id))) > 0)
      throw conflict('HAS_BALANCE', 'You still have earnings to withdraw. Request a payout first.');
    const r = await db.deletionRequest.create({
      data: { userId: user.id, scheduledFor: new Date(Date.now() + DELETION_WAIT_DAYS * DAY_MS) },
    });
    await audit(db, { actorId: user.id, action: 'account.deletion_requested', resource: `user:${user.id}` });
    return { scheduledFor: r.scheduledFor };
  }
  @HttpCode(204)
  @Delete('deletion')
  async cancelDeletion(@CurrentUser() user: User) {
    await this.core.db.deletionRequest.updateMany({
      where: { userId: user.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  }

  @Get('support')
  support(@CurrentUser() user: User) {
    return this.core.db.supportTicket.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 50,
      omit: { userId: true },
    });
  }
  @Limit(10, 3600)
  @Post('support')
  async ask(@CurrentUser() user: User, @ZBody(SupportBody) body: z.infer<typeof SupportBody>) {
    const t = await this.core.db.supportTicket.create({ data: { ...body, userId: user.id } });
    return { id: t.id };
  }
}

@Module({ controllers: [AccountController] })
export class AccountModule {}
