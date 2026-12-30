import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { eligibleRenditions } from '@kreator/contracts';
import { notify, type Db } from '@kreator/database';
import {
  inspectSource,
  makePosters,
  RejectedMedia,
  transcodeHls,
  verifyHls,
  type Storage,
} from '@kreator/media';

const TYPES: Record<string, string> = {
  m3u8: 'application/vnd.apple.mpegurl',
  ts: 'video/mp2t',
};

async function sha256(file: string) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Turn one finished upload into a verified HLS asset. Safe to run twice. */
export async function processVideo(db: Db, storage: Storage, videoId: string, threads = 0) {
  const video = await db.video.findUnique({
    where: { id: videoId },
    include: { upload: true, creator: true },
  });
  if (!video?.upload || video.state !== 'PROCESSING') return; // already handled, or removed meanwhile
  const work = await mkdtemp(join(tmpdir(), 'kreator-'));
  const prefix = `videos/${videoId}/${randomUUID()}`;
  const posterBase = `posters/${videoId}/${randomUUID()}`;
  try {
    const source = join(work, 'source');
    const out = join(work, 'out');
    await storage.download('uploads', video.upload.key, source);
    if ((await sha256(source)) !== video.upload.sha256) {
      throw new RejectedMedia('The upload was damaged on the way. Please upload the video again.');
    }
    const info = await inspectSource(source);
    const renditions = eligibleRenditions(info.width, info.height);
    await mkdir(out);
    for (const r of renditions) await mkdir(join(out, r.name));
    await transcodeHls(source, out, info, renditions, threads);
    await verifyHls(out, info, renditions);
    await makePosters(source, work, info);

    for (const entry of await readdir(out, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const full = join(entry.parentPath, entry.name);
      const relative = full.slice(out.length + 1).replaceAll('\\', '/');
      await storage.putFile('media', `${prefix}/${relative}`, full, TYPES[entry.name.split('.').pop()!]!);
    }
    await storage.putFile('media', `${posterBase}/poster.webp`, join(work, 'poster.webp'), 'image/webp');
    const lockedBase = `posters/${videoId}/${randomUUID()}`;
    await storage.putFile('media', `${lockedBase}/locked.webp`, join(work, 'locked.webp'), 'image/webp');

    await db.$transaction(async (tx) => {
      const asset = await tx.videoAsset.create({
        data: {
          videoId,
          prefix,
          posterKey: `${posterBase}/poster.webp`,
          lockedPosterKey: `${lockedBase}/locked.webp`,
          renditions: renditions.map((r) => ({ ...r })),
        },
      });
      const publish = video.publishWhenReady && video.creator.status === 'APPROVED';
      const moved = await tx.video.updateMany({
        where: { id: videoId, state: 'PROCESSING' },
        data: {
          state: publish ? 'PUBLISHED' : 'READY',
          publishedAt: publish ? new Date() : null,
          assetId: asset.id,
          durationMs: info.durationMs,
          width: info.width,
          height: info.height,
          failureReason: null,
        },
      });
      if (!moved.count) throw new Error('video changed while it was processing');
      await notify(
        tx,
        video.creator.userId,
        'VIDEO_READY',
        'Your video finished processing and is waiting for review',
        '/studio/library',
      );
    });
  } catch (e) {
    await storage.deletePrefix('media', prefix).catch(() => {});
    if (!(e instanceof RejectedMedia)) throw e;
    await failVideo(db, videoId, e.message);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function failVideo(db: Db, videoId: string, reason: string) {
  await db.$transaction(async (tx) => {
    const moved = await tx.video.updateMany({
      where: { id: videoId, state: 'PROCESSING' },
      data: { state: 'FAILED', failureReason: reason },
    });
    if (!moved.count) return;
    const v = await tx.video.findUniqueOrThrow({ where: { id: videoId }, include: { creator: true } });
    await notify(tx, v.creator.userId, 'VIDEO_FAILED', 'A video could not be processed', '/studio/library');
  });
}
