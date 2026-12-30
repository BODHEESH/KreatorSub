import { Injectable } from '@nestjs/common';
import { isEntitled, type CreatorCard, type Reel } from '@kreator/contracts';
import { getSettings, type Prisma, type Video, type VideoAsset } from '@kreator/database';
import { Core } from '../common/core.js';

/** What the public may see. Every feed, search and storefront query starts from this. */
export const VISIBLE = {
  state: 'PUBLISHED',
  moderation: 'APPROVED',
  creator: { status: 'APPROVED', user: { status: 'ACTIVE' } },
} satisfies Prisma.VideoWhereInput;

@Injectable()
export class CardService {
  constructor(private readonly core: Core) {}

  /** Creator ids this viewer has paid access to right now. The only source of entitlement. */
  async entitledTo(userId: string | null, creatorIds: string[]): Promise<Set<string>> {
    if (!userId || !creatorIds.length) return new Set();
    const [settings, rows] = await Promise.all([
      getSettings(this.core.db),
      this.core.db.membership.findMany({
        where: { userId, creatorId: { in: creatorIds }, status: { in: ['ACTIVE', 'PAST_DUE'] } },
        select: { creatorId: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true },
      }),
    ]);
    return new Set(rows.filter((m) => isEntitled(m, settings.graceDays)).map((m) => m.creatorId));
  }

  async creators(ids: string[], userId: string | null): Promise<Map<string, CreatorCard>> {
    const unique = [...new Set(ids)];
    const { db } = this.core;
    const [rows, follows, entitled, prices] = await Promise.all([
      db.creator.findMany({
        where: { id: { in: unique } },
        include: { user: { select: { avatarKey: true } } },
      }),
      userId
        ? db.follow.findMany({ where: { userId, creatorId: { in: unique } }, select: { creatorId: true } })
        : [],
      this.entitledTo(userId, unique),
      db.plan.groupBy({
        by: ['creatorId'],
        where: { creatorId: { in: unique }, active: true },
        _min: { pricePaise: true },
      }),
    ]);
    const following = new Set(follows.map((f) => f.creatorId));
    const from = new Map(prices.map((p) => [p.creatorId, p._min.pricePaise]));
    return new Map(
      rows.map((c) => [
        c.id,
        {
          id: c.id,
          slug: c.slug,
          displayName: c.displayName,
          avatarUrl: this.core.avatarUrl(c.user.avatarKey),
          verified: c.verification === 'VERIFIED',
          following: following.has(c.id),
          subscribed: entitled.has(c.id),
          fromPaise: from.get(c.id) ?? null,
          isMe: c.userId === userId,
        },
      ]),
    );
  }

  async reels(videos: (Video & { asset: VideoAsset | null })[], userId: string | null): Promise<Reel[]> {
    if (!videos.length) return [];
    const ids = videos.map((v) => v.id);
    const { db, storage } = this.core;
    const [creators, likes, saves] = await Promise.all([
      this.creators(
        videos.map((v) => v.creatorId),
        userId,
      ),
      userId ? db.like.findMany({ where: { userId, videoId: { in: ids } }, select: { videoId: true } }) : [],
      userId ? db.save.findMany({ where: { userId, videoId: { in: ids } }, select: { videoId: true } }) : [],
    ]);
    const liked = new Set(likes.map((l) => l.videoId));
    const saved = new Set(saves.map((s) => s.videoId));
    return videos.map((v) => {
      const creator = creators.get(v.creatorId)!;
      const locked = v.visibility === 'PREMIUM' && !creator.subscribed && !creator.isMe;
      return {
        id: v.id,
        caption: v.caption,
        // Locked viewers only ever learn the address of the blurred picture.
        posterUrl: v.asset ? storage.publicUrl(locked ? v.asset.lockedPosterKey : v.asset.posterKey) : null,
        durationSec: Math.round((v.durationMs ?? 0) / 1000),
        premium: v.visibility === 'PREMIUM',
        locked,
        likes: v.likeCount,
        comments: v.commentCount,
        liked: liked.has(v.id),
        saved: saved.has(v.id),
        publishedAt: (v.publishedAt ?? v.createdAt).toISOString(),
        creator,
      };
    });
  }
}
