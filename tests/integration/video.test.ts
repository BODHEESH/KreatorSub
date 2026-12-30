import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claim, execute } from '../../apps/workers/dist/queue.js';
import { startApi, type Api } from './helpers.js';

const dir = mkdtempSync(join(tmpdir(), 'ks-clips-'));
function clip(name: string, size: string, seconds: number, audio = true) {
  const out = join(dir, name);
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${size}:rate=15:duration=${seconds}`,
    ...(audio ? ['-f', 'lavfi', '-i', `sine=duration=${seconds}`, '-c:a', 'aac'] : []),
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-y',
    out,
  ]);
  return readFileSync(out);
}

let api: Api;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.stop());

describe('upload and processing', () => {
  it('turns a phone clip into a reviewed, playable reel', async () => {
    const [creator, mod, fan] = await Promise.all([api.creator(), api.staff('MODERATOR'), api.person()]);
    const { videoId, start } = await api.upload(creator, clip('good.mp4', '540x960', 11));
    expect((await creator.post('/videos/upload/complete', { uploadId: start.body.uploadId })).status).toBe(
      200,
    );
    expect(await api.db.job.count({ where: { dedupeKey: `video.process:${videoId}` } })).toBe(1);
    const v = await api.runJob(videoId);
    expect(v).toMatchObject({ state: 'PUBLISHED', moderation: 'PENDING', width: 540, height: 960 });
    expect((v.asset!.renditions as { name: string }[]).map((r) => r.name)).toEqual(['360p', '540p']);
    expect((await fan.get(`/videos/${videoId}/playback`)).status).toBe(404);
    expect(
      (
        await mod.post(`/admin/moderation/videos/${videoId}`, {
          decision: 'APPROVE',
          reason: 'Looks good to me',
        })
      ).status,
    ).toBe(204);
    const play = await fan.get(`/videos/${videoId}/playback`);
    const cookie = [...fan.cookies].map(([k, val]) => `${k}=${val}`).join('; ');
    const master = await fetch(`${api.origin}/api/v1/local-media/${v.asset!.prefix}/master.m3u8`, {
      headers: { cookie },
    });
    expect(play.body.manifestUrl).toContain('master.m3u8');
    expect((await master.text()).match(/RESOLUTION=/g)).toHaveLength(2);
  });
  it('accepts a silent clip', async () => {
    const creator = await api.creator();
    const { videoId } = await api.upload(creator, clip('silent.mp4', '360x640', 10, false));
    expect((await api.runJob(videoId)).state).toBe('PUBLISHED');
  });
  it.each([
    ['too short', () => clip('short.mp4', '360x640', 4)],
    ['sideways', () => clip('wide.mp4', '640x360', 11)],
    ['not a video', () => Buffer.from('<?php echo "hello"; ?>'.repeat(200))],
    ['cut off', () => clip('cut.mp4', '360x640', 11).subarray(0, 20_000)],
  ])('refuses a file that is %s and explains why', async (_name, make) => {
    const creator = await api.creator();
    const { videoId } = await api.upload(creator, make());
    const v = await api.runJob(videoId);
    expect(v.state).toBe('FAILED');
    expect(v.failureReason!.length).toBeGreaterThan(10);
    expect(v.failureReason).not.toMatch(/ffmpeg|\\|\/tmp/i);
    expect(v.assetId).toBeNull();
  });
  it('notices when the stored file is not the one that was sent', async () => {
    const creator = await api.creator();
    const { videoId } = await api.upload(creator, Buffer.alloc(5000, 1), { sha256: 'a'.repeat(64) });
    expect((await api.runJob(videoId)).failureReason).toMatch(/damaged/);
  });
  it('will not finish an upload with missing parts, or a huge one', async () => {
    const creator = await api.creator();
    const body = { fileName: 'a.mp4', sizeBytes: 1000, sha256: 'a'.repeat(64), caption: '' };
    const s = await creator.post('/videos/upload/initiate', body);
    expect(
      (await creator.post('/videos/upload/complete', { uploadId: s.body.uploadId })).body.error.code,
    ).toBe('UPLOAD_INCOMPLETE');
    expect(
      (await creator.post('/videos/upload/initiate', { ...body, sizeBytes: 900 * 1024 * 1024 })).status,
    ).toBeGreaterThanOrEqual(413);
  });
});

describe('the job queue', () => {
  it('agrees with the database about what time it is', async () => {
    const j = await api.db.job.create({
      data: { kind: 'test', dedupeKey: `clock:${Math.random()}`, payload: {}, status: 'DONE' },
    });
    const [r] = await api.db.$queryRaw<
      { drift: number }[]
    >`SELECT abs(extract(epoch FROM now() - "createdAt"))::float8 AS drift FROM "Job" WHERE id = ${j.id}::uuid`;
    expect(r!.drift).toBeLessThan(60);
  });
  const job = (n: number, extra = {}) =>
    api.db.job.create({
      data: { kind: 'test', dedupeKey: `test:${n}:${Math.random()}`, payload: {}, ...extra },
    });
  it('never gives one job to two workers', async () => {
    const made = await Promise.all(Array.from({ length: 10 }, (_, i) => job(i)));
    const taken = (await Promise.all(Array.from({ length: 20 }, () => claim(api.db))))
      .filter(Boolean)
      .map((j) => j!.id);
    expect(new Set(taken).size).toBe(taken.length);
    expect(taken).toEqual(expect.arrayContaining(made.map((j) => j.id)));
  });
  it('picks up work from a worker that died', async () => {
    const j = await job(1, { status: 'RUNNING', attempts: 1, lockedUntil: new Date(Date.now() - 1000) });
    expect((await claim(api.db, j.id))!.attempts).toBe(2);
    expect(await claim(api.db, j.id)).toBeNull();
  });
  it('retries with a delay, then gives up and says so', async () => {
    const j = await job(1, { maxAttempts: 2 });
    const dead: string[] = [];
    const fail = async () => {
      throw new Error('boom');
    };
    const run = async () =>
      execute(api.db, (await claim(api.db, j.id))!, fail, async (x) => void dead.push(x.id));
    await run();
    const waiting = await api.db.job.findUniqueOrThrow({ where: { id: j.id } });
    expect(waiting.status).toBe('QUEUED');
    expect(waiting.runAt.getTime()).toBeGreaterThan(Date.now());
    expect(dead).toEqual([]);
    await api.db.job.update({ where: { id: j.id }, data: { runAt: new Date() } });
    await run();
    expect(await api.db.job.findUniqueOrThrow({ where: { id: j.id } })).toMatchObject({
      status: 'DEAD',
      lastError: 'boom',
    });
    expect(dead).toEqual([j.id]);
  });
});
