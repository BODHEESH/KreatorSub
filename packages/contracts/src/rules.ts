/** Pure business rules. Money is always integer paise. */
export const DAY_MS = 86_400_000;

function assertPaise(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error(`${name} must be a non-negative integer (paise)`);
}

export interface ChargeSplit {
  commissionPaise: number;
  creatorPaise: number;
}

/** Commission is rounded half up; the creator gets the remainder, so nothing is lost. */
export function splitCharge(grossPaise: number, commissionBps: number): ChargeSplit {
  assertPaise(grossPaise, 'gross');
  if (!Number.isInteger(commissionBps) || commissionBps < 0 || commissionBps > 10_000) {
    throw new Error('commission must be 0-10000 basis points');
  }
  const commissionPaise = Math.floor((grossPaise * commissionBps + 5_000) / 10_000);
  return { commissionPaise, creatorPaise: grossPaise - commissionPaise };
}

/**
 * Split a refund in the same proportion as the original charge. Works on running totals, so any
 * series of partial refunds that adds up to the full amount reverses the charge exactly.
 */
export function splitRefund(
  charge: { grossPaise: number; commissionPaise: number },
  alreadyRefundedPaise: number,
  refundPaise: number,
): ChargeSplit {
  assertPaise(refundPaise, 'refund');
  if (refundPaise === 0) throw new Error('refund must be more than zero');
  const after = alreadyRefundedPaise + refundPaise;
  if (after > charge.grossPaise) throw new Error('refund exceeds the amount paid');
  const share = (n: number) => Math.round((charge.commissionPaise * n) / charge.grossPaise);
  const commissionPaise = share(after) - share(alreadyRefundedPaise);
  return { commissionPaise, creatorPaise: refundPaise - commissionPaise };
}

export interface LedgerLine {
  debitPaise: number;
  creditPaise: number;
}

export function assertBalanced(lines: LedgerLine[]) {
  if (lines.length < 2) throw new Error('a ledger transaction needs at least two entries');
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    assertPaise(l.debitPaise, 'debit');
    assertPaise(l.creditPaise, 'credit');
    if (l.debitPaise > 0 === l.creditPaise > 0) throw new Error('an entry is either a debit or a credit');
    debit += l.debitPaise;
    credit += l.creditPaise;
  }
  if (debit !== credit) throw new Error(`ledger transaction does not balance: ${debit} != ${credit}`);
}

export type MembershipStatus = 'PENDING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';

/**
 * Access follows the paid period. A failed renewal keeps access for the grace period. A renewing member
 * gets one extra day, because the provider's renewal event arrives after the old period has ended.
 */
export function isEntitled(
  m:
    | { status: MembershipStatus; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean }
    | null
    | undefined,
  graceDays: number,
  now = new Date(),
): boolean {
  if (!m?.currentPeriodEnd) return false;
  if (m.status === 'ACTIVE')
    return m.currentPeriodEnd.getTime() + (m.cancelAtPeriodEnd ? 0 : DAY_MS) > now.getTime();
  if (m.status === 'PAST_DUE') return m.currentPeriodEnd.getTime() + graceDays * DAY_MS > now.getTime();
  return false;
}

/** Calendar month in UTC, clamped to the last day (31 Jan becomes 28 Feb). */
export function addMonth(from: Date): Date {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export const RENDITIONS = [
  { name: '360p', width: 360, height: 640, kbps: 400 },
  { name: '540p', width: 540, height: 960, kbps: 800 },
  { name: '720p', width: 720, height: 1280, kbps: 1500 },
  { name: '1080p', width: 1080, height: 1920, kbps: 3000 },
] as const;

/** Only renditions the source can fill. A source smaller than 360p gets one at its own size. */
export function eligibleRenditions(width: number, height: number) {
  const fit = RENDITIONS.filter((r) => r.width <= width);
  if (fit.length) return fit.map((r) => ({ ...r, height: Math.round((r.width * height) / width / 2) * 2 }));
  return [{ name: '360p', width: width - (width % 2), height: height - (height % 2), kbps: 400 }];
}

export function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(paise / 100);
}
