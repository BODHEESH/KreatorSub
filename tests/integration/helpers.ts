import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../apps/api/dist/app.js';
import { Core } from '../../apps/api/dist/common/core.js';
import { encrypt, totpAt } from '../../apps/api/dist/common/crypto.js';
import { MockProvider } from '../../apps/api/dist/payments/provider.js';
import { WebhookService } from '../../apps/api/dist/payments/webhooks.js';
import { processVideo } from '../../apps/workers/dist/process-video.js';
import { claim, execute } from '../../apps/workers/dist/queue.js';
import type { Role } from '../../packages/database/dist/index.js';

export const PASSWORD = 'a-long-test-password';
const TOTP = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
export interface Reply {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- replies differ per route
  body: any;
  headers: Headers;
}

export async function startApi() {
  const app = await createApp();
  await app.listen(0, '127.0.0.1');
  const origin = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const { db, storage } = app.get(Core);
  const webhooks = app.get(WebhookService);
  const provider = webhooks.provider as MockProvider;

  class Client {
    cookies = new Map<string, string>();
    id = '';
    email = '';
    async call(
      method: string,
      path: string,
      body?: unknown,
      headers: Record<string, string> = { 'x-kreator-client': 'web' },
    ): Promise<Reply> {
      const res = await fetch(`${origin}/api/v1${path}`, {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      });
      for (const c of res.headers.getSetCookie()) {
        const [k, v] = c.split(';')[0]!.split(/=(.*)/s);
        this.cookies.set(k!, v!);
      }
      const text = await res.text();
      return {
        status: res.status,
        body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text,
        headers: res.headers,
      };
    }
    get = (p: string) => this.call('GET', p);
    post = (p: string, b?: unknown) => this.call('POST', p, b);
    put = (p: string, b?: unknown) => this.call('PUT', p, b);
    patch = (p: string, b?: unknown) => this.call('PATCH', p, b);
    del = (p: string) => this.call('DELETE', p);
  }

  async function person(roles: Role[] = [], { verified = true } = {}) {
    const c = new Client();
    const tag = randomUUID().replaceAll('-', '').slice(0, 12);
    c.email = `${tag}@test.local`;
    const r = await c.post('/auth/register', {
      email: c.email,
      password: PASSWORD,
      displayName: `Person ${tag}`,
      handle: `p${tag}`,
      isAdult: true,
      acceptTerms: true,
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    c.id = r.body.id;
    await db.user.update({
      where: { id: c.id },
      data: { roles, ...(verified ? { emailVerifiedAt: new Date() } : {}) },
    });
    return c;
  }
  /** Staff who have passed the authenticator step. */
  async function staff(...roles: Role[]) {
    const c = await person(roles);
    await db.user.update({
      where: { id: c.id },
      data: { totpSecretEnc: encrypt(process.env.DATA_ENCRYPTION_KEY!, TOTP), totpEnabledAt: new Date() },
    });
    const r = await c.post('/auth/mfa/verify', { code: totpAt(TOTP, Math.floor(Date.now() / 30_000)) });
    if (r.status !== 204) throw new Error(JSON.stringify(r.body));
    return c;
  }
  async function creator({ approved = true, pricePaise = 19_900 } = {}) {
    const c = await person();
    const slug = `c${c.id.replaceAll('-', '').slice(0, 14)}`;
    const r = await c.post('/creators/apply', {
      slug,
      displayName: 'Creator',
      category: 'Dance',
      acceptCreatorTerms: true,
    });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    if (approved) await db.creator.update({ where: { id: r.body.id }, data: { status: 'APPROVED' } });
    const plan = await c.post('/creators/me/plans', { name: 'Plan', pricePaise });
    return Object.assign(c, { creatorId: r.body.id as string, slug, planId: plan.body.id as string });
  }
  /** A published video row without encoding anything. */
  async function publishedVideo(creatorId: string, visibility: 'PUBLIC' | 'PREMIUM' = 'PUBLIC') {
    const v = await db.video.create({
      data: {
        creatorId,
        visibility,
        state: 'PUBLISHED',
        moderation: 'APPROVED',
        publishedAt: new Date(),
        durationMs: 12_000,
        caption: 'A reel',
      },
    });
    const asset = await db.videoAsset.create({
      data: {
        videoId: v.id,
        prefix: `videos/${v.id}/1`,
        posterKey: `posters/${v.id}/clear/poster.webp`,
        lockedPosterKey: `posters/${v.id}/blur/locked.webp`,
        renditions: [],
      },
    });
    await db.video.update({ where: { id: v.id }, data: { assetId: asset.id } });
    await storage.putBuffer('media', `videos/${v.id}/1/master.m3u8`, Buffer.from('#EXTM3U'), '');
    return v.id;
  }
  async function checkout(fan: Client, planId: string) {
    const r = await fan.post('/memberships/checkout', { planId, idempotencyKey: randomUUID() });
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    return r.body.paymentId as string;
  }
  async function subscribe(fan: Client, planId: string) {
    const paymentId = await checkout(fan, planId);
    await fan.post(`/payments/mock/${paymentId}`, { outcome: 'success' });
    return db.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { membership: { include: { mandate: true } } },
    });
  }
  async function upload(c: Client, bytes: Buffer, extra: object = {}) {
    const start = await c.post('/videos/upload/initiate', {
      fileName: 'clip.mp4',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      caption: 'Clip',
      ...extra,
    });
    if (start.status !== 201) return { start, videoId: '' };
    for (const p of start.body.parts) {
      const put = await fetch(origin + p.url, {
        method: 'PUT',
        body: new Uint8Array(
          bytes.subarray((p.number - 1) * start.body.partSize, p.number * start.body.partSize),
        ),
      });
      if (put.status !== 200) throw new Error(`part ${p.number}: ${put.status}`);
    }
    const done = await c.post('/videos/upload/complete', { uploadId: start.body.uploadId });
    return { start, done, videoId: start.body.videoId as string };
  }
  const runJob = async (videoId: string) => {
    const row = await db.job.findUniqueOrThrow({ where: { dedupeKey: `video.process:${videoId}` } });
    const job = await claim(db, row.id);
    if (job)
      await execute(
        db,
        job,
        () => processVideo(db, storage, videoId, 2),
        async () => {},
      );
    return db.video.findUniqueOrThrow({ where: { id: videoId }, include: { asset: true } });
  };
  const ledgerTotals = async () => {
    const s = await db.ledgerEntry.aggregate({ _sum: { debitPaise: true, creditPaise: true } });
    return [s._sum.debitPaise ?? 0, s._sum.creditPaise ?? 0] as const;
  };
  return {
    app,
    origin,
    db,
    storage,
    webhooks,
    provider,
    Client,
    person,
    staff,
    creator,
    publishedVideo,
    checkout,
    subscribe,
    upload,
    runJob,
    ledgerTotals,
    stop: () => app.close(),
  };
}
export type Api = Awaited<ReturnType<typeof startApi>>;
