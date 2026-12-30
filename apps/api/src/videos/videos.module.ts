import { randomUUID } from 'node:crypto';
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
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AppealBody,
  CommentBody,
  CompleteUploadBody,
  InitiateUploadBody,
  PageQuery,
  PlaybackEventBody,
  UpdateVideoBody,
  type CommentView,
} from '@kreator/contracts';
import { audit, enqueue, notify, type User, type Video, type VideoAsset } from '@kreator/database';
import { PART_SIZE, partCount } from '@kreator/media';
import type { Response } from 'express';
import type { z } from 'zod';
import { CurrentUser, Limit, Public, viewerId } from '../common/context.js';
import { Core } from '../common/core.js';
import { AppError, conflict, forbidden, notFound } from '../common/errors.js';
import { byNewest, cursorWhere, toPage } from '../common/page.js';
import { ZBody, ZQuery } from '../common/zod.js';
import { CreatorsModule, CreatorsService } from '../creators/creators.module.js';
import { CardService, VISIBLE } from '../feed/cards.js';

const PLAYBACK_TTL_SECONDS = 600;
const UPLOAD_TTL_MS = 24 * 3600_000;

@Injectable()
export class VideosService {
  constructor(
    private readonly core: Core,
    private readonly creators: CreatorsService,
    private readonly cards: CardService,
  ) {}

  async own(user: User, id: string) {
    const c = await this.creators.mine(user);
    const v = await this.core.db.video.findFirst({
      where: { id, creatorId: c.id, state: { not: 'REMOVED' } },
      include: { upload: true, asset: true, creator: true },
    });
    if (!v) throw notFound('That video');
    return v;
  }
  async visible(id: string) {
    const v = await this.core.db.video.findFirst({
      where: { AND: [VISIBLE, { id }] },
      include: { asset: true, creator: true },
    });
    if (!v) throw notFound('That reel');
    return v;
  }
  /** For likes, comments and saves: a premium reel is only open to people who can watch it. */
  async watchable(user: User, id: string) {
    const v = await this.visible(id);
    if (
      v.visibility === 'PREMIUM' &&
      v.creator.userId !== user.id &&
      !(await this.cards.entitledTo(user.id, [v.creatorId])).has(v.creatorId)
    ) {
      throw forbidden('Subscribe to this creator first', 'SUBSCRIPTION_REQUIRED');
    }
    return v;
  }

  studioView(v: Video & { asset: VideoAsset | null }) {
    return {
      id: v.id,
      caption: v.caption,
      visibility: v.visibility,
      state: v.state,
      moderation: v.moderation,
      moderationReason: v.moderationReason,
      failureReason: v.failureReason,
      durationSec: Math.round((v.durationMs ?? 0) / 1000),
      width: v.width,
      height: v.height,
      renditions: v.asset ? (v.asset.renditions as { name: string }[]).map((r) => r.name) : [],
      posterUrl: v.asset ? this.core.storage.publicUrl(v.asset.posterKey) : null,
      likes: v.likeCount,
      comments: v.commentCount,
      views: v.viewCount,
      createdAt: v.createdAt,
      publishedAt: v.publishedAt,
    };
  }

  async initiate(user: User, body: z.infer<typeof InitiateUploadBody>) {
    const c = await this.creators.mine(user);
    if (c.status === 'SUSPENDED' || c.status === 'REJECTED')
      throw forbidden('This creator account cannot upload', 'CREATOR_BLOCKED');
    const max = this.core.config.MAX_UPLOAD_MB;
    if (body.sizeBytes > max * 1024 * 1024)
      throw new AppError(413, 'TOO_LARGE', `Videos can be up to ${max} MB`);
    const id = randomUUID();
    const key = `uploads/${c.id}/${id}/source`;
    const storageRef = await this.core.storage.createUpload(key);
    const video = await this.core.db.video.create({
      data: {
        creatorId: c.id,
        caption: body.caption,
        visibility: body.visibility,
        publishWhenReady: body.publishWhenReady,
        upload: {
          create: {
            id,
            key,
            storageRef,
            fileName: body.fileName,
            sizeBytes: body.sizeBytes,
            sha256: body.sha256,
            expiresAt: new Date(Date.now() + UPLOAD_TTL_MS),
          },
        },
      },
    });
    return {
      videoId: video.id,
      uploadId: id,
      partSize: PART_SIZE,
      done: [] as number[],
      parts: await this.core.storage.signParts(key, storageRef, body.sizeBytes),
    };
  }

  async complete(user: User, uploadId: string) {
    const c = await this.creators.mine(user);
    const u = await this.core.db.videoUpload.findFirst({
      where: { id: uploadId, video: { creatorId: c.id } },
    });
    if (!u) throw notFound('That upload');
    if (u.status === 'COMPLETED') return { videoId: u.videoId, state: 'PROCESSING' as const };
    if (u.status !== 'PENDING') throw conflict('UPLOAD_EXPIRED', 'This upload expired. Start again.');
    const done = await this.core.storage.listParts(u.key, u.storageRef);
    if (done.length !== partCount(u.sizeBytes))
      throw conflict('UPLOAD_INCOMPLETE', 'Some of the file has not arrived yet. Resume the upload.');
    const size = await this.core.storage.completeUpload(u.key, u.storageRef);
    if (size !== u.sizeBytes)
      throw conflict('UPLOAD_MISMATCH', 'The uploaded file is a different size than expected. Start again.');
    await this.core.db.$transaction(async (tx) => {
      await tx.videoUpload.update({
        where: { id: u.id },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      await tx.video.updateMany({
        where: { id: u.videoId, state: 'UPLOADING' },
        data: { state: 'PROCESSING' },
      });
      await enqueue(tx, 'video.process', `video.process:${u.videoId}`, { videoId: u.videoId });
    });
    return { videoId: u.videoId, state: 'PROCESSING' as const };
  }
}

@ApiTags('Videos')
@Controller('videos')
class VideosController {
  constructor(
    private readonly core: Core,
    private readonly videos: VideosService,
    private readonly creators: CreatorsService,
    private readonly cards: CardService,
  ) {}

  @Get()
  async library(@CurrentUser() user: User, @ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    const c = await this.creators.mine(user);
    const rows = await this.core.db.video.findMany({
      where: { creatorId: c.id, state: { not: 'REMOVED' }, ...cursorWhere(q.cursor, 'createdAt') },
      include: { asset: true, appeals: { orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (v) => ({ ...this.videos.studioView(v), appeal: v.appeals[0]?.status ?? null }),
    );
  }

  @Limit(60, 3600)
  @Post('upload/initiate')
  initiate(@CurrentUser() user: User, @ZBody(InitiateUploadBody) body: z.infer<typeof InitiateUploadBody>) {
    return this.videos.initiate(user, body);
  }
  /** Fresh links plus the parts already stored, so a dropped connection can carry on. */
  @Get('upload/:uploadId')
  async resume(@CurrentUser() user: User, @Param('uploadId', ParseUUIDPipe) id: string) {
    const c = await this.creators.mine(user);
    const u = await this.core.db.videoUpload.findFirst({
      where: { id, status: 'PENDING', video: { creatorId: c.id } },
    });
    if (!u) throw notFound('That upload');
    const [done, parts] = await Promise.all([
      this.core.storage.listParts(u.key, u.storageRef),
      this.core.storage.signParts(u.key, u.storageRef, u.sizeBytes),
    ]);
    return { videoId: u.videoId, uploadId: u.id, partSize: PART_SIZE, done, parts };
  }
  @HttpCode(200)
  @Post('upload/complete')
  complete(@CurrentUser() user: User, @ZBody(CompleteUploadBody) body: z.infer<typeof CompleteUploadBody>) {
    return this.videos.complete(user, body.uploadId);
  }

  @Get(':id/status')
  async status(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    return this.videos.studioView(await this.videos.own(user, id));
  }

  @Patch(':id')
  async update(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(UpdateVideoBody) body: z.infer<typeof UpdateVideoBody>,
  ) {
    const v = await this.videos.own(user, id);
    // Approval covered the old caption, so changed words go back to a reviewer.
    const recheck = body.caption !== undefined && body.caption !== v.caption && v.moderation === 'APPROVED';
    const next = await this.core.db.video.update({
      where: { id },
      data: { ...body, ...(recheck ? { moderation: 'PENDING' as const } : {}) },
      include: { asset: true },
    });
    return this.videos.studioView(next);
  }
  @HttpCode(204)
  @Post(':id/publish')
  async publish(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const v = await this.videos.own(user, id);
    if (v.creator.status !== 'APPROVED')
      throw forbidden('Your creator account must be approved before you can publish', 'CREATOR_NOT_APPROVED');
    const r = await this.core.db.video.updateMany({
      where: { id, state: 'READY' },
      data: { state: 'PUBLISHED', publishedAt: new Date() },
    });
    if (!r.count) throw conflict('NOT_READY', 'Only a processed, unpublished video can be published');
  }
  @HttpCode(204)
  @Post(':id/unpublish')
  async unpublish(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.videos.own(user, id);
    await this.core.db.video.updateMany({
      where: { id, state: 'PUBLISHED' },
      data: { state: 'READY', publishedAt: null },
    });
  }
  @HttpCode(204)
  @Delete(':id')
  async remove(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.videos.own(user, id);
    await this.core.db.$transaction(async (tx) => {
      await tx.video.update({ where: { id }, data: { state: 'REMOVED' } });
      await audit(tx, { actorId: user.id, action: 'video.deleted_by_creator', resource: `video:${id}` });
    });
  }
  @Limit(10, 3600)
  @HttpCode(204)
  @Post(':id/appeal')
  async appeal(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) id: string,
    @ZBody(AppealBody) body: z.infer<typeof AppealBody>,
  ) {
    const v = await this.videos.own(user, id);
    if (v.moderation !== 'REJECTED')
      throw conflict('NOTHING_TO_APPEAL', 'Only a rejected video can be appealed');
    if (await this.core.db.appeal.findFirst({ where: { videoId: id, status: 'OPEN' } }))
      throw conflict('APPEAL_OPEN', 'Your appeal is already being reviewed');
    await this.core.db.appeal.create({ data: { videoId: id, message: body.message } });
  }

  @Public()
  @Limit(600, 300)
  @Get(':id/playback')
  async playback(
    @CurrentUser() user: User | null,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const v = await this.core.db.video.findUnique({
      where: { id },
      include: { asset: true, creator: { include: { user: { select: { status: true } } } } },
    });
    if (!v?.asset || v.state === 'REMOVED') throw notFound('That reel');
    const isOwner = v.creator.userId === user?.id;
    const isReviewer = Boolean(user?.roles.includes('MODERATOR'));
    const isLive =
      v.state === 'PUBLISHED' &&
      v.moderation === 'APPROVED' &&
      v.creator.status === 'APPROVED' &&
      v.creator.user.status === 'ACTIVE';
    if (!isLive && !isOwner && !isReviewer) throw notFound('That reel');
    if (v.visibility === 'PREMIUM' && !isOwner && !isReviewer) {
      if (!user) throw new AppError(401, 'SIGN_IN_REQUIRED', 'Log in and subscribe to watch this');
      if (!(await this.cards.entitledTo(user.id, [v.creatorId])).has(v.creatorId))
        throw forbidden('Subscribe to watch this', 'SUBSCRIPTION_REQUIRED');
    }
    const grant = this.core.storage.grantPlayback(v.asset.prefix, PLAYBACK_TTL_SECONDS);
    for (const c of grant.cookies) {
      res.cookie(c.name, c.value, {
        path: c.path,
        domain: c.domain,
        httpOnly: true,
        sameSite: 'lax',
        secure: this.core.config.WEB_ORIGIN.startsWith('https://'),
        expires: grant.expiresAt,
        encode: String,
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    return { manifestUrl: grant.manifestUrl, expiresAt: grant.expiresAt };
  }

  @Public()
  @Limit(600, 300)
  @HttpCode(204)
  @Post(':id/events')
  async event(
    @Param('id', ParseUUIDPipe) videoId: string,
    @ZBody(PlaybackEventBody) body: z.infer<typeof PlaybackEventBody>,
  ) {
    const v = await this.videos.visible(videoId);
    await this.core.db.$transaction([
      this.core.db.playbackEvent.create({ data: { videoId: v.id, ...body } }),
      ...(body.kind === 'START'
        ? [this.core.db.video.update({ where: { id: v.id }, data: { viewCount: { increment: 1 } } })]
        : []),
    ]);
  }

  @Limit(300, 300)
  @HttpCode(204)
  @Put(':id/like')
  async like(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    const v = await this.videos.watchable(user, id);
    await this.core.db.$transaction(async (tx) => {
      const r = await tx.like.createMany({ data: [{ userId: user.id, videoId: id }], skipDuplicates: true });
      if (!r.count) return;
      await tx.video.update({ where: { id }, data: { likeCount: { increment: 1 } } });
      if (v.creator.userId !== user.id)
        await notify(tx, v.creator.userId, 'LIKE', `${user.displayName} liked your reel`, `/reels/${id}`);
    });
  }
  @HttpCode(204)
  @Delete(':id/like')
  async unlike(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.core.db.$transaction(async (tx) => {
      const r = await tx.like.deleteMany({ where: { userId: user.id, videoId: id } });
      if (r.count) await tx.video.update({ where: { id }, data: { likeCount: { decrement: 1 } } });
    });
  }
  @Limit(300, 300)
  @HttpCode(204)
  @Put(':id/save')
  async save(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.videos.visible(id);
    await this.core.db.save.createMany({ data: [{ userId: user.id, videoId: id }], skipDuplicates: true });
  }
  @HttpCode(204)
  @Delete(':id/save')
  async unsave(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.core.db.save.deleteMany({ where: { userId: user.id, videoId: id } });
  }

  @Public()
  @Get(':id/comments')
  async comments(
    @CurrentUser() user: User | null,
    @Param('id', ParseUUIDPipe) videoId: string,
    @ZQuery(PageQuery) q: z.infer<typeof PageQuery>,
  ) {
    const v = await this.videos.visible(videoId);
    if (v.visibility === 'PREMIUM') {
      if (!user) throw new AppError(401, 'SIGN_IN_REQUIRED', 'Log in and subscribe to see comments');
      await this.videos.watchable(user, videoId);
    }
    const rows = await this.core.db.comment.findMany({
      where: { videoId, removedAt: null, ...cursorWhere(q.cursor, 'createdAt') },
      include: { user: true },
      orderBy: byNewest('createdAt'),
      take: q.limit + 1,
    });
    return toPage(
      rows,
      q.limit,
      (r) => r.createdAt,
      (c): CommentView => ({
        id: c.id,
        body: c.body,
        createdAt: c.createdAt.toISOString(),
        mine: c.userId === viewerId(user),
        author: {
          handle: c.user.handle,
          displayName: c.user.displayName,
          avatarUrl: this.core.avatarUrl(c.user.avatarKey),
        },
      }),
    );
  }
  @Limit(30, 300)
  @Post(':id/comments')
  async comment(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) videoId: string,
    @ZBody(CommentBody) body: z.infer<typeof CommentBody>,
  ) {
    const v = await this.videos.watchable(user, videoId);
    const c = await this.core.db.$transaction(async (tx) => {
      const created = await tx.comment.create({ data: { videoId, userId: user.id, body: body.body } });
      await tx.video.update({ where: { id: videoId }, data: { commentCount: { increment: 1 } } });
      if (v.creator.userId !== user.id)
        await notify(
          tx,
          v.creator.userId,
          'COMMENT',
          `${user.displayName} commented: ${body.body.slice(0, 80)}`,
          `/reels/${videoId}`,
        );
      return created;
    });
    return { id: c.id };
  }
  /** The author or the reel's creator may delete a comment. */
  @HttpCode(204)
  @Delete(':id/comments/:commentId')
  async uncomment(
    @CurrentUser() user: User,
    @Param('id', ParseUUIDPipe) videoId: string,
    @Param('commentId', ParseUUIDPipe) id: string,
  ) {
    await this.core.db.$transaction(async (tx) => {
      const r = await tx.comment.updateMany({
        where: {
          id,
          videoId,
          removedAt: null,
          OR: [{ userId: user.id }, { video: { creator: { userId: user.id } } }],
        },
        data: { removedAt: new Date() },
      });
      if (!r.count) throw notFound('That comment');
      await tx.video.update({ where: { id: videoId }, data: { commentCount: { decrement: 1 } } });
    });
  }
}

@Module({ imports: [CreatorsModule], controllers: [VideosController], providers: [VideosService] })
export class VideosModule {}
