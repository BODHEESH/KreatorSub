import { Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ReportBody, ReviewAppealBody, ReviewReportBody, ReviewVideoBody } from '@kreator/contracts';
import {
  audit,
  isUniqueViolation,
  notify,
  type Prisma,
  type TargetType,
  type Tx,
  type User,
} from '@kreator/database';
import type { z } from 'zod';
import { CurrentUser, Limit, Req, Staff, type AppRequest } from '../common/context.js';
import { Core } from '../common/core.js';
import { conflict, notFound } from '../common/errors.js';
import { ZBody } from '../common/zod.js';

@ApiTags('Reports')
@Controller('reports')
class ReportsController {
  constructor(private readonly core: Core) {}

  @Limit(20, 3600)
  @HttpCode(204)
  @Post()
  async report(@CurrentUser() user: User, @ZBody(ReportBody) body: z.infer<typeof ReportBody>) {
    const evidence = await this.snapshot(body.targetType, body.targetId);
    if (!evidence) throw notFound('That content');
    try {
      await this.core.db.report.create({ data: { ...body, reporterId: user.id, evidence } });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e; // the same person reporting again changes nothing
    }
  }
  /** Keep what was reported as it looked then, in case it is edited or deleted later. */
  private async snapshot(type: TargetType, id: string): Promise<Prisma.InputJsonObject | null> {
    const { db } = this.core;
    if (type === 'VIDEO') {
      const v = await db.video.findUnique({ where: { id }, include: { creator: true } });
      return v && { videoId: v.id, caption: v.caption, creator: v.creator.slug };
    }
    if (type === 'COMMENT') {
      const c = await db.comment.findUnique({ where: { id }, include: { user: true } });
      return c && { videoId: c.videoId, body: c.body, author: c.user.handle };
    }
    const c = await db.creator.findUnique({ where: { id } });
    return c && { creator: c.slug, displayName: c.displayName, bio: c.bio };
  }
}

@ApiTags('Admin: moderation')
@Staff('MODERATOR')
@Controller('admin/moderation')
class ModerationController {
  constructor(private readonly core: Core) {}

  @Get()
  async queue() {
    const { db, storage } = this.core;
    const [videos, reports, appeals] = await Promise.all([
      db.video.findMany({
        where: { moderation: 'PENDING', state: { in: ['READY', 'PUBLISHED'] } },
        include: { creator: true, asset: true },
        orderBy: { createdAt: 'asc' },
        take: 50,
      }),
      db.report.findMany({
        where: { status: 'OPEN' },
        orderBy: { createdAt: 'asc' },
        take: 50,
        omit: { reporterId: true },
      }),
      db.appeal.findMany({
        where: { status: 'OPEN' },
        include: { video: { include: { creator: true } } },
        orderBy: { createdAt: 'asc' },
        take: 50,
      }),
    ]);
    return {
      videos: videos.map((v) => ({
        id: v.id,
        caption: v.caption,
        visibility: v.visibility,
        creator: v.creator.slug,
        durationSec: Math.round((v.durationMs ?? 0) / 1000),
        createdAt: v.createdAt,
        posterUrl: v.asset ? storage.publicUrl(v.asset.posterKey) : null,
      })),
      reports,
      appeals: appeals.map((a) => ({
        id: a.id,
        message: a.message,
        createdAt: a.createdAt,
        videoId: a.videoId,
        caption: a.video.caption,
        creator: a.video.creator.slug,
        rejectedFor: a.video.moderationReason,
      })),
    };
  }

  private async decide(
    tx: Tx,
    req: AppRequest,
    targetType: TargetType,
    targetId: string,
    decision: string,
    reason: string,
  ) {
    await tx.moderationAction.create({
      data: { actorId: req.user!.id, targetType, targetId, decision, reason },
    });
    await audit(tx, {
      actorId: req.user!.id,
      action: `moderation.${decision.toLowerCase()}`,
      resource: `${targetType.toLowerCase()}:${targetId}`,
      detail: { reason },
      correlationId: req.correlationId,
    });
  }
  private async rejectVideo(tx: Tx, id: string, reason: string) {
    const v = await tx.video.update({
      where: { id },
      data: { moderation: 'REJECTED', moderationReason: reason },
      include: { creator: true },
    });
    await notify(
      tx,
      v.creator.userId,
      'MODERATION',
      'A video was not approved. You can appeal.',
      '/studio/library',
    );
  }

  @HttpCode(204)
  @Post('videos/:id')
  async video(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(ReviewVideoBody) { decision, reason }: z.infer<typeof ReviewVideoBody>,
  ) {
    await this.core.db.$transaction(async (tx) => {
      const v = await tx.video.findFirst({
        where: { id, state: { in: ['READY', 'PUBLISHED'] } },
        include: { creator: true },
      });
      if (!v) throw notFound('That video');
      if (decision === 'APPROVE') {
        await tx.video.update({ where: { id }, data: { moderation: 'APPROVED', moderationReason: null } });
        await notify(
          tx,
          v.creator.userId,
          'MODERATION',
          v.state === 'PUBLISHED'
            ? 'Your video was approved and is live'
            : 'Your video was approved. Publish it when you are ready.',
          '/studio/library',
        );
      } else await this.rejectVideo(tx, id, reason);
      await this.decide(tx, req, 'VIDEO', id, decision, reason);
    });
  }

  @HttpCode(204)
  @Post('reports/:id')
  async report(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(ReviewReportBody) { decision, reason }: z.infer<typeof ReviewReportBody>,
  ) {
    await this.core.db.$transaction(async (tx) => {
      const r = await tx.report.findFirst({ where: { id, status: 'OPEN' } });
      if (!r) throw notFound('That report');
      const remove = decision === 'REMOVE_CONTENT';
      if (remove && r.targetType === 'CREATOR')
        throw conflict(
          'ESCALATE',
          'An administrator has to suspend a creator. Ask one from the Creators page.',
        );
      if (remove && r.targetType === 'VIDEO') await this.rejectVideo(tx, r.targetId, reason);
      if (remove && r.targetType === 'COMMENT') {
        const gone = await tx.comment.updateMany({
          where: { id: r.targetId, removedAt: null },
          data: { removedAt: new Date() },
        });
        const c = await tx.comment.findUnique({ where: { id: r.targetId } });
        if (gone.count && c)
          await tx.video.update({ where: { id: c.videoId }, data: { commentCount: { decrement: 1 } } });
      }
      // One decision settles every open report about the same thing.
      await tx.report.updateMany({
        where: { targetType: r.targetType, targetId: r.targetId, status: 'OPEN' },
        data: { status: remove ? 'ACTIONED' : 'DISMISSED', resolvedAt: new Date() },
      });
      await this.decide(tx, req, r.targetType, r.targetId, decision, reason);
    });
  }

  @HttpCode(204)
  @Post('appeals/:id')
  async appeal(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(ReviewAppealBody) { decision, reason }: z.infer<typeof ReviewAppealBody>,
  ) {
    await this.core.db.$transaction(async (tx) => {
      const a = await tx.appeal.findFirst({
        where: { id, status: 'OPEN' },
        include: { video: { include: { creator: true } } },
      });
      if (!a) throw notFound('That appeal');
      const back = decision === 'REINSTATE';
      await tx.appeal.update({
        where: { id },
        data: { status: back ? 'REINSTATED' : 'UPHELD', response: reason, resolvedAt: new Date() },
      });
      if (back)
        await tx.video.update({
          where: { id: a.videoId },
          data: { moderation: 'APPROVED', moderationReason: null },
        });
      await notify(
        tx,
        a.video.creator.userId,
        'MODERATION',
        back
          ? 'Your appeal worked and the video is back'
          : 'Your appeal was reviewed and the decision stands',
        '/studio/library',
      );
      await this.decide(tx, req, 'VIDEO', a.videoId, `APPEAL_${decision}`, reason);
    });
  }
}

@Module({ controllers: [ReportsController, ModerationController] })
export class ModerationModule {}
