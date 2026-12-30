import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { json, type NextFunction, type Response } from 'express';
import { AccountModule } from './account/account.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AuthModule } from './auth/auth.module.js';
import type { AppRequest } from './common/context.js';
import { Core, CoreModule } from './common/core.js';
import { CreatorsModule } from './creators/creators.module.js';
import { FeedModule } from './feed/feed.module.js';
import { ModerationModule } from './moderation/moderation.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { SystemModule } from './system/system.module.js';
import { VideosModule } from './videos/videos.module.js';

@Module({
  imports: [
    CoreModule,
    AuthModule,
    AccountModule,
    CreatorsModule,
    VideosModule,
    FeedModule,
    PaymentsModule,
    ModerationModule,
    AdminModule,
    SystemModule,
  ],
})
class AppModule {}

export async function createApp() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  const { config } = app.get(Core);
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.disable('x-powered-by');
  app.setGlobalPrefix('api/v1');
  app.use((req: AppRequest, res: Response, next: NextFunction) => {
    const given = req.get('x-correlation-id');
    req.correlationId = given && /^[\w-]{8,64}$/.test(given) ? given : randomUUID();
    res.setHeader('X-Correlation-Id', req.correlationId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    if (config.NODE_ENV !== 'test') {
      const started = performance.now();
      // Path only: query strings can hold signatures and search terms.
      res.on('finish', () =>
        console.log(
          JSON.stringify({
            level: 'info',
            correlationId: req.correlationId,
            method: req.method,
            path: req.originalUrl.split('?')[0],
            status: res.statusCode,
            ms: Math.round(performance.now() - started),
          }),
        ),
      );
    }
    next();
  });
  app.use(cookieParser());
  app.use(
    json({ limit: '1mb', verify: (req, _res, buf) => void ((req as AppRequest).rawBody = Buffer.from(buf)) }),
  );
  app.enableShutdownHooks();
  return app;
}

export function openApi(app: NestExpressApplication) {
  const info = new DocumentBuilder()
    .setTitle('KreatorSub API')
    .setVersion('1.0')
    .addCookieAuth('ks_session')
    .build();
  return SwaggerModule.createDocument(app, info);
}
