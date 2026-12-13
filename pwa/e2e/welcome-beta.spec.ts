import { test, expect } from '@playwright/test';
import { setupCommonRoutes, MOCK_IDS, builders } from './mock-api';
import { DEMO_ACK, enter, home, prepareWelcome } from './helpers/welcome-helpers';
import { WELCOME_SECRETS } from './helpers/welcome-secrets';

const betaAck = 'wfs:mode-info:beta:dismissed';

test.beforeEach(async ({ page, context, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await context.route(/^https?:\/\//, (route) =>
    new URL(route.request().url()).origin === origin ? route.fallback() : route.abort()
  );
  await prepareWelcome(page, baseURL!, false);
  await page.emulateMedia({ reducedMotion: 'reduce' });
});

for (const [locale, device, width, height] of [
  ['en', 'iphone-portrait', 390, 844],
  ['fr', 'ipad-portrait', 820, 1180],
  ['en', 'ipad-landscape', 1180, 820],
] as const) {
  test(`${locale} ${device}: Beta login, dialog and Home`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((language) => localStorage.setItem('locale', language), locale);
    await page.route('**/api/family', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                builders.familyMember({ name: 'Alex', preferredLanguage: locale }),
                builders.familyMember({
                  id: MOCK_IDS.MEMBER_JORDAN,
                  name: 'Jordan',
                  preferredLanguage: locale,
                }),
              ],
            }),
          })
        : route.fallback()
    );
    await page.goto('/welcome');
    const title =
      locale === 'en' ? 'Beta · Better with your ideas' : 'Bêta · Meilleure grâce à vos idées';
    const start = locale === 'en' ? 'Start exploring' : 'Commencer à explorer';
    const band = page.getByTestId('beta-context-band');
    const input = page.getByTestId('passphrase-input');
    await expect(input).toHaveValue('');
    await expect(page.getByTestId('welcome-title')).toHaveText("What's for Supper?");
    await expect(page.getByTestId('identity-hint')).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(band).toHaveText(title);
    expect((await band.boundingBox())!.height).toBeGreaterThanOrEqual(32);
    await input.fill('preserved family draft');
    await band.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAccessibleName(title);
    await expect(dialog.getByRole('heading')).toBeFocused();
    const link = dialog.getByRole('link', {
      name: locale === 'en' ? 'Share feedback on GitHub' : 'Donner votre avis sur GitHub',
    });
    await expect(link).toHaveAttribute(
      'href',
      'https://github.com/AlexandreBrisebois/whats-for-supper/issues'
    );
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noreferrer');
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await dialog.getByRole('button', { name: start, exact: true }).click();
    await expect(input).toHaveValue('preserved family draft');
    await expect(band).toBeFocused();
    await enter(page, WELCOME_SECRETS.beta);
    await home(page);
    await expect(dialog).toHaveCount(0);
    await expect(band).toHaveCount(1);
    await expect(band).toHaveText(title);
    expect(await page.evaluate((key) => localStorage.getItem(key), betaAck)).toBe('true');
    expect(await page.evaluate((key) => localStorage.getItem(key), DEMO_ACK)).toBeNull();
  });
}

test('typing and onboarding leave the first Home introduction eligible; dismissal survives reload', async ({
  page,
}) => {
  await page.goto('/welcome');
  await page.getByTestId('passphrase-input').fill('some typing');
  await page.getByTestId('passphrase-input').fill('');
  await enter(page, WELCOME_SECRETS.beta);
  await home(page);
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Beta · Better with your ideas');
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('beta-context-band').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('runtime Demo takes precedence in the app while Welcome uses installation identity', async ({
  page,
}) => {
  await setupCommonRoutes(page, undefined, { demoMode: true });
  await page.goto('/welcome');
  await expect(page.getByTestId('beta-context-band')).toBeVisible();
  await enter(page, WELCOME_SECRETS.beta);
  await home(page);
  await expect(page.getByTestId('beta-context-band')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveAccessibleName('Demo · What to know');
  await expect(page.getByRole('note', { name: 'Demo', exact: true })).toHaveAccessibleDescription(
    'Beta release channel'
  );
  await page.keyboard.press('Escape');
  expect(await page.evaluate((key) => localStorage.getItem(key), DEMO_ACK)).toBe('true');
  expect(await page.evaluate((key) => localStorage.getItem(key), betaAck)).toBeNull();
});

test('Welcome dismissal shares memory with Home when Beta storage reads and writes fail', async ({
  page,
}) => {
  await page.addInitScript((key) => {
    const get = Storage.prototype.getItem,
      set = Storage.prototype.setItem;
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new Error('denied');
      return get.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new Error('denied');
      set.call(this, name, value);
    };
  }, betaAck);
  await page.goto('/welcome');
  await page.getByTestId('beta-context-band').click();
  await page.keyboard.press('Escape');
  await enter(page, WELCOME_SECRETS.beta);
  await home(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('beta-context-band').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('feedback activation is optional and leaves the explanation and input intact', async ({
  page,
}) => {
  await page.goto('/welcome');
  await page.getByTestId('passphrase-input').fill('kept input');
  await page.getByTestId('beta-context-band').click();
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('link', { name: 'Share feedback on GitHub' }).click(),
  ]);
  await popup.close();
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), betaAck)).toBeNull();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('passphrase-input')).toHaveValue('kept input');
});

test('short phone large text, modal keyboard order, reachable actions and measured contrast', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/welcome');
  const band = page.getByTestId('beta-context-band'),
    strip = page.getByTestId('beta-context-strip');
  const contrast = () =>
    strip.evaluate((node) => {
      const rgb = (s: string) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const lum = (v: number[]) =>
        v
          .map((x) => {
            const c = x / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          })
          .reduce((a, x, i) => a + x * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
      const s = getComputedStyle(node),
        a = lum(rgb(s.color)),
        b = lum(rgb(s.backgroundColor));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await band.hover();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await page.mouse.down();
  expect(await contrast()).toBeGreaterThanOrEqual(4.5);
  await page.mouse.up();
  const dialog = page.getByRole('dialog'),
    start = dialog.getByRole('button', { name: 'Start exploring' }),
    close = dialog.getByRole('button', { name: 'Close', exact: true });
  await page.keyboard.press('Shift+Tab');
  await expect(start).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('link')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(band).toBeFocused();
  await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
  await band.click();
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await start.click();
});
