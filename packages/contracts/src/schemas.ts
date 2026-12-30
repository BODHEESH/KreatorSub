import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);
export const handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9._]{1,28})[a-z0-9]$/, 'Use 3 to 30 letters, numbers, dots or underscores');
const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));
const password = z.string().min(10, 'Use at least 10 characters').max(128);
const code = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6 digit code');
const uuid = z.uuid();
const paise = z.number().int().positive();

export const CATEGORIES = [
  'Art',
  'Comedy',
  'Cooking',
  'Dance',
  'Education',
  'Fitness',
  'Lifestyle',
  'Music',
  'Tech',
  'Travel',
] as const;
export const REPORT_REASONS = [
  'Spam or scam',
  'Harassment',
  'Nudity or sexual content',
  'Violence',
  'Copyright',
  'Child safety',
  'Something else',
] as const;

export const RegisterBody = z.object({
  email,
  password,
  displayName: text(60).min(1, 'Enter your name'),
  handle,
  isAdult: z.literal(true, 'You must be 18 or older'),
  acceptTerms: z.literal(true, 'Accept the terms and privacy notice to continue'),
});
export const LoginBody = z.object({ email, password: z.string().min(1).max(128) });
export const SendOtpBody = z.object({ email, purpose: z.enum(['VERIFY_EMAIL', 'RESET_PASSWORD']) });
export const VerifyOtpBody = z.object({ email, code });
export const ResetPasswordBody = z.object({ email, code, password });
export const MfaCodeBody = z.object({ code });
export const UpdateMeBody = z.object({ displayName: text(60).min(1), bio: text(300) }).partial();
export const AvatarInitiateBody = z.object({ sizeBytes: z.number().int().positive().max(1_000_000) });
export const AvatarCompleteBody = z.object({ key: z.string().max(200) });
export const DeletionBody = z.object({ password: z.string().min(1).max(128) });

export const CreatorApplyBody = z.object({
  slug: handle,
  displayName: text(60).min(1),
  bio: text(500).default(''),
  category: z.enum(CATEGORIES),
  acceptCreatorTerms: z.literal(true, 'Accept the creator agreement to continue'),
});
export const UpdateCreatorBody = z
  .object({ displayName: text(60).min(1), bio: text(500), category: z.enum(CATEGORIES) })
  .partial();
export const VerifyCreatorBody = z.object({
  legalName: text(120).min(2),
  documentType: z.enum(['PAN', 'PASSPORT', 'DRIVING_LICENCE']),
  documentLast4: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{4}$/, 'Enter the last 4 characters'),
});
export const PlanBody = z.object({
  name: text(40).min(1),
  description: text(300).default(''),
  pricePaise: paise.min(2_900, 'The lowest price is ₹29').max(1_000_000, 'The highest price is ₹10,000'),
});
export const UpdatePlanBody = z
  .object({ name: text(40).min(1), description: text(300), active: z.boolean() })
  .partial();
export const PayoutAccountBody = z.object({
  holderName: text(120).min(2),
  upiId: z
    .string()
    .trim()
    .regex(/^[\w.-]{2,64}@[A-Za-z]{2,32}$/, 'Enter a UPI ID such as name@bank'),
});
export const PayoutBody = z.object({ amountPaise: paise.min(10_000, 'The lowest payout is ₹100') });

export const InitiateUploadBody = z.object({
  fileName: text(200).min(1),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  caption: text(2200).default(''),
  visibility: z.enum(['PUBLIC', 'PREMIUM']).default('PUBLIC'),
  publishWhenReady: z.boolean().default(true),
});
export const CompleteUploadBody = z.object({ uploadId: uuid });
export const UpdateVideoBody = z
  .object({ caption: text(2200), visibility: z.enum(['PUBLIC', 'PREMIUM']) })
  .partial();
export const CommentBody = z.object({ body: text(500).min(1, 'Write a comment first') });
export const ReportBody = z.object({
  targetType: z.enum(['VIDEO', 'COMMENT', 'CREATOR']),
  targetId: uuid,
  reason: z.enum(REPORT_REASONS),
  detail: text(1000).default(''),
});
export const AppealBody = z.object({ message: text(1000).min(10, 'Tell us why in at least 10 characters') });
export const PlaybackEventBody = z.object({
  kind: z.enum(['START', 'COMPLETE', 'REBUFFER', 'ERROR']),
  valueMs: z.number().int().min(0).max(600_000).optional(),
});
export const SupportBody = z.object({ subject: text(120).min(3), message: text(2000).min(10) });

export const CheckoutBody = z.object({ planId: uuid, idempotencyKey: z.string().min(8).max(100) });
export const MockPayBody = z.object({ outcome: z.enum(['success', 'failure']) });

export const PageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const FeedQuery = PageQuery.extend({
  scope: z.enum(['foryou', 'following']).default('foryou'),
  creator: handle.optional(),
  start: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(6),
});
export const ExploreQuery = PageQuery.extend({ category: z.enum(CATEGORIES).optional() });
export const SearchQuery = z.object({ q: text(80).min(1) });

const reason = text(500).min(3, 'Give a short reason');
export const ReviewVideoBody = z.object({ decision: z.enum(['APPROVE', 'REJECT', 'REMOVE']), reason });
export const ReviewReportBody = z.object({ decision: z.enum(['DISMISS', 'REMOVE_CONTENT']), reason });
export const ReviewAppealBody = z.object({ decision: z.enum(['UPHOLD', 'REINSTATE']), reason });
export const ReviewCreatorBody = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'SUSPEND', 'VERIFY', 'REJECT_VERIFICATION']),
  reason,
});
export const UserStatusBody = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']), reason });
export const UserRolesBody = z.object({
  roles: z.array(z.enum(['MODERATOR', 'FINANCE', 'ADMIN'])).max(3),
  reason,
});
export const RefundBody = z.object({
  amountPaise: paise,
  reason,
  idempotencyKey: z.string().min(8).max(100),
});
export const PayoutDecisionBody = z.object({
  decision: z.enum(['APPROVE', 'REJECT', 'MARK_PAID']),
  reference: text(120).optional(),
  reason,
});
export const SimulateBody = z.object({
  event: z.enum([
    'renewal',
    'renewal_failed',
    'mandate_revoked',
    'dispute_opened',
    'dispute_won',
    'dispute_lost',
  ]),
});
export const ReconcileBody = z.object({ csv: z.string().max(500_000) });
export const PartnershipBody = z.object({
  creatorId: uuid,
  status: z.enum(['PROSPECT', 'ONBOARDING', 'ACTIVE', 'ENDED']),
  notes: text(2000).default(''),
  checklist: z.array(z.object({ label: text(120).min(1), done: z.boolean() })).max(30),
});
export const SettingsBody = z
  .object({ commissionBps: z.number().int().min(0).max(5000), graceDays: z.number().int().min(0).max(30) })
  .partial();
export const SupportReplyBody = z.object({ reply: text(2000).min(1) });

/* ---- responses shared with the web app ---- */
export type Role = 'CREATOR' | 'MODERATOR' | 'FINANCE' | 'ADMIN';
export interface Me {
  id: string;
  email: string;
  emailVerified: boolean;
  handle: string;
  displayName: string;
  bio: string;
  avatarUrl: string | null;
  roles: Role[];
  creatorSlug: string | null;
  mfaEnabled: boolean;
  mfaPassed: boolean;
  mfaRequired: boolean;
  unread: number;
}
export interface CreatorCard {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  verified: boolean;
  following: boolean;
  subscribed: boolean;
  fromPaise: number | null;
  isMe: boolean;
}
export interface Reel {
  id: string;
  caption: string;
  posterUrl: string | null;
  durationSec: number;
  premium: boolean;
  /** True when this viewer has to subscribe before it plays. */
  locked: boolean;
  likes: number;
  comments: number;
  liked: boolean;
  saved: boolean;
  publishedAt: string;
  creator: CreatorCard;
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface PlanView {
  id: string;
  name: string;
  description: string;
  pricePaise: number;
  active: boolean;
}
export interface CommentView {
  id: string;
  body: string;
  createdAt: string;
  mine: boolean;
  author: { handle: string; displayName: string; avatarUrl: string | null };
}
