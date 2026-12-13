import { test, expect } from '@playwright/test';
import {
  DEMO_ACK,
  enter,
  expectGuardedSignIn,
  home,
  prepareWelcome,
} from './helpers/welcome-helpers';
import { WELCOME_SECRETS } from './helpers/welcome-secrets';

test.beforeEach(async ({ page, baseURL }) => {
  await prepareWelcome(page, baseURL!, true);
});

test('guard, actual server action, signed cookie and corrected explicit retry', async ({
  page,
  context,
}) => {
  await expectGuardedSignIn(page, context, WELCOME_SECRETS.demo, WELCOME_SECRETS.demo);
});

for (const dismissed of [false, true]) {
  test(`Welcome acknowledgement ${dismissed ? 'suppresses' : 'preserves'} first Home introduction`, async ({
    page,
  }) => {
    await page.goto('/welcome');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (dismissed) {
      await page.getByTestId('demo-context-band').click();
      await expect(page.getByRole('dialog')).toHaveCount(1);
      await page.getByRole('button', { name: 'Start exploring', exact: true }).click();
      await expect(page.getByTestId('demo-context-band')).toBeFocused();
    }
    await enter(page);
    await home(page);
    if (dismissed) {
      await expect(page.getByRole('dialog')).toHaveCount(0);
      expect(await page.evaluate((key) => localStorage.getItem(key), DEMO_ACK)).toBe('true');
      await page.getByTestId('demo-context-band').click();
    }
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });
}

for (const [locale, device, width, height] of [
  ['en', 'phone', 390, 844],
  ['fr', 'short-phone', 320, 568],
  ['en', 'ipad', 820, 1180],
] as const) {
  test(`${locale} ${device} login, explanation and Home`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((language) => localStorage.setItem('locale', language), locale);
    await page.goto('/');
    await expect(
      page.getByRole('heading', { level: 1, name: "What's for Supper?", exact: true })
    ).toBeVisible();
    await page.goto('/welcome');
    await expect(page.getByTestId('welcome-title')).toHaveText("What's for Supper?");
    await expect(page.getByTestId('passphrase-input')).toHaveValue(WELCOME_SECRETS.demo);
    const helper =
      locale === 'en'
        ? 'The demo passphrase is filled in for you. Tap Enter to explore.'
        : 'Le mot de passe de la démo est déjà rempli pour vous. Appuyez sur Entrer pour explorer.';
    await expect(page.getByTestId('passphrase-input')).toHaveAccessibleDescription(helper);
    const band = page.getByTestId('demo-context-band');
    expect((await band.boundingBox())!.height).toBeGreaterThanOrEqual(32);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await band.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAccessibleName(
      locale === 'en' ? 'Demo · What to know' : 'Démo · À savoir'
    );
    await page.keyboard.press('Escape');
    await expect(band).toBeFocused();
    await expect(page).toHaveURL(/\/welcome$/);
    await enter(page);
    await home(page);
    await expect(dialog).toHaveCount(0);
    await expect(band).toHaveCount(1);
  });
}

test('compact band and dialog retain native keyboard controls, contrast and large-text reachability', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/welcome');
  const band = page.getByTestId('demo-context-band');
  const strip = page.getByTestId('demo-context-strip');
  async function contrast() {
    return strip.evaluate((node) => {
      const rgb = (value: string) => (value.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const l = (values: number[]) =>
        values
          .map((v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          })
          .reduce((sum, c, i) => sum + c * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
      const style = getComputedStyle(node),
        a = l(rgb(style.color)),
        b = l(rgb(style.backgroundColor));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
  }
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await band.hover();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await page.mouse.down();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await page.mouse.up();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const start = dialog.getByRole('button', { name: 'Start exploring', exact: true });
  await page.keyboard.press('Shift+Tab');
  await expect(start).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  expect((await close.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(band).toBeFocused();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  await band.click();
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await start.click();
  await expect(band).toBeFocused();
});
