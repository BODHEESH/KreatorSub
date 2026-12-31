import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AppConfig } from '@kreator/config';
import { PART_SIZE, partCount, type Bucket, type Storage } from './storage.js';

export const LOCAL_COOKIE = 'ks_media';
const UPLOAD_TTL_SECONDS = 6 * 3600;
const MEMORY_LIMIT = 128 * 1024 * 1024;
const MEMORY_FILE_LIMIT = 8 * 1024 * 1024;
const MEMORY_CHECK_MS = 5 * 60_000;

/**
 * Local stand-in for S3 plus CloudFront. It keeps the same contract: signed upload URLs, a private
 * media bucket, and path-scoped signed cookies for playback. The API serves the routes it signs.
 */
export class LocalStorage implements Storage {
  constructor(private readonly config: Pick<AppConfig, 'STORAGE_DIR' | 'MEDIA_SIGNING_KEY'>) {}

  path(bucket: Bucket, key: string): string {
    const base = resolve(this.config.STORAGE_DIR, bucket);
    const full = resolve(base, key);
    if (!/^[A-Za-z0-9/_.-]+$/.test(key) || !full.startsWith(base + sep))
      throw new Error('Invalid storage key');
    return full;
  }

  /**
   * Finished media never changes, so recent files stay in memory. A slow disk (an external drive, or one that
   * has gone to sleep) then costs nothing while people watch. Files deleted elsewhere drop out at the next check.
   */
  private readonly memory = new Map<string, { body: Buffer; checked: number }>();
  private memorySize = 0;
  private forget(key: string) {
    this.memorySize -= this.memory.get(key)?.body.length ?? 0;
    this.memory.delete(key);
  }
  /** Null when the file is missing or too large to keep. */
  async readMedia(key: string): Promise<Buffer | null> {
    const hit = this.memory.get(key);
    if (hit) {
      this.memory.delete(key); // move to the young end
      this.memory.set(key, hit);
      if (Date.now() - hit.checked > MEMORY_CHECK_MS) {
        hit.checked = Date.now();
        stat(this.path('media', key)).catch(() => this.forget(key));
      }
      return hit.body;
    }
    const file = this.path('media', key);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size > MEMORY_FILE_LIMIT) return null;
    const body = await readFile(file).catch(() => null);
    if (!body) return null;
    this.forget(key);
    this.memory.set(key, { body, checked: Date.now() });
    this.memorySize += body.length;
    for (const old of this.memory.keys()) {
      if (this.memorySize <= MEMORY_LIMIT) break;
      this.forget(old);
    }
    return body;
  }
  /** Read what is already there before the first visitor asks, up to the memory limit. */
  async warm() {
    const names = await readdir(this.path('media', 'x').slice(0, -2), { recursive: true }).catch(() => []);
    // Images and playlists first: every page needs them.
    const rank = (n: string) => (n.endsWith('.ts') ? 1 : 0);
    for (const n of names.filter((n) => /\.\w+$/.test(n)).sort((a, b) => rank(a) - rank(b))) {
      if (this.memorySize > MEMORY_LIMIT * 0.75) return;
      await this.readMedia(n.split(sep).join('/')).catch(() => null);
    }
  }

  private sign(...parts: (string | number)[]) {
    return createHmac('sha256', this.config.MEDIA_SIGNING_KEY).update(parts.join('\n')).digest('base64url');
  }
  private matches(signature: string, ...parts: (string | number)[]) {
    const a = Buffer.from(signature);
    const b = Buffer.from(this.sign(...parts));
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private signedUrl(key: string, part: number) {
    const exp = Math.floor(Date.now() / 1000) + UPLOAD_TTL_SECONDS;
    const q = new URLSearchParams({
      key,
      part: String(part),
      exp: String(exp),
      sig: this.sign('put', key, part, exp),
    });
    return `/api/v1/local-storage/upload?${q}`;
  }

  /** Accept one signed PUT. `part` 0 is a small single-request object. */
  async receive(q: { key: string; part: number; exp: number; sig: string }, body: Readable) {
    if (!this.matches(q.sig, 'put', q.key, q.part, q.exp) || q.exp * 1000 < Date.now()) return false;
    const file =
      q.part === 0 ? this.path('uploads', q.key) : `${this.path('uploads', q.key)}.parts/${q.part}`;
    await mkdir(dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        cb(size > PART_SIZE ? new Error('Part is too large') : null, chunk);
      },
    });
    try {
      await pipeline(body, limit, createWriteStream(temp));
      await rename(temp, file);
    } catch (e) {
      await rm(temp, { force: true });
      throw e;
    }
    return true;
  }

  async createUpload() {
    return 'local';
  }
  async signParts(key: string, _ref: string, sizeBytes: number) {
    return Array.from({ length: partCount(sizeBytes) }, (_, i) => ({
      number: i + 1,
      url: this.signedUrl(key, i + 1),
    }));
  }
  async listParts(key: string) {
    const names = await readdir(`${this.path('uploads', key)}.parts`).catch(() => [] as string[]);
    return names
      .filter((n) => /^\d+$/.test(n))
      .map(Number)
      .sort((a, b) => a - b);
  }
  async completeUpload(key: string) {
    const file = this.path('uploads', key);
    const parts = await this.listParts(key);
    if (parts.length) {
      const temp = `${file}.${randomUUID()}.tmp`;
      const out = createWriteStream(temp);
      for (const n of parts) await pipeline(createReadStream(`${file}.parts/${n}`), out, { end: false });
      await new Promise<void>((done, fail) => out.end((e?: Error | null) => (e ? fail(e) : done())));
      await rename(temp, file);
      await rm(`${file}.parts`, { recursive: true, force: true });
    }
    return (await stat(file).catch(() => ({ size: 0 }))).size;
  }

  async signSmallPut(key: string) {
    return this.signedUrl(key, 0);
  }
  async readSmall(bucket: Bucket, key: string, maxBytes: number) {
    const file = this.path(bucket, key);
    if ((await stat(file)).size > maxBytes) throw new Error('File is too large');
    return readFile(file);
  }
  async download(bucket: Bucket, key: string, file: string) {
    await copyFile(this.path(bucket, key), file);
  }
  async putFile(bucket: Bucket, key: string, file: string) {
    const target = this.path(bucket, key);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(file, target);
  }
  async putBuffer(bucket: Bucket, key: string, body: Buffer) {
    const target = this.path(bucket, key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
  }
  async deletePrefix(bucket: Bucket, prefix: string) {
    if (prefix.split('/').filter(Boolean).length < 2) throw new Error('Refusing to delete a broad prefix');
    const target = this.path(bucket, prefix);
    if (bucket === 'media')
      for (const key of this.memory.keys()) if (key.startsWith(prefix)) this.forget(key);
    await rm(target, { recursive: true, force: true });
    await rm(`${target}.parts`, { recursive: true, force: true });
  }

  publicUrl(key: string) {
    return `/media/${key}`;
  }

  grantPlayback(prefix: string, ttlSeconds: number) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return {
      manifestUrl: `/media/${prefix}/master.m3u8`,
      cookies: [
        { name: LOCAL_COOKIE, value: `${exp}.${this.sign('play', prefix, exp)}`, path: `/media/${prefix}/` },
      ],
      expiresAt: new Date(exp * 1000),
    };
  }

  /** What CloudFront does at the edge: is this object public, or does the cookie cover it? */
  mayRead(key: string, cookie: string | undefined): boolean {
    if (/^(posters|avatars)\//.test(key)) return true;
    const m = /^(videos\/[^/]+\/[^/]+)\//.exec(key);
    if (!m || !cookie) return false;
    const [exp = '', sig = ''] = cookie.split('.');
    return Number(exp) * 1000 > Date.now() && this.matches(sig, 'play', m[1]!, Number(exp));
  }
}

export function localRoot(config: Pick<AppConfig, 'STORAGE_DIR'>, bucket: Bucket) {
  return join(config.STORAGE_DIR, bucket);
}
