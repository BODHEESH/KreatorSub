import { expect, type Page } from '@playwright/test';

export const DEMO_PASSWORD = 'kreator-demo-2026';
export async function login(page: Page, email: string, next = '/') {
  await page.goto(`/login?next=${encodeURIComponent(next)}`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.waitForURL((u) => u.pathname === next);
}
export const active = (page: Page) => page.locator('article[data-active=true]');
export async function expectPlaying(page: Page) {
  const video = active(page).locator('video');
  await expect(active(page)).toHaveAttribute('data-state', 'ready', { timeout: 15_000 });
  await expect
    .poll(
      () => video.evaluate((v: HTMLVideoElement) => v.currentTime > 0.3 && !v.paused && v.videoWidth > 0),
      { timeout: 15_000 },
    )
    .toBe(true);
}

/** Opens the feed on a public reel. Other tests may have just put a premium one at the top. */
export async function openPlayable(page: Page) {
  const feed = (await (await page.request.get('/api/v1/feed/reels?limit=20')).json()) as {
    items: { id: string; locked: boolean; premium: boolean }[];
  };
  await page.goto(`/reels/${feed.items.find((r) => !r.premium)!.id}`);
}
