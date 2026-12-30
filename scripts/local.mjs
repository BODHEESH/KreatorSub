// Runs the whole platform on one machine with no Docker: a private PostgreSQL, API, worker and web app.
//   pnpm app          production build, then run
//   pnpm dev          same, with the web app in hot-reload mode
//   pnpm db:local     database only
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const root = join(import.meta.dirname, '..');
const args = new Set(process.argv.slice(2));
const dataDir = join(root, '.data');
const envFile = join(root, '.env');
mkdirSync(dataDir, { recursive: true });

if (!existsSync(envFile)) {
  const text = readFileSync(join(root, '.env.example'), 'utf8').replace(
    /^(SESSION_SECRET|DATA_ENCRYPTION_KEY|MEDIA_SIGNING_KEY|MOCK_WEBHOOK_SECRET)=$/gm,
    (_, key) => `${key}=${randomBytes(32).toString('hex')}`,
  );
  // Local demo only: lets the seeded staff accounts open the admin console without an authenticator.
  writeFileSync(envFile, text.replace('ADMIN_MFA_REQUIRED=true', 'ADMIN_MFA_REQUIRED=false'));
  console.log('Created .env with fresh local secrets.');
}
process.loadEnvFile(envFile);
const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: '1',
  NODE_ENV: args.has('--dev') ? 'development' : 'production',
};

const children = [];
let stopping = false;
let pg;

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  await pg?.stop().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

const portOpen = (port) =>
  new Promise((done) => {
    const s = connect({ port, host: '127.0.0.1' }, () => (s.destroy(), done(true)));
    s.on('error', () => done(false));
  });

function run(cmd, argv, extra = {}) {
  return new Promise((done, fail) => {
    const p = spawn(process.execPath, [cmd, ...argv], { cwd: root, stdio: 'inherit', env, ...extra });
    p.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${cmd} exited with ${code}`))));
  });
}

function service(name, argv, cwd) {
  const p = spawn(process.execPath, argv, { cwd: join(root, cwd), env, stdio: ['ignore', 'pipe', 'pipe'] });
  const print = (chunk) =>
    String(chunk)
      .split('\n')
      .filter(Boolean)
      .forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout.on('data', print);
  p.stderr.on('data', print);
  p.on('exit', (code) => {
    if (!stopping) {
      console.error(`${name} stopped unexpectedly (${code}). Shutting down.`);
      void stop(1);
    }
  });
  children.push(p);
}

try {
  const url = new URL(process.env.DATABASE_URL);
  const port = Number(url.port);
  if (await portOpen(port)) {
    console.log(`Using the PostgreSQL already running on port ${port}.`);
  } else {
    const databaseDir = join(dataDir, 'postgres');
    pg = new EmbeddedPostgres({
      databaseDir,
      port,
      user: url.username,
      password: url.password,
      persistent: true,
      initdbFlags: ['--encoding=UTF8', '--locale=C'],
      onLog: () => {},
      onError: () => {},
    });
    if (!existsSync(join(databaseDir, 'PG_VERSION'))) await pg.initialise();
    await pg.start();
    const client = pg.getPgClient();
    await client.connect();
    const name = url.pathname.slice(1);
    const found = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    await client.end();
    if (!found.rowCount) await pg.createDatabase(name);
    console.log(`PostgreSQL is running on port ${port}.`);
  }

  if (args.has('--db-only')) {
    console.log('Press Ctrl+C to stop.');
    setInterval(() => {}, 60_000);
  } else {
    if (!args.has('--no-build')) {
      const filter = args.has('--dev') ? ['--filter=!@kreator/web'] : [];
      await run(join(root, 'node_modules/turbo/bin/turbo'), ['run', 'build', ...filter]);
    }
    await run(join(root, 'packages/database/node_modules/prisma/build/index.js'), ['migrate', 'deploy'], {
      cwd: join(root, 'packages/database'),
    });
    await run(join(root, 'apps/workers/dist/seed.js'), []);
    service('api', ['dist/main.js'], 'apps/api');
    service('worker', ['dist/main.js'], 'apps/workers');
    service(
      'web',
      [
        'node_modules/next/dist/bin/next',
        args.has('--dev') ? 'dev' : 'start',
        '-p',
        '3000',
        '-H',
        '127.0.0.1',
      ],
      'apps/web',
    );
    for (
      let i = 0;
      i < 120 && !((await portOpen(3000)) && (await portOpen(Number(process.env.API_PORT ?? 4000))));
      i++
    ) {
      await new Promise((r) => setTimeout(r, 500));
    }
    console.log('\nReady: open http://localhost:3000   (Ctrl+C stops everything)\n');
    if (args.has('--open') && process.platform === 'win32')
      spawn('cmd', ['/c', 'start', 'http://localhost:3000']);
  }
} catch (e) {
  console.error(e);
  await stop(1);
}
