import type { AppConfig } from '@kreator/config';
import type { Db, Job } from '@kreator/database';
import { Queue, Worker } from 'bullmq';

export const LEASE_MS = 20 * 60_000;
export type Handler = (job: Job) => Promise<void>;
export type OnDead = (job: Job, error: string) => Promise<void>;

export const backoffMs = (attempt: number) => Math.min(10 * 60_000, 5_000 * 4 ** (attempt - 1));

/** Take one due job. SKIP LOCKED means two workers never take the same row. */
export async function claim(db: Db, id?: string): Promise<Job | null> {
  const lease = new Date(Date.now() + LEASE_MS);
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "Job" SET status = 'RUNNING', attempts = attempts + 1, "lockedUntil" = ${lease}
    WHERE id = (
      SELECT id FROM "Job"
      WHERE ((status = 'QUEUED' AND "runAt" <= now()) OR (status = 'RUNNING' AND "lockedUntil" < now()))
        AND (${id ?? null}::uuid IS NULL OR id = ${id ?? null}::uuid)
      ORDER BY "runAt" FOR UPDATE SKIP LOCKED LIMIT 1)
    RETURNING id`;
  return rows[0] ? db.job.findUnique({ where: { id: rows[0].id } }) : null;
}

export async function execute(db: Db, job: Job, handler: Handler, onDead: OnDead) {
  try {
    if (job.attempts > job.maxAttempts)
      throw new Error(job.lastError ?? 'worker stopped while running this job');
    await handler(job);
    await db.job.update({
      where: { id: job.id },
      data: { status: 'DONE', finishedAt: new Date(), lockedUntil: null, lastError: null },
    });
  } catch (e) {
    const lastError = String((e as Error)?.message ?? e).slice(0, 1000);
    const dead = job.attempts >= job.maxAttempts;
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'job failed',
        job: job.id,
        kind: job.kind,
        attempt: job.attempts,
        dead,
        error: lastError,
      }),
    );
    await db.job.update({
      where: { id: job.id },
      data: dead
        ? { status: 'DEAD', finishedAt: new Date(), lockedUntil: null, lastError }
        : {
            status: 'QUEUED',
            runAt: new Date(Date.now() + backoffMs(job.attempts)),
            lockedUntil: null,
            dispatchedAt: null,
            lastError,
          },
    });
    if (dead) await onDead(job, lastError);
  }
}

export interface Consumer {
  stop(): Promise<void>;
}

/** Default driver: poll the durable table directly. */
export function startPostgresConsumer(
  db: Db,
  concurrency: number,
  handler: Handler,
  onDead: OnDead,
): Consumer {
  let running = true;
  const loop = async () => {
    while (running) {
      const job = await claim(db).catch(
        (e) => (console.error('could not read the queue:', (e as Error).message), null),
      );
      if (job)
        await execute(db, job, handler, onDead).catch((e) =>
          console.error('could not record the job result:', (e as Error).message),
        );
      else await new Promise((r) => setTimeout(r, 1000));
    }
  };
  const loops = Array.from({ length: concurrency }, loop);
  return { stop: async () => ((running = false), void (await Promise.all(loops))) };
}

/**
 * BullMQ driver. The table stays the source of truth: a relay hands due rows to Redis, and the worker
 * claims the row before running it. If Redis loses data or goes down, rows are dispatched again.
 */
export function startBullConsumer(db: Db, config: AppConfig, handler: Handler, onDead: OnDead): Consumer {
  const connection = { url: config.REDIS_URL!, maxRetriesPerRequest: null };
  const queue = new Queue('kreator-jobs', { connection });
  const worker = new Worker(
    'kreator-jobs',
    async (message) => {
      const job = await claim(db, message.data.id as string);
      if (job) await execute(db, job, handler, onDead);
    },
    { connection, concurrency: config.WORKER_CONCURRENCY, lockDuration: 60_000 },
  );
  queue.on('error', (e) => console.error('redis queue:', e.message));
  worker.on('error', (e) => console.error('redis worker:', e.message));
  let busy = false;
  const relay = async () => {
    if (busy) return;
    busy = true;
    try {
      const stale = new Date(Date.now() - 60_000);
      const due = await db.job.findMany({
        where: {
          OR: [
            {
              status: 'QUEUED',
              runAt: { lte: new Date() },
              OR: [{ dispatchedAt: null }, { dispatchedAt: { lt: stale } }],
            },
            { status: 'RUNNING', lockedUntil: { lt: new Date() } },
          ],
        },
        take: 100,
      });
      for (const j of due) {
        // Mark first. A fast failure clears the mark to ask for a retry, and marking afterwards would undo that.
        await db.job.update({ where: { id: j.id }, data: { dispatchedAt: new Date() } });
        await queue.add(
          j.kind,
          { id: j.id },
          { jobId: `${j.id}-${j.attempts}`, removeOnComplete: true, removeOnFail: true },
        );
      }
    } catch (e) {
      console.error('relay:', (e as Error).message);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(relay, 1000);
  return {
    stop: async () => {
      clearInterval(timer);
      await worker.close();
      await queue.close();
    },
  };
}
