import { describe, expect, it } from 'vitest';
import { parseConfig } from '../../packages/config/dist/index.js';

const base = {
  DATABASE_URL: 'postgresql://x',
  SESSION_SECRET: 'a'.repeat(32),
  DATA_ENCRYPTION_KEY: 'b'.repeat(32),
  MEDIA_SIGNING_KEY: 'c'.repeat(32),
  MOCK_WEBHOOK_SECRET: 'd'.repeat(32),
};

describe('configuration', () => {
  it('accepts a complete local setup', () => expect(parseConfig(base).isLocal).toBe(true));
  it('refuses a weak secret without printing it', () => {
    expect(() => parseConfig({ ...base, SESSION_SECRET: 'hunter2' })).toThrow(/SESSION_SECRET/);
    try {
      parseConfig({ ...base, SESSION_SECRET: 'hunter2' });
    } catch (e) {
      expect(String(e)).not.toContain('hunter2');
    }
  });
  it('refuses every stand-in in production', () => {
    let message = '';
    try {
      parseConfig({ ...base, APP_ENV: 'production', ADMIN_MFA_REQUIRED: 'false' });
    } catch (e) {
      message = String(e);
    }
    for (const key of [
      'PAYMENT_PROVIDER',
      'STORAGE_DRIVER',
      'MAIL_DRIVER',
      'ADMIN_MFA_REQUIRED',
      'WEB_ORIGIN',
    ])
      expect(message).toContain(key);
  });
  it('refuses live payment keys without the owner’s approval flag', () => {
    const live = {
      ...base,
      PAYMENT_PROVIDER: 'razorpay',
      RAZORPAY_KEY_ID: 'rzp_live_x',
      RAZORPAY_KEY_SECRET: 's',
      RAZORPAY_WEBHOOK_SECRET: 'w',
    };
    expect(() => parseConfig(live)).toThrow(/LIVE_PAYMENTS_APPROVED/);
    expect(() => parseConfig({ ...live, RAZORPAY_KEY_ID: 'rzp_test_x' })).not.toThrow();
  });
  it('asks for what each driver needs', () => {
    expect(() => parseConfig({ ...base, QUEUE_DRIVER: 'bullmq' })).toThrow(/REDIS_URL/);
    expect(() => parseConfig({ ...base, STORAGE_DRIVER: 's3' })).toThrow(/CLOUDFRONT_PRIVATE_KEY/);
  });
});
