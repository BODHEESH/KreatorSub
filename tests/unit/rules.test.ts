import { describe, expect, it } from 'vitest';
import {
  addMonth,
  assertBalanced,
  DAY_MS,
  eligibleRenditions,
  isEntitled,
  splitCharge,
  splitRefund,
} from '../../packages/contracts/dist/index.js';

describe('commission', () => {
  it('matches the worked example: 15% of ₹199', () => {
    expect(splitCharge(19_900, 1500)).toEqual({ commissionPaise: 2985, creatorPaise: 16_915 });
  });
  it('never loses or invents a paisa', () => {
    for (let gross = 1; gross < 3000; gross += 7)
      for (const bps of [0, 1, 333, 1500, 9999, 10_000]) {
        const s = splitCharge(gross, bps);
        expect(s.commissionPaise + s.creatorPaise).toBe(gross);
        expect(Math.min(s.commissionPaise, s.creatorPaise)).toBeGreaterThanOrEqual(0);
      }
  });
  it('refuses fractions, negatives and impossible rates', () => {
    expect(() => splitCharge(10.5, 1500)).toThrow();
    expect(() => splitCharge(-1, 1500)).toThrow();
    expect(() => splitCharge(100, 10_001)).toThrow();
  });
});

describe('refunds', () => {
  it('any series of partial refunds reverses the charge exactly', () => {
    const charge = { grossPaise: 9_999, commissionPaise: splitCharge(9_999, 1500).commissionPaise };
    let refunded = 0;
    let commission = 0;
    for (const part of [1, 333, 4_000, 5_665]) {
      commission += splitRefund(charge, refunded, part).commissionPaise;
      refunded += part;
    }
    expect(refunded).toBe(9_999);
    expect(commission).toBe(charge.commissionPaise);
  });
  it('cannot return more than was paid', () => {
    expect(() => splitRefund({ grossPaise: 100, commissionPaise: 15 }, 60, 41)).toThrow(/exceeds/);
    expect(() => splitRefund({ grossPaise: 100, commissionPaise: 15 }, 0, 0)).toThrow();
  });
});

describe('ledger balance', () => {
  const line = (debitPaise: number, creditPaise: number) => ({ debitPaise, creditPaise });
  it('accepts a balanced transaction', () =>
    expect(() => assertBalanced([line(100, 0), line(0, 60), line(0, 40)])).not.toThrow());
  it('refuses unbalanced, one-sided and double-sided entries', () => {
    expect(() => assertBalanced([line(100, 0), line(0, 99)])).toThrow(/balance/);
    expect(() => assertBalanced([line(100, 0)])).toThrow();
    expect(() => assertBalanced([line(5, 5), line(0, 0)])).toThrow();
  });
});

describe('entitlement', () => {
  const now = new Date('2027-03-10T00:00:00Z');
  const ends = (days: number) => new Date(now.getTime() + days * DAY_MS);
  it.each([
    ['ACTIVE', false, 1, true],
    ['ACTIVE', false, -0.5, true], // the renewal event is on its way
    ['ACTIVE', false, -1.1, false],
    ['ACTIVE', true, 1, true],
    ['ACTIVE', true, -0.01, false],
    ['PAST_DUE', false, -2, true],
    ['PAST_DUE', false, -4, false],
    ['PENDING', false, 10, false],
    ['CANCELLED', false, 10, false],
    ['EXPIRED', false, 10, false],
  ] as const)('%s, cancelled=%s, period ends in %d days: %s', (status, cancelAtPeriodEnd, days, expected) => {
    expect(isEntitled({ status, cancelAtPeriodEnd, currentPeriodEnd: ends(days) }, 3, now)).toBe(expected);
  });
  it('no membership means no access', () => expect(isEntitled(null, 3, now)).toBe(false));
});

describe('billing month', () => {
  it.each([
    ['2027-01-31T10:00:00Z', '2027-02-28T10:00:00Z'],
    ['2028-01-31T10:00:00Z', '2028-02-29T10:00:00Z'],
    ['2026-12-15T00:00:00Z', '2027-01-15T00:00:00Z'],
  ])('%s to %s', (from, to) =>
    expect(addMonth(new Date(from)).toISOString()).toBe(new Date(to).toISOString()),
  );
});

describe('renditions', () => {
  const names = (w: number, h: number) => eligibleRenditions(w, h).map((r) => r.name);
  it('never upscales', () => {
    expect(names(1080, 1920)).toEqual(['360p', '540p', '720p', '1080p']);
    expect(names(720, 1280)).toEqual(['360p', '540p', '720p']);
    expect(eligibleRenditions(300, 534)).toEqual([{ name: '360p', width: 300, height: 534, kbps: 400 }]);
  });
  it('keeps even heights for odd shapes', () => {
    for (const r of eligibleRenditions(1079, 1919)) expect(r.height % 2).toBe(0);
  });
});
