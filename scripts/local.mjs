// Runs the whole platform on one machine with no Docker: a private PostgreSQL, API, worker and web app.
//   pnpm app          production build, then run
//   pnpm dev          same, with the web app in hot-reload mode
//   pnpm db:local     database only
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/** True when every migration has been applied. Loading Prisma just to hear that takes a while on a slow disk. */
async function upToDate() {
  if (!pg) return false;
  const client = pg.getPgClient(new URL(process.env.DATABASE_URL).pathname.slice(1));
  try {
    await client.connect();
    const { rows } = await client.query(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    const done = new Set(rows.map((r) => r.migration_name));
    return readdirSync(join(root, 'packages/database/migrations'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .every((d) => done.has(d.name));
  } catch {
    return false; // a new database
  } finally {
    await client.end().catch(() => {});
  }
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
      // Do not make people wait for this computer's disk on every save. A power cut can lose the last second.
      postgresFlags: [
        ...['-c', 'synchronous_commit=off'],
        // Remembers which data was in use and loads it into memory at the next start.
        ...['-c', 'shared_preload_libraries=pg_prewarm', '-c', 'pg_prewarm.autoprewarm_interval=60s'],
      ],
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
    if (!(await upToDate()))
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
    // The web app loads each page's code on its first visit. Make that visit now, not when someone is waiting.
    // Reading the page files once also puts them in memory, which matters when the project is on a slow disk.
    const files = join(root, 'apps/web/.next/static');
    if (existsSync(files))
      for (const f of readdirSync(files, { recursive: true, withFileTypes: true }))
        if (f.isFile()) readFileSync(join(f.parentPath, f.name));
    const pages = [
      '',
      'explore',
      'login',
      'register',
      'create',
      'activity',
      'profile',
      'settings',
      'subscriptions',
    ];
    pages.push('studio', 'studio/upload', 'studio/library', 'admin', 'admin/moderation');
    const reels = await fetch('http://127.0.0.1:3000/api/v1/feed/reels?limit=1')
      .then((r) => r.json())
      .catch(() => null);
    const first = reels?.items?.[0];
    if (first) pages.push(`reels/${first.id}`, `c/${first.creator.slug}`);
    await Promise.all(
      pages.map((p) =>
        fetch(`http://127.0.0.1:3000/${p}`)
          .then((r) => r.text())
          .catch(() => {}),
      ),
    );
    console.log('\nReady: open http://localhost:3000   (Ctrl+C stops everything)\n');
    if (args.has('--open') && process.platform === 'win32')
      spawn('cmd', ['/c', 'start', 'http://localhost:3000']);
  }
} catch (e) {
  console.error(e);
  await stop(1);
}
