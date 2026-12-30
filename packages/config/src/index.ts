import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const optional = z
  .string()
  .optional()
  .transform((v) => v || undefined);
const secret = z.string().min(32, 'must be at least 32 characters');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    /** "local" is a production build running on a developer machine. */
    APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
    APP_NAME: z.string().default('KreatorSub'),
    WEB_ORIGIN: z.url().default('http://localhost:3000'),
    API_PORT: z.coerce.number().int().default(4000),
    API_HOST: z.string().default('127.0.0.1'),
    DATABASE_URL: z.string().startsWith('postgres'),
    SESSION_SECRET: secret,
    DATA_ENCRYPTION_KEY: secret,
    MEDIA_SIGNING_KEY: secret,
    QUEUE_DRIVER: z.enum(['postgres', 'bullmq']).default('postgres'),
    REDIS_URL: optional,
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_DIR: z.string().default('.data/storage'),
    AWS_REGION: z.string().default('ap-south-1'),
    S3_UPLOAD_BUCKET: optional,
    S3_MEDIA_BUCKET: optional,
    S3_ENDPOINT: optional,
    CLOUDFRONT_DOMAIN: optional,
    CLOUDFRONT_KEY_PAIR_ID: optional,
    CLOUDFRONT_PRIVATE_KEY: optional,
    MAX_UPLOAD_MB: z.coerce.number().int().positive().default(250),
    SOURCE_RETENTION_DAYS: z.coerce.number().int().nonnegative().default(7),
    PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
    MOCK_WEBHOOK_SECRET: optional,
    RAZORPAY_KEY_ID: optional,
    RAZORPAY_KEY_SECRET: optional,
    RAZORPAY_WEBHOOK_SECRET: optional,
    LIVE_PAYMENTS_APPROVED: flag.default(false),
    MAIL_DRIVER: z.enum(['mailbox']).default('mailbox'),
    ADMIN_MFA_REQUIRED: flag.default(true),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
    RATE_LIMIT_MULTIPLIER: z.coerce.number().positive().default(1),
  })
  .superRefine((c, ctx) => {
    const need = (key: keyof typeof c, when: string) => {
      if (!c[key]) ctx.addIssue({ code: 'custom', path: [key], message: `is required when ${when}` });
    };
    const refuse = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (c.QUEUE_DRIVER === 'bullmq') need('REDIS_URL', 'QUEUE_DRIVER=bullmq');
    if (c.STORAGE_DRIVER === 's3') {
      need('S3_UPLOAD_BUCKET', 'STORAGE_DRIVER=s3');
      need('S3_MEDIA_BUCKET', 'STORAGE_DRIVER=s3');
      if (!c.S3_ENDPOINT) {
        need('CLOUDFRONT_DOMAIN', 'STORAGE_DRIVER=s3');
        need('CLOUDFRONT_KEY_PAIR_ID', 'STORAGE_DRIVER=s3');
        need('CLOUDFRONT_PRIVATE_KEY', 'STORAGE_DRIVER=s3');
      }
    }
    if (c.PAYMENT_PROVIDER === 'mock') need('MOCK_WEBHOOK_SECRET', 'PAYMENT_PROVIDER=mock');
    if (c.PAYMENT_PROVIDER === 'razorpay') {
      need('RAZORPAY_KEY_ID', 'PAYMENT_PROVIDER=razorpay');
      need('RAZORPAY_KEY_SECRET', 'PAYMENT_PROVIDER=razorpay');
      need('RAZORPAY_WEBHOOK_SECRET', 'PAYMENT_PROVIDER=razorpay');
      if (!c.RAZORPAY_KEY_ID?.startsWith('rzp_test_') && !c.LIVE_PAYMENTS_APPROVED) {
        refuse('RAZORPAY_KEY_ID', 'is a live key, but LIVE_PAYMENTS_APPROVED is not true');
      }
    }
    if (c.APP_ENV === 'production') {
      if (c.PAYMENT_PROVIDER === 'mock') refuse('PAYMENT_PROVIDER', 'cannot be mock in production');
      if (c.STORAGE_DRIVER === 'local') refuse('STORAGE_DRIVER', 'cannot be local in production');
      if (c.MAIL_DRIVER === 'mailbox')
        refuse('MAIL_DRIVER', 'needs a real provider in production (not implemented yet)');
      if (!c.ADMIN_MFA_REQUIRED) refuse('ADMIN_MFA_REQUIRED', 'cannot be false in production');
      if (!c.WEB_ORIGIN.startsWith('https://')) refuse('WEB_ORIGIN', 'must use https in production');
    }
  });

export type AppConfig = z.infer<typeof schema> & { isLocal: boolean; rootDir: string };

/** Walk up to the workspace root so every app finds the same .env and storage folder. */
export function findRoot(from = process.cwd()): string {
  let dir = resolve(from);
  while (!existsSync(join(dir, 'pnpm-workspace.yaml'))) {
    const parent = dirname(dir);
    if (parent === dir) return resolve(from);
    dir = parent;
  }
  return dir;
}

export function parseConfig(env: Record<string, string | undefined>, rootDir = findRoot()): AppConfig {
  const result = schema.safeParse(env);
  if (!result.success) {
    // Names and reasons only: never echo the values.
    const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
  }
  const c = result.data;
  return {
    ...c,
    STORAGE_DIR: isAbsolute(c.STORAGE_DIR) ? c.STORAGE_DIR : join(rootDir, c.STORAGE_DIR),
    isLocal: c.APP_ENV === 'local',
    rootDir,
  };
}

export function loadConfig(): AppConfig {
  const rootDir = findRoot();
  const file = join(rootDir, '.env');
  if (existsSync(file)) process.loadEnvFile(file); // real environment variables win
  return parseConfig(process.env, rootDir);
}
