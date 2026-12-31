import { PrismaPg } from '@prisma/adapter-pg';
import { assertBalanced } from '@kreator/contracts';
import { PrismaClient, type Prisma } from './generated/client.js';

export * from './generated/client.js';
export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

export function createDb(url: string, max = 15): Db {
  // The adapter sends and reads times without a zone, so the session has to be UTC. With any other
  // server zone, stored times drift from the database's own now() and job leases stop working.
  return new PrismaClient({
    // Connections stay open while idle. Opening one takes 100 ms or more on Windows, and a page needs several.
    adapter: new PrismaPg({
      connectionString: url,
      max,
      options: '-c timezone=UTC',
      idleTimeoutMillis: 0,
      keepAlive: true,
    }),
  });
}

/** Open connections before the first visitor needs them. */
export async function warmDb(db: Db, connections = 8) {
  await Promise.all(Array.from({ length: connections }, () => db.$executeRaw`SELECT pg_sleep(0.2)`));
}

export function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === 'P2002';
}

/** Serialize work on one thing (a creator's balance, a payment) until the transaction ends. */
export async function lockKey(tx: Tx, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export async function enqueue(
  tx: Tx,
  kind: string,
  dedupeKey: string,
  payload: Prisma.InputJsonObject,
  runAt?: Date,
) {
  await tx.job.createMany({ data: [{ kind, dedupeKey, payload, runAt }], skipDuplicates: true });
}

export async function notify(tx: Tx, userId: string, type: string, title: string, link?: string) {
  await tx.notification.create({ data: { userId, type, title, link } });
}

export async function audit(
  tx: Tx,
  entry: {
    actorId?: string | null;
    action: string;
    resource: string;
    detail?: Prisma.InputJsonObject;
    correlationId?: string;
  },
) {
  await tx.auditLog.create({ data: { ...entry, detail: entry.detail ?? {} } });
}

/* ---- ledger ---- */
export const ACCOUNTS = {
  clearing: 'provider_clearing', // money the provider holds for us
  bank: 'platform_bank',
  fees: 'provider_fees',
  feeTax: 'provider_fee_tax',
  commission: 'platform_commission',
  disputeHold: 'dispute_hold',
  payoutsPending: 'payouts_pending',
  creatorPayable: (creatorId: string) => `creator_payable:${creatorId}`,
} as const;

export interface PostLine {
  account: string;
  creatorId?: string;
  debit?: number;
  credit?: number;
}

/**
 * Post one balanced transaction. Zero lines are dropped. Returns false when (kind, reference) was
 * already posted, so a replay never double counts. The database also rejects unbalanced rows.
 */
export async function postLedger(
  tx: Tx,
  input: { kind: string; reference: string; description: string; lines: PostLine[] },
): Promise<boolean> {
  const lines = input.lines
    .map((l) => ({ ...l, debitPaise: l.debit ?? 0, creditPaise: l.credit ?? 0 }))
    .filter((l) => l.debitPaise !== 0 || l.creditPaise !== 0);
  assertBalanced(lines);
  await lockKey(tx, `ledger:${input.kind}:${input.reference}`);
  const existing = await tx.ledgerTransaction.findUnique({
    where: { kind_reference: { kind: input.kind, reference: input.reference } },
  });
  if (existing) return false;
  const codes = [...new Map(lines.map((l) => [l.account, l.creatorId])).entries()];
  await tx.ledgerAccount.createMany({
    data: codes.map(([code, creatorId]) => ({ code, creatorId })),
    skipDuplicates: true,
  });
  const accounts = await tx.ledgerAccount.findMany({ where: { code: { in: codes.map(([c]) => c) } } });
  const idOf = new Map(accounts.map((a) => [a.code, a.id]));
  const t = await tx.ledgerTransaction.create({
    data: { kind: input.kind, reference: input.reference, description: input.description },
  });
  await tx.ledgerEntry.createMany({
    data: lines.map((l) => ({
      transactionId: t.id,
      accountId: idOf.get(l.account)!,
      debitPaise: l.debitPaise,
      creditPaise: l.creditPaise,
    })),
  });
  return true;
}

/** Credits minus debits. For a creator's payable account this is what the platform owes them. */
export async function accountBalance(tx: Tx, code: string): Promise<number> {
  const sum = await tx.ledgerEntry.aggregate({
    where: { account: { code } },
    _sum: { creditPaise: true, debitPaise: true },
  });
  return (sum._sum.creditPaise ?? 0) - (sum._sum.debitPaise ?? 0);
}

export interface Settings {
  commissionBps: number;
  graceDays: number;
}
/** 15% is the illustrative figure from the SDD, not an approved commercial term. */
export const DEFAULT_SETTINGS: Settings = { commissionBps: 1500, graceDays: 3 };

export async function getSettings(tx: Tx): Promise<Settings> {
  const rows = await tx.platformSetting.findMany();
  return { ...DEFAULT_SETTINGS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) } as Settings;
}
