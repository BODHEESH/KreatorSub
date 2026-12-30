import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';

const scryptAsync = (password: string, salt: Buffer) =>
  new Promise<Buffer>((done, fail) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) =>
      e ? fail(e) : done(k),
    ),
  );

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scryptAsync(password, salt)).toString('base64')}`;
}
const DUMMY = `scrypt$${randomBytes(16).toString('base64')}$${randomBytes(64).toString('base64')}`;
/** Always does the full work, so a missing account takes as long as a wrong password. */
export async function checkPassword(password: string, stored: string | undefined) {
  const [, salt, key] = (stored || DUMMY).split('$');
  const expected = Buffer.from(key!, 'base64');
  return (
    timingSafeEqual(await scryptAsync(password, Buffer.from(salt!, 'base64')), expected) && Boolean(stored)
  );
}

export const hmac = (secret: string, value: string | Buffer) =>
  createHmac('sha256', secret).update(value).digest('hex');
export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const keyOf = (secret: string) => createHash('sha256').update(secret).digest();
export function encrypt(secret: string, plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(secret: string, sealed: string) {
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/* ---- authenticator codes (RFC 6238, SHA-1, 6 digits, 30 seconds) ---- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  return [...randomBytes(32)].map((b) => B32[b & 31]).join('');
}
export function totpAt(secret: string, step: number) {
  const bits = [...secret].map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(counter).digest();
  const offset = h[19]! & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Returns the matching time step, so the caller can refuse to accept the same code twice. */
export function verifyTotp(secret: string, code: string, now = Date.now()): number | null {
  const step = Math.floor(now / 30_000);
  return [step, step - 1, step + 1].find((s) => safeEqual(totpAt(secret, s), code)) ?? null;
}
