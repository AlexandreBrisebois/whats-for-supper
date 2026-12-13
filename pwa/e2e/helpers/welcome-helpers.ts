import { expect, type BrowserContext, type Page } from '@playwright/test';
import { setupCommonRoutes, MOCK_IDS } from '../mock-api';
import { validateSecretToken } from '../../src/lib/auth-utils';

export const DEMO_ACK = 'wfs:mode-info:demo:dismissed';

export async function prepareWelcome(page: Page, baseURL: string, demoMode: boolean) {
  const origin = new URL(baseURL).origin;
  if (!['127.0.0.1', 'localhost'].includes(new URL(origin).hostname))
    throw new Error('Loopback only');
  await page.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.fallback() : route.abort();
  });
  await setupCommonRoutes(page, undefined, { demoMode });
}

export async function enter(page: Page, typed?: string) {
  if (typed) await page.getByTestId('passphrase-input').fill(typed);
  await page.getByTestId('welcome-enter-btn').click();
  await expect(page).toHaveURL(/\/onboarding$/);
}

export async function home(page: Page) {
  await page.getByTestId(`family-member-${MOCK_IDS.MEMBER_ALEX}`).click();
  await expect(page).toHaveURL(/\/home$/);
}

export async function expectGuardedSignIn(
  page: Page,
  context: BrowserContext,
  secret: string,
  prefilled: string
) {
  await page.route('**/api/health', (route) => route.abort());
  await page.goto('/welcome');
  await expect(page.getByTestId('passphrase-input')).toHaveValue(prefilled);
  expect((await context.cookies()).some((c) => c.name === 'h_access')).toBe(false);
  await page.getByTestId('passphrase-input').fill('synthetic-wrong-passphrase');
  await page.getByTestId('welcome-enter-btn').click();
  await expect(page.getByTestId('auth-error')).toBeVisible();
  await expect(page.getByTestId('passphrase-input')).toHaveValue('synthetic-wrong-passphrase');
  await page.getByTestId('passphrase-input').fill('');
  await expect(page.getByTestId('welcome-enter-btn')).toBeDisabled();
  await page.getByTestId('passphrase-input').fill(secret);
  await expect(page.getByTestId('welcome-helper')).toHaveText(
    "Enter your family's passphrase to continue"
  );
  await page.getByTestId('welcome-enter-btn').click();
  await expect(page).toHaveURL(/\/onboarding$/);
  const cookie = (await context.cookies()).find((c) => c.name === 'h_access')!;
  expect(cookie.httpOnly).toBe(true);
  expect(await validateSecretToken(cookie.value, secret)).toBe(true);
}
