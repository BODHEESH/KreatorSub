import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { active, expectPlaying, login } from './helpers.js';

async function signUp(page: Page, name: string) {
  const handle = `${name.toLowerCase()}${Date.now().toString(36)}`;
  const email = `${handle}@test.local`;
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Username').fill(handle);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('a-long-test-password');
  await page.getByLabel(/18 or older/).check();
  await page.getByLabel(/I accept/).check();
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL(/\/settings/);
  const mail = (await (await page.request.get('/api/v1/dev/mailbox')).json()) as {
    to: string;
    body: string;
  }[];
  await page.getByLabel('Code').fill(/\d{6}/.exec(mail.find((m) => m.to === email)!.body)![0]);
  await page.getByRole('button', { name: 'Confirm email' }).click();
  await expect(page.getByRole('heading', { name: 'Confirm your email' })).toHaveCount(0);
  return handle;
}

test('a new creator earns from a new fan, start to finish', async ({ browser }) => {
  test.setTimeout(180_000);
  mkdirSync('.data/e2e-files', { recursive: true });
  const file = '.data/e2e-files/premium.mp4';
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=540x960:rate=24:duration=11',
    '-f',
    'lavfi',
    '-i',
    'sine=duration=11',
    '-metadata',
    `comment=${Date.now()}`,
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-y',
    file,
  ]);
  const open = async () => (await browser.newContext()).newPage();
  const [creator, fan, admin] = await Promise.all([open(), open(), open()]);

  const slug = await signUp(creator, 'Tara');
  await creator.goto('/create');
  await creator.getByLabel(/creator agreement/).check();
  await creator.getByRole('button', { name: 'Apply' }).click();
  await creator.waitForURL('**/studio');
  await creator.goto('/studio/plans');
  await creator.getByLabel('Name', { exact: true }).fill('Front row');
  await creator.getByLabel(/Price a month/).fill('149');
  await creator.getByRole('button', { name: 'Add membership' }).click();
  await expect(creator.getByText('Front row')).toBeVisible();

  await login(admin, 'admin@demo.local', '/admin/creators');
  const row = admin.locator('li, tr').filter({ hasText: slug }).first();
  await row.getByRole('button', { name: 'Approve', exact: true }).click();
  const reason = admin.getByRole('dialog').getByRole('textbox').first();
  await reason.fill('Checked for the test');
  await admin.getByRole('dialog').getByRole('button').last().click();
  await expect(admin.getByRole('dialog')).toHaveCount(0);

  await creator.goto('/studio/upload');
  await creator.locator('input[type=file]').setInputFiles(file);
  await creator.getByPlaceholder('Write a caption').fill('Only for the front row');
  await creator.getByLabel('Who can watch').selectOption('PREMIUM');
  await creator.getByRole('button', { name: 'Upload video' }).click();
  await expect(creator.getByText('Uploaded. We are processing it now.')).toBeVisible({ timeout: 30_000 });
  type Mine = { items: { id: string; state: string }[] };
  const mine = async () => ((await (await creator.request.get('/api/v1/videos')).json()) as Mine).items[0]!;
  await expect.poll(async () => (await mine()).state, { timeout: 60_000 }).toBe('PUBLISHED');
  const id = (await mine()).id;

  await admin.goto('/admin/moderation');
  const card = admin
    .locator('li')
    .filter({ hasText: 'Only for the front row' })
    .filter({ hasText: slug })
    .last();
  await card.getByRole('button', { name: 'Approve', exact: true }).click();
  await admin.getByRole('dialog').getByRole('textbox').first().fill('Fine to show');
  await admin.getByRole('dialog').getByRole('button').last().click();
  await expect(admin.getByRole('dialog')).toHaveCount(0);

  await signUp(fan, 'Noor');
  await fan.goto(`/reels/${id}`);
  await expect(
    active(fan)
      .getByText(/subscribers/)
      .first(),
  ).toBeVisible();
  await active(fan)
    .getByRole('button', { name: /^Subscribe from/ })
    .click();
  await fan
    .getByRole('dialog')
    .getByRole('button', { name: /Subscribe/ })
    .last()
    .click();
  await fan.waitForURL(/\/checkout\//);
  await fan.getByRole('button', { name: 'Approve test payment' }).click();
  await expect(fan.getByRole('heading', { name: /You are subscribed/ })).toBeVisible();
  await fan.goto(`/reels/${id}`);
  await expectPlaying(fan);

  await creator.goto('/studio/earnings');
  await expect(creator.getByText('₹126.65').first()).toBeVisible();
});
