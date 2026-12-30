import {
  Global,
  Injectable,
  Module,
  type CanActivate,
  type ExecutionContext,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, Reflector } from '@nestjs/core';
import { loadConfig, type AppConfig } from '@kreator/config';
import { createDb, type Db } from '@kreator/database';
import { createStorage, type Storage } from '@kreator/media';
import { Redis } from 'ioredis';
import type { AppRequest, StaffRole } from './context.js';
import { hmac } from './crypto.js';
import { AppError, ErrorFilter, forbidden } from './errors.js';

export const SESSION_COOKIE = 'ks_session';

@Injectable()
export class Core implements OnApplicationShutdown {
  readonly config: AppConfig = loadConfig();
  readonly db: Db = createDb(this.config.DATABASE_URL);
  readonly storage: Storage = createStorage(this.config);
  readonly redis = this.config.REDIS_URL
    ? new Redis(this.config.REDIS_URL, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 2000,
      }).on('error', () => {})
    : null;

  readonly avatarUrl = (key: string | null | undefined) => (key ? this.storage.publicUrl(key) : null);

  async onApplicationShutdown() {
    this.redis?.disconnect();
    await this.db.$disconnect();
  }
}

/** Fixed-window limits. Shared through Redis when there is one, and per process when Redis is down. */
@Injectable()
export class RateLimiter {
  private readonly local = new Map<string, { count: number; resetAt: number }>();
  constructor(private readonly core: Core) {}

  async hit(key: string, max: number, windowSec: number) {
    const count = (await this.redisCount(key, windowSec)) ?? this.localCount(key, windowSec);
    if (count > max * this.core.config.RATE_LIMIT_MULTIPLIER) {
      throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Wait a little and try again.');
    }
  }
  private async redisCount(key: string, windowSec: number) {
    if (this.core.redis?.status !== 'ready') return null;
    try {
      const k = `rl:${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
      const r = await this.core.redis.multi().incr(k).expire(k, windowSec).exec();
      return Number(r?.[0]?.[1]);
    } catch {
      return null;
    }
  }
  private localCount(key: string, windowSec: number) {
    const now = Date.now();
    if (this.local.size > 50_000) for (const [k, v] of this.local) if (v.resetAt < now) this.local.delete(k);
    const cur = this.local.get(key);
    if (!cur || cur.resetAt < now)
      return (this.local.set(key, { count: 1, resetAt: now + windowSec * 1000 }), 1);
    return ++cur.count;
  }
}

/** One gate for every route: session, CSRF, account state, staff role with MFA, and rate limit. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly core: Core,
    private readonly limiter: RateLimiter,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AppRequest>();
    const get = <T>(k: string) =>
      this.reflector.getAllAndOverride<T | undefined>(k, [ctx.getHandler(), ctx.getClass()]);
    await this.loadSession(req);

    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !get('nocsrf')) {
      // Browsers cannot add this header cross-site without a CORS grant, and we never grant one.
      const origin = req.get('origin');
      const wrongOrigin = !this.core.config.isLocal && origin && origin !== this.core.config.WEB_ORIGIN;
      if (req.get('x-kreator-client') !== 'web' || wrongOrigin)
        throw forbidden('This request did not come from the app', 'CSRF');
    }

    const limit = get<{ max: number; windowSec: number }>('limit');
    if (limit) {
      const route = `${ctx.getClass().name}.${ctx.getHandler().name}`;
      await this.limiter.hit(`${route}:${req.user?.id ?? req.ip}`, limit.max, limit.windowSec);
    }

    if (get('public')) return true;
    if (!req.user) throw new AppError(401, 'SIGN_IN_REQUIRED', 'Log in to continue');

    const staff = get<StaffRole[]>('staff');
    if (staff) {
      if (!staff.some((r) => req.user!.roles.includes(r))) throw forbidden();
      const needsMfa = this.core.config.ADMIN_MFA_REQUIRED || req.user.totpEnabledAt;
      if (needsMfa && !req.session?.mfaPassedAt)
        throw forbidden('Enter your authenticator code to continue', 'MFA_REQUIRED');
    }
    return true;
  }

  private async loadSession(req: AppRequest) {
    req.user = null;
    req.session = null;
    const token = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    if (!token) return;
    const found = await this.core.db.session.findUnique({
      where: { tokenHash: hmac(this.core.config.SESSION_SECRET, token) },
      include: { user: true },
    });
    if (!found || found.expiresAt < new Date() || found.user.status !== 'ACTIVE') return;
    const { user, ...session } = found;
    req.user = user;
    req.session = session;
    if (Date.now() - session.lastSeenAt.getTime() > 3_600_000) {
      await this.core.db.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
    }
  }
}

@Global()
@Module({
  providers: [
    Core,
    RateLimiter,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
  exports: [Core, RateLimiter],
})
export class CoreModule {}
