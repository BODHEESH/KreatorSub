import { randomBytes, randomInt } from 'node:crypto';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Injectable,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  DAY_MS,
  LoginBody,
  MfaCodeBody,
  RegisterBody,
  ResetPasswordBody,
  SendOtpBody,
  VerifyOtpBody,
  type Me,
  type Role,
} from '@kreator/contracts';
import { audit, isUniqueViolation, type OtpPurpose, type User } from '@kreator/database';
import type { Response } from 'express';
import type { z } from 'zod';
import { CurrentUser, Limit, Public, Req, type AppRequest } from '../common/context.js';
import { Core, RateLimiter, SESSION_COOKIE } from '../common/core.js';
import {
  checkPassword,
  decrypt,
  encrypt,
  hashPassword,
  hmac,
  newTotpSecret,
  safeEqual,
  verifyTotp,
} from '../common/crypto.js';
import { AppError } from '../common/errors.js';
import { ZBody } from '../common/zod.js';

const SESSION_DAYS = 30;
const POLICY_VERSION = '2026-12-draft';
const STAFF: Role[] = ['MODERATOR', 'FINANCE', 'ADMIN'];
const badCode = () => new AppError(400, 'BAD_CODE', 'That code is wrong or has expired. Request a new one.');

@Injectable()
export class AuthService {
  constructor(
    private readonly core: Core,
    private readonly limiter: RateLimiter,
  ) {}

  async register(body: z.infer<typeof RegisterBody>, req: AppRequest, res: Response) {
    const { db } = this.core;
    let user: User;
    try {
      user = await db.user.create({
        data: {
          email: body.email,
          passwordHash: await hashPassword(body.password),
          displayName: body.displayName,
          handle: body.handle,
          consents: {
            create: ['terms', 'privacy', 'age-18'].map((kind) => ({ kind, version: POLICY_VERSION })),
          },
        },
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      const taken = await db.user.findUnique({ where: { handle: body.handle }, select: { id: true } });
      throw taken
        ? new AppError(409, 'HANDLE_TAKEN', 'That username is taken', { handle: 'That username is taken' })
        : new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists. Log in instead.', {
            email: 'Already registered',
          });
    }
    await this.sendOtp(user.email, 'VERIFY_EMAIL');
    await this.startSession(user.id, req, res);
    return this.me(user, null);
  }

  async login(body: z.infer<typeof LoginBody>, req: AppRequest, res: Response) {
    await this.limiter.hit(`login:${body.email}`, 10, 900);
    const user = await this.core.db.user.findUnique({ where: { email: body.email } });
    if (!(await checkPassword(body.password, user?.passwordHash))) {
      throw new AppError(401, 'BAD_LOGIN', 'The email or password is wrong');
    }
    if (user!.status !== 'ACTIVE')
      throw new AppError(403, 'SUSPENDED', 'This account is suspended. Contact support.');
    const session = await this.startSession(user!.id, req, res);
    return this.me(user!, session);
  }

  private async startSession(userId: string, req: AppRequest, res: Response) {
    if (req.session) await this.core.db.session.deleteMany({ where: { id: req.session.id } }); // no session fixation
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_DAYS * DAY_MS);
    const session = await this.core.db.session.create({
      data: {
        userId,
        tokenHash: hmac(this.core.config.SESSION_SECRET, token),
        expiresAt,
        userAgent: (req.get('user-agent') ?? '').slice(0, 200),
      },
    });
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.core.config.WEB_ORIGIN.startsWith('https://'),
      path: '/',
      expires: expiresAt,
    });
    return session;
  }

  async logout(req: AppRequest, res: Response) {
    if (req.session) await this.core.db.session.deleteMany({ where: { id: req.session.id } });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  async me(user: User, session: { mfaPassedAt: Date | null } | null): Promise<Me> {
    const [creator, unread] = await Promise.all([
      this.core.db.creator.findUnique({ where: { userId: user.id }, select: { slug: true } }),
      this.core.db.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);
    return {
      id: user.id,
      email: user.email,
      emailVerified: Boolean(user.emailVerifiedAt),
      handle: user.handle,
      displayName: user.displayName,
      bio: user.bio,
      avatarUrl: this.core.avatarUrl(user.avatarKey),
      roles: user.roles,
      creatorSlug: creator?.slug ?? null,
      mfaEnabled: Boolean(user.totpEnabledAt),
      mfaPassed: Boolean(session?.mfaPassedAt),
      mfaRequired:
        user.roles.some((r) => STAFF.includes(r)) &&
        (this.core.config.ADMIN_MFA_REQUIRED || Boolean(user.totpEnabledAt)),
      unread,
    };
  }

  /** Says nothing about whether the account exists. */
  async sendOtp(email: string, purpose: OtpPurpose) {
    const { db, config } = this.core;
    await this.limiter.hit(`otp:${email}`, 5, 3600);
    const user = await db.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE' || (purpose === 'VERIFY_EMAIL' && user.emailVerifiedAt)) return;
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await db.otpCode.create({
      data: {
        userId: user.id,
        purpose,
        codeHash: hmac(config.SESSION_SECRET, `${user.id}:${purpose}:${code}`),
        expiresAt: new Date(Date.now() + 10 * 60_000),
      },
    });
    const subject = purpose === 'VERIFY_EMAIL' ? 'Confirm your email' : 'Reset your password';
    await db.mailboxMessage.create({
      data: { to: email, subject, body: `Your ${config.APP_NAME} code is ${code}. It works for 10 minutes.` },
    });
  }

  private async useOtp(email: string, purpose: OtpPurpose, code: string) {
    const { db, config } = this.core;
    const user = await db.user.findUnique({ where: { email } });
    if (!user) throw badCode();
    const otp = await db.otpCode.findFirst({
      where: { userId: user.id, purpose, usedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp) throw badCode();
    // Count the attempt first, atomically, so parallel guesses cannot get around the limit.
    const counted = await db.otpCode.updateMany({
      where: { id: otp.id, attempts: { lt: 5 }, usedAt: null },
      data: { attempts: { increment: 1 } },
    });
    if (
      !counted.count ||
      !safeEqual(otp.codeHash, hmac(config.SESSION_SECRET, `${user.id}:${purpose}:${code}`))
    )
      throw badCode();
    const used = await db.otpCode.updateMany({
      where: { id: otp.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (!used.count) throw badCode();
    return user;
  }
  async verifyEmail(email: string, code: string) {
    const user = await this.useOtp(email, 'VERIFY_EMAIL', code);
    await this.core.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  }
  async resetPassword(body: z.infer<typeof ResetPasswordBody>) {
    const user = await this.useOtp(body.email, 'RESET_PASSWORD', body.code);
    const passwordHash = await hashPassword(body.password);
    await this.core.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await audit(tx, { actorId: user.id, action: 'password.reset', resource: `user:${user.id}` });
    });
  }

  async mfaSetup(user: User) {
    if (user.totpEnabledAt) throw new AppError(409, 'MFA_ON', 'An authenticator is already set up');
    const secret = newTotpSecret();
    await this.core.db.user.update({
      where: { id: user.id },
      data: { totpSecretEnc: encrypt(this.core.config.DATA_ENCRYPTION_KEY, secret) },
    });
    const label = encodeURIComponent(`${this.core.config.APP_NAME}:${user.email}`);
    return {
      secret,
      uri: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(this.core.config.APP_NAME)}`,
    };
  }
  async mfaVerify(user: User, sessionId: string, code: string) {
    const { db, config } = this.core;
    await this.limiter.hit(`mfa:${user.id}`, 8, 300);
    const step = user.totpSecretEnc
      ? verifyTotp(decrypt(config.DATA_ENCRYPTION_KEY, user.totpSecretEnc), code)
      : null;
    if (step === null)
      throw new AppError(400, 'BAD_CODE', 'That code is wrong. Enter the current code from your app.');
    const fresh = await db.user.updateMany({
      where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step, totpEnabledAt: user.totpEnabledAt ?? new Date() },
    });
    if (!fresh.count)
      throw new AppError(400, 'BAD_CODE', 'That code was already used. Wait for the next one.');
    await db.session.update({ where: { id: sessionId }, data: { mfaPassedAt: new Date() } });
    await audit(db, { actorId: user.id, action: 'mfa.passed', resource: `user:${user.id}` });
  }
}

@ApiTags('Auth')
@Controller('auth')
class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly core: Core,
  ) {}

  @Public()
  @Limit(10, 3600)
  @Post('register')
  register(
    @ZBody(RegisterBody) body: z.infer<typeof RegisterBody>,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.register(body, req, res);
  }
  @Public()
  @Limit(30, 900)
  @HttpCode(200)
  @Post('login')
  login(
    @ZBody(LoginBody) body: z.infer<typeof LoginBody>,
    @Req() req: AppRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.login(body, req, res);
  }
  @Public()
  @HttpCode(204)
  @Post('logout')
  logout(@Req() req: AppRequest, @Res({ passthrough: true }) res: Response) {
    return this.auth.logout(req, res);
  }
  @Public()
  @Get('me')
  async me(@Req() req: AppRequest) {
    return { user: req.user ? await this.auth.me(req.user, req.session) : null };
  }
  @Public()
  @Limit(10, 3600)
  @HttpCode(204)
  @Post('send-otp')
  sendOtp(@ZBody(SendOtpBody) body: z.infer<typeof SendOtpBody>) {
    return this.auth.sendOtp(body.email, body.purpose);
  }
  @Public()
  @Limit(20, 900)
  @HttpCode(204)
  @Post('verify-otp')
  verifyOtp(@ZBody(VerifyOtpBody) body: z.infer<typeof VerifyOtpBody>) {
    return this.auth.verifyEmail(body.email, body.code);
  }
  @Public()
  @Limit(20, 900)
  @HttpCode(204)
  @Post('reset-password')
  reset(@ZBody(ResetPasswordBody) body: z.infer<typeof ResetPasswordBody>) {
    return this.auth.resetPassword(body);
  }
  @Post('mfa/setup')
  mfaSetup(@CurrentUser() user: User) {
    return this.auth.mfaSetup(user);
  }
  @HttpCode(204)
  @Post('mfa/verify')
  mfaVerify(@Req() req: AppRequest, @ZBody(MfaCodeBody) body: z.infer<typeof MfaCodeBody>) {
    return this.auth.mfaVerify(req.user!, req.session!.id, body.code);
  }
  @Get('sessions')
  async sessions(@Req() req: AppRequest) {
    const rows = await this.core.db.session.findMany({
      where: { userId: req.user!.id, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
    });
    return rows.map((s) => ({
      id: s.id,
      userAgent: s.userAgent,
      lastSeenAt: s.lastSeenAt,
      current: s.id === req.session!.id,
    }));
  }
  @HttpCode(204)
  @Delete('sessions/:id')
  async revoke(@CurrentUser() user: User, @Param('id', ParseUUIDPipe) id: string) {
    await this.core.db.session.deleteMany({ where: { id, userId: user.id } });
  }
}

@Module({ controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
