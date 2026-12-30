import { createHmac, createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  checkPassword,
  decrypt,
  encrypt,
  hashPassword,
  totpAt,
  verifyTotp,
} from '../../apps/api/dist/common/crypto.js';
import { MockProvider, RazorpayProvider } from '../../apps/api/dist/payments/provider.js';
import { parseConfig } from '../../packages/config/dist/index.js';
import { LocalStorage, S3Storage } from '../../packages/media/dist/index.js';

describe('passwords and secrets', () => {
  it('hashes with a salt and checks', async () => {
    const [a, b] = await Promise.all([
      hashPassword('correct horse battery'),
      hashPassword('correct horse battery'),
    ]);
    expect(a).not.toBe(b);
    expect(await checkPassword('correct horse battery', a)).toBe(true);
    expect(await checkPassword('wrong', a)).toBe(false);
    expect(await checkPassword('anything', undefined)).toBe(false);
    expect(await checkPassword('', '')).toBe(false);
  });
  it('detects tampering with encrypted values', () => {
    const sealed = encrypt('key', 'name@bank');
    expect(decrypt('key', sealed)).toBe('name@bank');
    expect(() => decrypt('other', sealed)).toThrow();
    const bytes = Buffer.from(sealed, 'base64');
    bytes[bytes.length - 1]! ^= 1;
    expect(() => decrypt('key', bytes.toString('base64'))).toThrow();
  });
  it('matches the RFC 6238 test vectors', () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(totpAt(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(verifyTotp(secret, '287082', 59_000)).toBe(1);
    expect(verifyTotp(secret, '287082', 300_000)).toBeNull();
  });
});

describe('Razorpay webhooks (signature and mapping only, never run against Razorpay)', () => {
  const p = new RazorpayProvider('rzp_test_x', 'secret', 'hook-secret');
  const sign = (raw: Buffer, secret = 'hook-secret') =>
    createHmac('sha256', secret).update(raw).digest('hex');
  const charged = Buffer.from(
    JSON.stringify({
      event: 'subscription.charged',
      payload: {
        subscription: { entity: { id: 'sub_1', current_start: 1800000000, current_end: 1802678400 } },
        payment: { entity: { id: 'pay_1', amount: 19900, currency: 'INR', fee: 470, tax: 72 } },
      },
    }),
  );
  it('maps a charge and separates GST from the fee', () => {
    const e = p.parseWebhook(charged, {
      'x-razorpay-signature': sign(charged),
      'x-razorpay-event-id': 'evt_1',
    });
    expect(e).toMatchObject({
      eventId: 'evt_1',
      type: 'charge.succeeded',
      mandateRef: 'sub_1',
      providerPaymentId: 'pay_1',
      amountPaise: 19900,
      feePaise: 398,
      feeTaxPaise: 72,
    });
  });
  it('refuses a forged, missing or altered signature', () => {
    expect(p.parseWebhook(charged, { 'x-razorpay-signature': sign(charged, 'guess') })).toBeNull();
    expect(p.parseWebhook(charged, {})).toBeNull();
    expect(
      p.parseWebhook(Buffer.concat([charged, Buffer.from(' ')]), { 'x-razorpay-signature': sign(charged) }),
    ).toBeNull();
  });
  it('gives a repeat delivery the same id even without the id header', () => {
    const h = { 'x-razorpay-signature': sign(charged) };
    expect(p.parseWebhook(charged, h)!.eventId).toBe(p.parseWebhook(charged, h)!.eventId);
  });
  it('the mock provider verifies signatures too', () => {
    const m = new MockProvider('s'.repeat(32));
    const raw = Buffer.from('{"eventId":"1","type":"ignored"}');
    expect(m.parseWebhook(raw, { 'x-mock-signature': m.sign(raw) })).toMatchObject({ eventId: '1' });
    expect(m.parseWebhook(raw, { 'x-mock-signature': 'nope' })).toBeNull();
  });
});

describe('media access', () => {
  it('local: a cookie opens one asset version only, and expires', async () => {
    const s = new LocalStorage({
      STORAGE_DIR: await mkdtemp(join(tmpdir(), 'ks-')),
      MEDIA_SIGNING_KEY: 'k'.repeat(32),
    });
    const value = s.grantPlayback('videos/a/1', 60).cookies[0]!.value;
    expect(s.mayRead('videos/a/1/720p/seg_000.ts', value)).toBe(true);
    expect(s.mayRead('videos/b/1/720p/seg_000.ts', value)).toBe(false);
    expect(s.mayRead('videos/a/2/master.m3u8', value)).toBe(false);
    expect(s.mayRead('videos/a/1/master.m3u8', undefined)).toBe(false);
    expect(s.mayRead('videos/a/1/master.m3u8', s.grantPlayback('videos/a/1', -1).cookies[0]!.value)).toBe(
      false,
    );
    const [exp, sig] = value.split('.');
    expect(s.mayRead('videos/a/1/master.m3u8', `${Number(exp) + 9999}.${sig}`)).toBe(false);
    expect(s.mayRead('posters/a/x/poster.webp', undefined)).toBe(true);
  });
  it('local: paths cannot escape the storage folder', async () => {
    const s = new LocalStorage({ STORAGE_DIR: tmpdir(), MEDIA_SIGNING_KEY: 'k'.repeat(32) });
    for (const key of ['../secret', 'videos/../../x', '/etc/passwd', 'a\\..\\b', 'videos/%2e%2e/x', ''])
      expect(() => s.path('media', key)).toThrow();
    await expect(s.deletePrefix('media', 'videos')).rejects.toThrow(/broad/);
  });
  it('local: upload links are bound to one key and part', async () => {
    const s = new LocalStorage({
      STORAGE_DIR: await mkdtemp(join(tmpdir(), 'ks-')),
      MEDIA_SIGNING_KEY: 'k'.repeat(32),
    });
    const url = new URL((await s.signParts('uploads/c/1/source', 'local', 10))[0]!.url, 'http://x');
    const q = (o = {}) => ({
      key: url.searchParams.get('key')!,
      part: 1,
      exp: Number(url.searchParams.get('exp')),
      sig: url.searchParams.get('sig')!,
      ...o,
    });
    expect(await s.receive(q({ key: 'uploads/c/2/source' }), Readable.from(['x']))).toBe(false);
    expect(await s.receive(q({ part: 2 }), Readable.from(['x']))).toBe(false);
    expect(await s.receive(q({ exp: 1 }), Readable.from(['x']))).toBe(false);
    expect(await s.receive(q(), Readable.from(['hello']))).toBe(true);
    await expect(s.receive(q(), Readable.from([Buffer.alloc(9 * 1024 * 1024)]))).rejects.toThrow(/large/);
    expect(await s.completeUpload('uploads/c/1/source')).toBe(5);
  });
  it('CloudFront: cookies carry a policy for one path, signed with our key', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const s = new S3Storage(
      parseConfig({
        DATABASE_URL: 'postgresql://x',
        SESSION_SECRET: 'a'.repeat(32),
        DATA_ENCRYPTION_KEY: 'b'.repeat(32),
        MEDIA_SIGNING_KEY: 'c'.repeat(32),
        MOCK_WEBHOOK_SECRET: 'd'.repeat(32),
        STORAGE_DRIVER: 's3',
        S3_UPLOAD_BUCKET: 'u',
        S3_MEDIA_BUCKET: 'm',
        CLOUDFRONT_DOMAIN: 'media.example.com',
        CLOUDFRONT_KEY_PAIR_ID: 'K1',
        CLOUDFRONT_PRIVATE_KEY: privateKey.replaceAll('\n', '\\n'),
      }),
    );
    const g = s.grantPlayback('videos/a/1', 600);
    const get = (n: string) => g.cookies.find((c) => c.name === n)!;
    const plain = (v: string) =>
      Buffer.from(v.replaceAll('-', '+').replaceAll('_', '=').replaceAll('~', '/'), 'base64');
    const policy = plain(get('CloudFront-Policy').value);
    expect(JSON.parse(policy.toString()).Statement[0].Resource).toBe(
      'https://media.example.com/videos/a/1/*',
    );
    expect(
      createVerify('RSA-SHA1')
        .update(policy)
        .verify(publicKey, plain(get('CloudFront-Signature').value)),
    ).toBe(true);
    expect(get('CloudFront-Key-Pair-Id')).toMatchObject({
      value: 'K1',
      domain: 'example.com',
      path: '/videos/a/1/',
    });
  });
});
