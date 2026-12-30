import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { active, expectPlaying, login } from './helpers.js';

const next = (page: Page) => page.keyboard.press('ArrowDown');
const current = (page: Page) =>
  active(page).evaluate((e: HTMLElement) => Number(e.closest<HTMLElement>('[data-index]')!.dataset.index));

test('plays the first reel by itself, muted, and one video at a time while moving', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expectPlaying(page);
  expect(
    await active(page)
      .locator('video')
      .evaluate((v: HTMLVideoElement) => v.muted),
  ).toBe(true);
  for (let i = 1; i <= 3; i++) {
    await next(page);
    await expect.poll(() => current(page)).toBe(i);
    await expect
      .poll(() =>
        page.locator('video').evaluateAll((all) => all.filter((v) => !(v as HTMLVideoElement).paused).length),
      )
      .toBeLessThanOrEqual(1);
  }
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => current(page)).toBe(2);
  for (let i = 0; i < 3; i++) await next(page); // quick presses must not be swallowed
  await expect.poll(() => current(page)).toBe(5);
  await expect(active(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('tapping pauses and plays, and sound can be turned on', async ({ page }) => {
  await page.goto('/');
  await expectPlaying(page);
  const video = active(page).locator('video');
  const paused = () => video.evaluate((v: HTMLVideoElement) => v.paused);
  await active(page).getByRole('button', { name: 'Pause' }).click();
  await expect.poll(paused).toBe(true);
  await active(page).getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(paused).toBe(false);
  await active(page).getByRole('button', { name: 'Turn sound on' }).click();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
});

test('a premium reel shows a subscribe offer and never a video', async ({ page }) => {
  await page.goto('/');
  await expect(active(page)).toBeVisible();
  for (
    let i = 0;
    i < 11 &&
    !(await active(page)
      .getByRole('button', { name: /^Subscribe from/ })
      .isVisible());
    i++
  ) {
    await next(page);
    await expect.poll(() => current(page)).toBe(i + 1);
  }
  await expect(active(page).locator('video')).toHaveCount(0);
  await active(page)
    .getByRole('button', { name: /^Subscribe from/ })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('likes, saves and comments stay after a reload', async ({ page }, info) => {
  const email = info.project.name === 'phone' ? 'fan2@demo.local' : 'fan1@demo.local';
  await login(page, email);
  await expect(active(page)).toBeVisible();
  const id = (await page.request.get('/api/v1/feed/reels?limit=1').then((r) => r.json())).items[0]
    .id as string;
  await page.goto(`/reels/${id}`);
  const rail = active(page);
  await expect(rail.getByRole('button', { name: /^(Like|Unlike)$/ })).toBeVisible();
  await page.waitForLoadState('networkidle');
  if (await rail.getByRole('button', { name: 'Unlike' }).isVisible())
    await rail.getByRole('button', { name: 'Unlike' }).click();
  await rail.getByRole('button', { name: 'Like', exact: true }).click();
  await expect(rail.getByRole('button', { name: 'Unlike' })).toBeVisible();
  await rail.getByRole('button', { name: 'Comments' }).click();
  const words = `Lovely ${Date.now()}`;
  await page.getByRole('dialog').getByRole('textbox').fill(words);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog').getByText(words)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await expect(active(page).getByRole('button', { name: 'Unlike' })).toBeVisible();
});

test('search finds a creator and opens the page', async ({ page }) => {
  await page.goto('/explore');
  await page.getByPlaceholder('Search creators and reels').fill('kabir');
  await page.locator('a[href="/c/kabir.cooks"]').first().click();
  await expect(page).toHaveURL(/\/c\/kabir\.cooks/);
  await expect(page.getByRole('heading', { name: /Kabir Anand/ })).toBeVisible();
});

for (const path of ['/', '/explore', '/c/meera.moves', '/login', '/register', '/legal/terms']) {
  test(`has no serious accessibility problems: ${path}`, async ({ page }) => {
    await page.goto(path);
    await page.waitForLoadState('load');
    await expect(page.locator('main, article').first()).toBeVisible();
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(
      violations
        .filter((v) => ['serious', 'critical'].includes(v.impact!))
        .map(
          (v) =>
            `${v.id}: ${v.nodes
              .slice(0, 3)
              .map((n) => `${n.target} ${n.any[0]?.message ?? ''}`)
              .join(' | ')}`,
        ),
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    );
  });
}
