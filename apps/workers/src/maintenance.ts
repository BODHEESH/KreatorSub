import { DAY_MS } from '@kreator/contracts';
import { audit, getSettings, notify, type Db } from '@kreator/database';
import type { Storage } from '@kreator/media';

/** Close memberships whose paid period, plus grace for failed renewals, has run out. */
export async function expireMemberships(db: Db, now = new Date()) {
  const { graceDays } = await getSettings(db);
  const graceStart = new Date(now.getTime() - graceDays * DAY_MS);
  const due = await db.membership.findMany({
    where: {
      OR: [
        { status: 'ACTIVE', cancelAtPeriodEnd: true, currentPeriodEnd: { lte: now } },
        // The renewal webhook should have arrived. Give it a day before treating it as overdue.
        {
          status: 'ACTIVE',
          cancelAtPeriodEnd: false,
          currentPeriodEnd: { lte: new Date(now.getTime() - DAY_MS) },
        },
        { status: 'PAST_DUE', currentPeriodEnd: { lte: graceStart } },
      ],
    },
    include: { creator: true },
    take: 500,
  });
  for (const m of due) {
    await db.$transaction(async (tx) => {
      const status =
        m.status === 'ACTIVE' && !m.cancelAtPeriodEnd
          ? 'PAST_DUE'
          : m.cancelAtPeriodEnd
            ? 'CANCELLED'
            : 'EXPIRED';
      const moved = await tx.membership.updateMany({
        where: { id: m.id, status: m.status, updatedAt: m.updatedAt },
        data: { status },
      });
      if (!moved.count) return;
      const title =
        status === 'PAST_DUE'
          ? `Your payment for ${m.creator.displayName} is overdue`
          : `Your membership to ${m.creator.displayName} has ended`;
      await notify(tx, m.userId, 'MEMBERSHIP', title, `/c/${m.creator.slug}`);
    });
  }
  return due.length;
}

/** Drop original uploads after the retention window. The processed media stays. */
export async function purgeSources(db: Db, storage: Storage, retentionDays: number, now = new Date()) {
  const old = await db.videoUpload.findMany({
    where: {
      OR: [
        {
          status: 'COMPLETED',
          completedAt: { lt: new Date(now.getTime() - retentionDays * DAY_MS) },
          video: { state: { notIn: ['UPLOADING', 'PROCESSING'] } },
        },
        { status: 'PENDING', expiresAt: { lt: now } },
      ],
    },
    take: 200,
  });
  for (const u of old) {
    await storage.deletePrefix('uploads', u.key);
    await db.videoUpload.update({
      where: { id: u.id },
      data: { status: u.status === 'PENDING' ? 'EXPIRED' : 'PURGED' },
    });
    if (u.status === 'PENDING') {
      await db.video.updateMany({
        where: { id: u.videoId, state: 'UPLOADING' },
        data: { state: 'FAILED', failureReason: 'The upload was not finished in time.' },
      });
    }
  }
  return old.length;
}

/**
 * Carry out account deletions after the waiting period. Personal data is erased. Payment and ledger
 * rows stay, pointing at an anonymous user, because financial records must be kept.
 */
export async function runDeletions(db: Db, storage: Storage, now = new Date()) {
  const due = await db.deletionRequest.findMany({
    where: { status: 'PENDING', scheduledFor: { lte: now } },
    take: 50,
  });
  for (const r of due) {
    const videos = await db.video.findMany({
      where: { creator: { userId: r.userId } },
      include: { assets: true, upload: true },
    });
    for (const v of videos) {
      await storage.deletePrefix('media', `videos/${v.id}`);
      await storage.deletePrefix('media', `posters/${v.id}`);
      if (v.upload) await storage.deletePrefix('uploads', v.upload.key);
    }
    await storage.deletePrefix('media', `avatars/${r.userId}`);
    await db.$transaction(async (tx) => {
      const anon = `deleted-${r.userId}`;
      await tx.session.deleteMany({ where: { userId: r.userId } });
      await tx.otpCode.deleteMany({ where: { userId: r.userId } });
      await tx.comment.deleteMany({ where: { userId: r.userId } });
      await tx.like.deleteMany({ where: { userId: r.userId } });
      await tx.save.deleteMany({ where: { userId: r.userId } });
      await tx.follow.deleteMany({ where: { userId: r.userId } });
      await tx.notification.deleteMany({ where: { userId: r.userId } });
      await tx.supportTicket.deleteMany({ where: { userId: r.userId } });
      await tx.membership.updateMany({
        where: { userId: r.userId, status: { in: ['ACTIVE', 'PAST_DUE', 'PENDING'] } },
        data: { status: 'CANCELLED' },
      });
      await tx.video.updateMany({
        where: { creator: { userId: r.userId } },
        data: { state: 'REMOVED', caption: '', assetId: null },
      });
      const creator = await tx.creator.findUnique({ where: { userId: r.userId } });
      if (creator) {
        await tx.payoutAccount.deleteMany({ where: { creatorId: creator.id } });
        await tx.creator.update({
          where: { id: creator.id },
          data: {
            slug: anon,
            displayName: 'Deleted creator',
            bio: '',
            identityEnc: null,
            status: 'SUSPENDED',
          },
        });
      }
      await tx.user.update({
        where: { id: r.userId },
        data: {
          email: `${anon}@invalid`,
          handle: anon,
          displayName: 'Deleted user',
          bio: '',
          passwordHash: '',
          avatarKey: null,
          totpSecretEnc: null,
          roles: [],
          status: 'DELETED',
        },
      });
      await tx.deletionRequest.update({ where: { id: r.id }, data: { status: 'DONE', completedAt: now } });
      await audit(tx, { action: 'account.deleted', resource: `user:${r.userId}` });
    });
  }
  return due.length;
}

/** Short-lived rows with personal data do not need to live forever. */
export async function pruneOldRows(db: Db, now = new Date()) {
  const before = (days: number) => new Date(now.getTime() - days * DAY_MS);
  await db.session.deleteMany({ where: { expiresAt: { lt: now } } });
  await db.otpCode.deleteMany({ where: { createdAt: { lt: before(2) } } });
  await db.mailboxMessage.deleteMany({ where: { createdAt: { lt: before(7) } } });
  await db.playbackEvent.deleteMany({ where: { createdAt: { lt: before(90) } } });
  await db.job.deleteMany({ where: { status: 'DONE', finishedAt: { lt: before(30) } } });
}
