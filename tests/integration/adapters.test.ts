import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { startBullConsumer } from '../../apps/workers/dist/queue.js';
import { parseConfig } from '../../packages/config/dist/index.js';
import { createDb } from '../../packages/database/dist/index.js';
import { PART_SIZE, S3Storage } from '../../packages/media/dist/index.js';

// These need real services, which CI starts. Locally they are skipped unless the variables are set.
const { S3_TEST_ENDPOINT, REDIS_TEST_URL } = process.env;

describe.skipIf(!S3_TEST_ENDPOINT)('S3 adapter against an S3-compatible server', () => {
  it('uploads in parts, reads back, and deletes only its own prefix', async () => {
    process.env.AWS_ACCESS_KEY_ID ??= 'test';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'test';
    const s3 = new S3Storage(
      parseConfig({
        ...process.env,
        STORAGE_DRIVER: 's3',
        S3_ENDPOINT: S3_TEST_ENDPOINT,
        S3_UPLOAD_BUCKET: 'uploads',
        S3_MEDIA_BUCKET: 'media',
      }),
    );
    const bytes = Buffer.alloc(PART_SIZE + 1000, 7);
    const id = randomUUID();
    const key = `uploads/${id}/source`;
    const ref = await s3.createUpload(key);
    const parts = await s3.signParts(key, ref, bytes.length);
    expect(parts).toHaveLength(2);
    const send = (n: number) =>
      fetch(parts[n - 1]!.url, {
        method: 'PUT',
        body: new Uint8Array(bytes.subarray((n - 1) * PART_SIZE, n * PART_SIZE)),
      });
    expect((await send(1)).status).toBe(200);
    expect(await s3.listParts(key, ref)).toEqual([1]);
    expect((await send(2)).status).toBe(200);
    expect(await s3.completeUpload(key, ref)).toBe(bytes.length);

    const file = join(await mkdtemp(join(tmpdir(), 'ks-s3-')), 'copy');
    await s3.download('uploads', key, file);
    expect((await readFile(file)).equals(bytes)).toBe(true);

    await writeFile(file, 'segment');
    await s3.putFile('media', `videos/${id}/1/a.ts`, file, 'video/mp2t');
    await s3.putBuffer('media', `videos/${id}x/1/a.ts`, Buffer.from('other'), 'video/mp2t');
    await s3.deletePrefix('media', `videos/${id}/`);
    await expect(s3.readSmall('media', `videos/${id}/1/a.ts`, 100)).rejects.toThrow();
    expect((await s3.readSmall('media', `videos/${id}x/1/a.ts`, 100)).toString()).toBe('other');
  });
});

describe.skipIf(!REDIS_TEST_URL)('BullMQ delivery', () => {
  it('runs each stored job once and retries failures', async () => {
    const db = createDb(process.env.DATABASE_URL!);
    const kind = `bull-${randomUUID()}`;
    const jobs = await Promise.all(
      [0, 1, 2].map((n) => db.job.create({ data: { kind, dedupeKey: `${kind}:${n}`, payload: { n } } })),
    );
    const runs: string[] = [];
    const consumer = startBullConsumer(
      db,
      parseConfig({ ...process.env, QUEUE_DRIVER: 'bullmq', REDIS_URL: REDIS_TEST_URL }),
      async (job) => {
        if (job.kind !== kind) return;
        runs.push(job.id);
        if (job.id === jobs[0]!.id && job.attempts === 1) throw new Error('first try fails');
      },
      async () => {},
    );
    await expect.poll(() => db.job.count({ where: { kind, status: 'DONE' } }), { timeout: 30_000 }).toBe(3);
    await consumer.stop();
    await db.$disconnect();
    expect(runs.toSorted()).toEqual([jobs[0]!.id, ...jobs.map((j) => j.id)].toSorted());
  });
});
