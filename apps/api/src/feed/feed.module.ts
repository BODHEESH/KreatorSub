import { Controller, Get, Module } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ExploreQuery, FeedQuery, PageQuery, SearchQuery, type Page, type Reel } from '@kreator/contracts';
import type { Prisma, User } from '@kreator/database';
import type { z } from 'zod';
import { CurrentUser, Limit, Public, viewerId } from '../common/context.js';
import { Core } from '../common/core.js';
import { byNewest, cursorWhere, toPage } from '../common/page.js';
import { ZQuery } from '../common/zod.js';
import { CreatorsModule } from '../creators/creators.module.js';
import { CardService, VISIBLE } from './cards.js';

@ApiTags('Feed')
@Controller()
class FeedController {
  constructor(
    private readonly core: Core,
    private readonly cards: CardService,
  ) {}

  private async page(
    where: Prisma.VideoWhereInput,
    q: { cursor?: string; limit: number },
    user: User | null,
  ): Promise<Page<Reel>> {
    const rows = await this.core.db.video.findMany({
      where: { AND: [VISIBLE, where, cursorWhere(q.cursor, 'publishedAt')] },
      include: { asset: true },
      orderBy: byNewest('publishedAt'),
      take: q.limit + 1,
    });
    const page = toPage(
      rows,
      q.limit,
      (r) => r.publishedAt!,
      (r) => r,
    );
    return { ...page, items: await this.cards.reels(page.items, viewerId(user)) };
  }

  @Public()
  @Get('feed/reels')
  async reels(@CurrentUser() user: User | null, @ZQuery(FeedQuery) q: z.infer<typeof FeedQuery>) {
    const where: Prisma.VideoWhereInput = {};
    if (q.creator) where.creator = { slug: q.creator };
    if (q.scope === 'following')
      where.creator = {
        ...(where.creator as object),
        followers: { some: { userId: user?.id ?? '00000000-0000-0000-0000-000000000000' } },
      };
    const page = await this.page(where, q, user);
    if (!q.start || q.cursor) return page;
    // A shared link opens on its own reel and carries on into the feed.
    const first = await this.core.db.video.findFirst({
      where: { AND: [VISIBLE, { id: q.start }] },
      include: { asset: true },
    });
    if (!first) return page;
    const [reel] = await this.cards.reels([first], viewerId(user));
    return { ...page, items: [reel!, ...page.items.filter((r) => r.id !== q.start)] };
  }

  @Public()
  @Get('feed/explore')
  explore(@CurrentUser() user: User | null, @ZQuery(ExploreQuery) q: z.infer<typeof ExploreQuery>) {
    return this.page(q.category ? { creator: { category: q.category } } : {}, q, user);
  }

  @Get('feed/saved')
  async saved(@CurrentUser() user: User, @ZQuery(PageQuery) q: z.infer<typeof PageQuery>) {
    return this.page({ saves: { some: { userId: user.id } } }, q, user);
  }

  @Public()
  @Limit(120, 60)
  @Get('search')
  async search(@CurrentUser() user: User | null, @ZQuery(SearchQuery) { q }: z.infer<typeof SearchQuery>) {
    const contains = { contains: q.replace(/^@/, ''), mode: 'insensitive' as const };
    const [found, reels] = await Promise.all([
      this.core.db.creator.findMany({
        where: {
          status: 'APPROVED',
          user: { status: 'ACTIVE' },
          OR: [{ slug: contains }, { displayName: contains }, { category: contains }],
        },
        select: { id: true },
        take: 20,
      }),
      this.page({ caption: contains }, { limit: 30 }, user),
    ]);
    const cards = await this.cards.creators(
      found.map((c) => c.id),
      viewerId(user),
    );
    return { creators: found.map((c) => cards.get(c.id)!), reels: reels.items };
  }
}

@Module({ imports: [CreatorsModule], controllers: [FeedController] })
export class FeedModule {}
