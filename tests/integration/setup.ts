import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = join(import.meta.dirname, '../..');

/** A fresh database every run, beside the development one and never touching it. */
export default async function setup() {
  if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
  const url = new URL(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL!);
  const { Client } = createRequire(join(root, 'packages/database/package.json'))('pg') as {
    Client: new (o: object) => {
      connect(): Promise<void>;
      query(q: string): Promise<unknown>;
      end(): Promise<void>;
    };
  };
  const admin = new Client({
    connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).toString(),
  });
  await admin.connect().catch(() => {
    throw new Error('PostgreSQL is not running. Start it with: pnpm db:local');
  });
  await admin.query('DROP DATABASE IF EXISTS kreatorsub_test WITH (FORCE)');
  await admin.query('CREATE DATABASE kreatorsub_test');
  // A server that is not on UTC, like a computer in India, must behave the same.
  await admin.query("ALTER DATABASE kreatorsub_test SET timezone TO 'Asia/Kolkata'");
  await admin.end();
  url.pathname = '/kreatorsub_test';
  const storage = join(root, '.data/test-storage');
  rmSync(storage, { recursive: true, force: true });
  Object.assign(process.env, {
    DATABASE_URL: url.toString(),
    NODE_ENV: 'test',
    APP_ENV: 'local',
    STORAGE_DRIVER: 'local',
    STORAGE_DIR: storage,
    PAYMENT_PROVIDER: 'mock',
    QUEUE_DRIVER: 'postgres',
    ADMIN_MFA_REQUIRED: 'true',
    RATE_LIMIT_MULTIPLIER: '1000',
    SESSION_SECRET: 'test-session-secret-0123456789abcdef',
    DATA_ENCRYPTION_KEY: 'test-encryption-key-0123456789abcdef',
    MEDIA_SIGNING_KEY: 'test-signing-key-0123456789abcdefgh',
    MOCK_WEBHOOK_SECRET: 'test-webhook-secret-0123456789abcd',
  });
  execFileSync(
    process.execPath,
    [join(root, 'packages/database/node_modules/prisma/build/index.js'), 'migrate', 'deploy'],
    { cwd: join(root, 'packages/database'), env: process.env, stdio: 'pipe' },
  );
}
