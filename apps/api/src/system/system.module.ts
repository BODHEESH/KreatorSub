import { extname } from 'node:path';
import { Controller, Get, HttpCode, Module, Put, Query, Res } from '@nestjs/common';
import { ApiExcludeController, ApiTags } from '@nestjs/swagger';
import { LOCAL_COOKIE, LocalStorage } from '@kreator/media';
import type { Response } from 'express';
import { NoCsrf, Public, Req, type AppRequest } from '../common/context.js';
import { Core } from '../common/core.js';
import { AppError, forbidden, notFound } from '../common/errors.js';

@ApiTags('Health')
@Public()
@Controller('health')
class HealthController {
  constructor(private readonly core: Core) {}
  /** The process is up. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }
  /** The process can do useful work. Redis is optional, so it is reported but never fails this. */
  @Get('ready')
  async ready() {
    try {
      await this.core.db.$queryRaw`SELECT 1`;
    } catch {
      throw new AppError(503, 'NOT_READY', 'The database is not reachable');
    }
    return { status: 'ok', redis: this.core.redis?.status ?? 'not used' };
  }
}

/** Development stand-ins for S3, CloudFront and an email provider. Absent when real ones are configured. */
@ApiExcludeController()
@Public()
@Controller()
class LocalController {
  constructor(private readonly core: Core) {}
  private get storage() {
    if (!(this.core.storage instanceof LocalStorage)) throw notFound();
    return this.core.storage;
  }

  @NoCsrf()
  @HttpCode(200)
  @Put('local-storage/upload')
  async upload(@Req() req: AppRequest, @Query() q: Record<string, string>) {
    const ok = await this.storage
      .receive({ key: String(q.key), part: Number(q.part), exp: Number(q.exp), sig: String(q.sig) }, req)
      .catch(() => {
        throw new AppError(400, 'UPLOAD_FAILED', 'That part could not be stored');
      });
    if (!ok) throw forbidden('This upload link is not valid any more', 'BAD_UPLOAD_LINK');
    return {};
  }

  /** The web app forwards /media/* here. */
  @Get('local-media/*path')
  async media(@Req() req: AppRequest, @Res() res: Response) {
    const key = decodeURIComponent(req.path.split('/local-media/')[1] ?? '');
    if (!this.storage.mayRead(key, (req.cookies as Record<string, string>)[LOCAL_COOKIE]))
      throw forbidden('Playback access has expired', 'MEDIA_DENIED');
    const types: Record<string, string> = {
      '.m3u8': 'application/vnd.apple.mpegurl',
      '.ts': 'video/mp2t',
      '.webp': 'image/webp',
      '.jpg': 'image/jpeg',
      '.png': 'image/png',
    };
    const type = types[extname(key)];
    if (!type) throw notFound();
    let file: string;
    try {
      file = this.storage.path('media', key);
    } catch {
      throw notFound();
    }
    res.setHeader('Content-Type', type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Cache-Control',
      key.startsWith('videos/') ? 'private, max-age=600' : 'public, max-age=31536000, immutable',
    );
    const body = req.headers.range ? null : await this.storage.readMedia(key);
    if (body) return void res.end(body);
    res.sendFile(file, { dotfiles: 'allow', cacheControl: false }, (e) => {
      if (e && !res.headersSent)
        res.status(404).json({ error: { code: 'NOT_FOUND', message: 'That file was not found' } });
    });
  }

  @Get('dev/mailbox')
  mailbox() {
    if (!this.core.config.isLocal) throw notFound();
    return this.core.db.mailboxMessage.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
  }
}

@Module({ controllers: [HealthController, LocalController] })
export class SystemModule {}
