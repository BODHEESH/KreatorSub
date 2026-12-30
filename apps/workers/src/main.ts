import { availableParallelism } from 'node:os';
import { loadConfig } from '@kreator/config';
import { createDb, type Job } from '@kreator/database';
import { createStorage } from '@kreator/media';
import { expireMemberships, pruneOldRows, purgeSources, runDeletions } from './maintenance.js';
import { failVideo, processVideo } from './process-video.js';
import { startBullConsumer, startPostgresConsumer } from './queue.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL, 5);
const storage = createStorage(config);
const threads = Math.max(1, Math.floor(availableParallelism() / 2 / config.WORKER_CONCURRENCY));

const videoIdOf = (job: Job) => (job.payload as { videoId: string }).videoId;

async function handle(job: Job) {
  if (job.kind !== 'video.process') throw new Error(`unknown job kind ${job.kind}`);
  await processVideo(db, storage, videoIdOf(job), threads);
}
async function onDead(job: Job) {
  if (job.kind === 'video.process')
    await failVideo(db, videoIdOf(job), 'Processing failed several times. Support has been told.');
}

const consumer =
  config.QUEUE_DRIVER === 'bullmq'
    ? startBullConsumer(db, config, handle, onDead)
    : startPostgresConsumer(db, config.WORKER_CONCURRENCY, handle, onDead);

let sweeping = false;
async function sweep() {
  if (sweeping) return;
  sweeping = true;
  const tasks = [
    () => expireMemberships(db),
    () => purgeSources(db, storage, config.SOURCE_RETENTION_DAYS),
    () => runDeletions(db, storage),
    () => pruneOldRows(db),
  ];
  for (const task of tasks) await task().catch((e) => console.error('maintenance:', (e as Error).message));
  sweeping = false;
}
const timer = setInterval(sweep, 60_000);
void sweep();
console.log(`Worker started (queue: ${config.QUEUE_DRIVER}, storage: ${config.STORAGE_DRIVER}).`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    clearInterval(timer);
    await consumer.stop(); // finish the current encode; an interrupted one is retried from its lease
    await db.$disconnect();
    process.exit(0);
  });
}
