import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { Session, User } from '@kreator/database';
import type { Request } from 'express';

export interface AppRequest extends Request {
  correlationId: string;
  user: User | null;
  session: Session | null;
  rawBody?: Buffer;
}
export type StaffRole = 'MODERATOR' | 'FINANCE' | 'ADMIN';

/** Anyone may call it. The viewer is still filled in when signed in. */
export const Public = () => SetMetadata('public', true);
/** Staff only. ADMIN does not imply FINANCE or MODERATOR: each grant is explicit. */
export const Staff = (...roles: StaffRole[]) => SetMetadata('staff', roles);
/** Signed by other means (webhooks, storage URLs), so the CSRF header does not apply. */
export const NoCsrf = () => SetMetadata('nocsrf', true);
export const Limit = (max: number, windowSec: number) => SetMetadata('limit', { max, windowSec });

const request = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>();
export const Req = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx));
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).user);
export const viewerId = (user: User | null) => user?.id ?? null;
