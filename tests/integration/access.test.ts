import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encrypt, totpAt } from '../../apps/api/dist/common/crypto.js';
import { PASSWORD, startApi, type Api } from './helpers.js';

let api: Api;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.stop());

describe('accounts', () => {
  it('registers, confirms by code, logs out and back in', async () => {
    const c = await api.person([], { verified: false });
    expect((await c.get('/auth/me')).body.user.emailVerified).toBe(false);
    const mail = await api.db.mailboxMessage.findFirstOrThrow({ where: { to: c.email } });
    const code = /\d{6}/.exec(mail.body)![0];
    expect((await c.post('/auth/verify-otp', { email: c.email, code })).status).toBe(204);
    expect((await c.post('/auth/verify-otp', { email: c.email, code })).body.error.code).toBe('BAD_CODE');
    const old = c.cookies.get('ks_session')!;
    await c.post('/auth/logout');
    c.cookies.set('ks_session', old);
    expect((await c.get('/auth/me')).body.user).toBeNull();
    expect((await c.post('/auth/login', { email: c.email, password: 'nope' })).body.error.code).toBe(
      'BAD_LOGIN',
    );
    expect((await c.post('/auth/login', { email: c.email, password: PASSWORD })).status).toBe(200);
  });
  it('allows five guesses at a code, even in parallel', async () => {
    const c = await api.person([], { verified: false });
    const mail = await api.db.mailboxMessage.findFirstOrThrow({ where: { to: c.email } });
    const code = /\d{6}/.exec(mail.body)![0];
    const wrong = code === '000000' ? '111111' : '000000';
    await Promise.all(
      Array.from({ length: 8 }, () => c.post('/auth/verify-otp', { email: c.email, code: wrong })),
    );
    expect((await c.post('/auth/verify-otp', { email: c.email, code })).status).toBe(400);
  });
  it('a password reset ends every session and never says whether an email exists', async () => {
    const c = await api.person();
    expect(
      (await c.post('/auth/send-otp', { email: 'nobody@test.local', purpose: 'RESET_PASSWORD' })).status,
    ).toBe(204);
    expect((await c.post('/auth/send-otp', { email: c.email, purpose: 'RESET_PASSWORD' })).status).toBe(204);
    const mail = await api.db.mailboxMessage.findFirstOrThrow({
      where: { to: c.email },
      orderBy: { createdAt: 'desc' },
    });
    expect(
      (
        await c.post('/auth/reset-password', {
          email: c.email,
          code: /\d{6}/.exec(mail.body)![0],
          password: 'another-long-password',
        })
      ).status,
    ).toBe(204);
    expect((await c.get('/auth/me')).body.user).toBeNull();
  });
  it('needs an adult who accepted the terms', async () => {
    const r = await new api.Client().post('/auth/register', {
      email: 'kid@test.local',
      password: PASSWORD,
      displayName: 'Kid',
      handle: 'kid1',
      isAdult: false,
      acceptTerms: true,
    });
    expect(r.status).toBe(422);
  });
  it('session cookies cannot be read by scripts', async () => {
    const c = await api.person();
    const r = await c.post('/auth/login', { email: c.email, password: PASSWORD });
    expect(r.headers.getSetCookie().find((x) => x.startsWith('ks_session'))).toMatch(
      /HttpOnly.*SameSite=Lax/i,
    );
  });
});

describe('who may do what', () => {
  it('refuses writes without the app header (cross-site forgery)', async () => {
    const c = await api.person();
    expect((await c.call('PATCH', '/me', { bio: 'x' }, {})).body.error.code).toBe('CSRF');
  });
  it('private routes need a login', async () => {
    const anon = new api.Client();
    for (const p of [
      '/me/notifications',
      '/memberships/me',
      '/payments/history',
      '/creator/ledger',
      '/videos',
      '/feed/saved',
    ])
      expect((await anon.get(p)).status, p).toBe(401);
  });
  it('staff routes check the exact role and the authenticator', async () => {
    const [viewer, moderator, finance, admin, noMfa] = await Promise.all([
      api.person(),
      api.staff('MODERATOR'),
      api.staff('FINANCE'),
      api.staff('ADMIN'),
      api.person(['ADMIN']),
    ]);
    const routes = { MODERATOR: '/admin/moderation', FINANCE: '/admin/payments', ADMIN: '/admin/users' };
    for (const p of Object.values(routes)) {
      expect((await viewer.get(p)).status).toBe(403);
      expect((await noMfa.get(p)).status).toBe(403);
    }
    expect((await noMfa.get('/admin/users')).body.error.code).toBe('MFA_REQUIRED');
    for (const [role, c] of [
      ['MODERATOR', moderator],
      ['FINANCE', finance],
      ['ADMIN', admin],
    ] as const)
      for (const [need, p] of Object.entries(routes))
        expect((await c.get(p)).status, `${role} on ${p}`).toBe(need === role ? 200 : 403);
  });
  it('an authenticator code works once', async () => {
    const c = await api.person(['ADMIN']);
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    await api.db.user.update({
      where: { id: c.id },
      data: { totpSecretEnc: encrypt(process.env.DATA_ENCRYPTION_KEY!, secret), totpEnabledAt: new Date() },
    });
    const code = totpAt(secret, Math.floor(Date.now() / 30_000));
    expect((await c.post('/auth/mfa/verify', { code })).status).toBe(204);
    expect((await c.post('/auth/mfa/verify', { code })).status).toBe(400);
  });
  it('one creator cannot touch another creator’s things', async () => {
    const [a, b] = await Promise.all([api.creator(), api.creator()]);
    const video = await api.publishedVideo(a.creatorId);
    for (const r of [
      await b.get(`/videos/${video}/status`),
      await b.patch(`/videos/${video}`, { caption: 'mine' }),
      await b.del(`/videos/${video}`),
      await b.post(`/videos/${video}/unpublish`),
      await b.patch(`/creators/me/plans/${a.planId}`, { active: false }),
    ])
      expect(r.status).toBe(404);
    expect((await api.db.video.findUniqueOrThrow({ where: { id: video } })).caption).toBe('A reel');
  });
  it('one person cannot open another person’s payment or membership', async () => {
    const [creator, fan, other] = await Promise.all([api.creator(), api.person(), api.person()]);
    const p = await api.subscribe(fan, creator.planId);
    expect((await other.get(`/payments/${p.id}`)).status).toBe(404);
    expect((await other.get(`/memberships/${p.membershipId}`)).status).toBe(404);
    expect((await other.post(`/memberships/${p.membershipId}/cancel`)).status).toBe(404);
    expect((await other.post(`/payments/mock/${p.id}`, { outcome: 'success' })).status).toBe(404);
  });
  it('subscriber lists never contain email addresses', async () => {
    const [creator, fan] = await Promise.all([api.creator(), api.person()]);
    await api.subscribe(fan, creator.planId);
    const r = await creator.get('/creators/me/subscribers');
    expect(r.body.items).toHaveLength(1);
    expect(JSON.stringify(r.body)).not.toContain('@test.local');
  });
  it('a suspended person is signed out everywhere', async () => {
    const [admin, c] = await Promise.all([api.staff('ADMIN'), api.person()]);
    expect(
      (await admin.post(`/admin/users/${c.id}/status`, { status: 'SUSPENDED', reason: 'Testing suspension' }))
        .status,
    ).toBe(204);
    expect((await c.get('/me/notifications')).status).toBe(401);
    expect((await c.post('/auth/login', { email: c.email, password: PASSWORD })).body.error.code).toBe(
      'SUSPENDED',
    );
  });
});

describe('watching', () => {
  it('premium needs a paid membership, and says so without leaking addresses', async () => {
    const [creator, fan] = await Promise.all([api.creator(), api.person()]);
    const id = await api.publishedVideo(creator.creatorId, 'PREMIUM');
    const feed = (await fan.get(`/feed/reels?creator=${creator.slug}`)).body.items[0];
    expect(feed.locked).toBe(true);
    expect(feed.posterUrl).toContain('/blur/');
    expect(JSON.stringify(feed)).not.toMatch(/m3u8|\/clear\/|videos\//);
    expect((await new api.Client().get(`/videos/${id}/playback`)).body.error.code).toBe('SIGN_IN_REQUIRED');
    expect((await fan.get(`/videos/${id}/playback`)).body.error.code).toBe('SUBSCRIPTION_REQUIRED');
    expect((await fan.put(`/videos/${id}/like`)).status).toBe(403);
    expect((await fan.get(`/videos/${id}/comments`)).status).toBe(403);

    const p = await api.subscribe(fan, creator.planId);
    const play = await fan.get(`/videos/${id}/playback`);
    expect(play.status).toBe(200);
    const manifest = `${api.origin}/api/v1/local-media/videos/${id}/1/master.m3u8`;
    const cookie = [...fan.cookies]
      .filter(([k]) => k !== 'ks_session')
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    expect((await fetch(manifest)).status).toBe(403);
    expect((await fetch(manifest, { headers: { cookie } })).status).toBe(200);

    await api.db.membership.update({
      where: { id: p.membershipId },
      data: { currentPeriodEnd: new Date(Date.now() - 2 * 86_400_000) },
    });
    expect((await fan.get(`/videos/${id}/playback`)).status).toBe(403);
  });
  it('unreviewed and rejected videos stay hidden from the public but not their owner', async () => {
    const [creator, fan] = await Promise.all([api.creator(), api.person()]);
    const id = await api.publishedVideo(creator.creatorId);
    for (const moderation of ['PENDING', 'REJECTED'] as const) {
      await api.db.video.update({ where: { id }, data: { moderation } });
      expect((await fan.get(`/videos/${id}/playback`)).status).toBe(404);
      expect((await fan.get(`/feed/reels?creator=${creator.slug}`)).body.items).toHaveLength(0);
      expect((await creator.get(`/videos/${id}/playback`)).status).toBe(200);
    }
  });
  it('pages through the feed without repeats or gaps', async () => {
    const creator = await api.creator();
    const same = new Date();
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push(await api.publishedVideo(creator.creatorId));
    await api.db.video.updateMany({ where: { id: { in: ids } }, data: { publishedAt: same } });
    const seen: string[] = [];
    let cursor = '';
    do {
      const r = await new api.Client().get(
        `/feed/reels?creator=${creator.slug}&limit=3${cursor && `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      seen.push(...r.body.items.map((x: { id: string }) => x.id));
      cursor = r.body.nextCursor ?? '';
    } while (cursor);
    expect(seen.toSorted()).toEqual(ids.toSorted());
  });
  it('likes count once per person, even when tapped together', async () => {
    const [creator, fan] = await Promise.all([api.creator(), api.person()]);
    const id = await api.publishedVideo(creator.creatorId);
    await Promise.all([
      fan.put(`/videos/${id}/like`),
      fan.put(`/videos/${id}/like`),
      fan.put(`/videos/${id}/like`),
    ]);
    expect((await api.db.video.findUniqueOrThrow({ where: { id } })).likeCount).toBe(1);
    await fan.del(`/videos/${id}/like`);
    await fan.del(`/videos/${id}/like`);
    expect((await api.db.video.findUniqueOrThrow({ where: { id } })).likeCount).toBe(0);
  });
});

describe('moderation', () => {
  it('report, removal, appeal and reinstatement leave a permanent record', async () => {
    const [creator, fan, mod] = await Promise.all([api.creator(), api.person(), api.staff('MODERATOR')]);
    const id = await api.publishedVideo(creator.creatorId);
    const body = { targetType: 'VIDEO', targetId: id, reason: 'Spam or scam' };
    const first = await fan.post('/reports', body);
    expect([first.status, (await fan.post('/reports', body)).status], JSON.stringify(first.body)).toEqual([
      204, 204,
    ]);
    const reports = await api.db.report.findMany({ where: { targetId: id } });
    expect(reports).toHaveLength(1);
    expect(
      (
        await mod.post(`/admin/moderation/reports/${reports[0]!.id}`, {
          decision: 'REMOVE_CONTENT',
          reason: 'Clearly spam content',
        })
      ).status,
    ).toBe(204);
    expect((await fan.get(`/videos/${id}/playback`)).status).toBe(404);
    expect(
      (await creator.post(`/videos/${id}/appeal`, { message: 'This is my own original work' })).status,
    ).toBe(204);
    const appeal = await api.db.appeal.findFirstOrThrow({ where: { videoId: id } });
    expect(
      (
        await mod.post(`/admin/moderation/appeals/${appeal.id}`, {
          decision: 'REINSTATE',
          reason: 'Reviewed again, it is fine',
        })
      ).status,
    ).toBe(204);
    expect((await fan.get(`/videos/${id}/playback`)).status).toBe(200);
    const actions = await api.db.moderationAction.findMany({ where: { targetId: id } });
    expect(actions).toHaveLength(2);
    await expect(api.db.moderationAction.delete({ where: { id: actions[0]!.id } })).rejects.toThrow();
  });
  it('changing an approved caption sends the video back for review', async () => {
    const creator = await api.creator();
    const id = await api.publishedVideo(creator.creatorId);
    await creator.patch(`/videos/${id}`, { caption: 'Something else' });
    expect((await api.db.video.findUniqueOrThrow({ where: { id } })).moderation).toBe('PENDING');
  });
  it('an unapproved creator cannot sell or publish', async () => {
    const [creator, fan] = await Promise.all([api.creator({ approved: false }), api.person()]);
    expect(
      (await fan.post('/memberships/checkout', { planId: creator.planId, idempotencyKey: randomUUID() }))
        .status,
    ).toBe(404);
    const id = await api.publishedVideo(creator.creatorId);
    expect((await fan.get(`/videos/${id}/playback`)).status).toBe(404);
  });
});
