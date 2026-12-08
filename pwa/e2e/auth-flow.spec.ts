import { test, expect } from './fixtures';
import { generateSecretToken } from './auth-utils';
import { setMemberCookie } from './helpers/auth';
import { MOCK_IDS, setupCommonRoutes } from './mock-api';

test.describe('Auth Flow', () => {
  test.beforeEach(async ({ page }) => {
    // Ensure we start fresh for each test
    await page.context().clearCookies();
  });

  test('unauthenticated user is redirected to /welcome', async ({ page }) => {
    await page.goto('/');
    // Use a regex to allow for potential trailing slashes or query params
    await expect(page).toHaveURL(/\/welcome/);
  });

  test('user can log in with passphrase', async ({ page }) => {
    await page.goto('/welcome');

    const secret = process.env.HEARTH_SECRET || 'Paris-Montreal';
    const input = page.getByTestId('passphrase-input');
    await expect(input).toBeVisible();
    await input.fill(secret);

    const enterBtn = page.getByTestId('welcome-enter-btn');
    await enterBtn.click();

    // Should redirect to onboarding
    await expect(page).toHaveURL(/\/onboarding/);
  });

  test('magic invite link works and redirects to home', async ({ page }) => {
    const secret = process.env.HEARTH_SECRET || 'Paris-Montreal';
    const token = await generateSecretToken(secret);
    const memberId = '550e8400-e29b-41d4-a716-446655440001';

    await page.goto(`/invite?secret=${token}&memberId=${memberId}`);

    // Should set cookie and redirect to home
    await expect(page).toHaveURL(/\/home/);
  });

  test('magic voting link redirects to discovery', async ({ page }) => {
    const secret = process.env.HEARTH_SECRET || 'Paris-Montreal';
    const token = await generateSecretToken(secret);

    await page.goto(`/invite?secret=${token}&redirect=/discovery`);

    await expect(page).toHaveURL(/\/discovery/);
  });
});

test.describe('Identity Persistence', () => {
  test.beforeEach(async ({ page }) => {
    await setupCommonRoutes(page);
    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
  });

  test('family member selection persists when navigating Home -> Profile -> Settings', async ({
    page,
  }) => {
    await page.goto('/profile');
    await expect(page.getByTestId('selected-member-name')).toContainText('Alex');

    await page.getByTestId('nav-item-home').click();
    await expect(page).toHaveURL(/\/home/);

    await page.getByTestId('nav-item-profile').click();
    await expect(page).toHaveURL(/\/profile/);

    await expect(page.getByTestId('selected-member-name')).toContainText('Alex');

    await page.getByTestId('settings-btn').click();
    await expect(page).toHaveURL(/\/profile\/settings/);

    const alexInList = page.getByTestId(`family-member-${MOCK_IDS.MEMBER_ALEX}`);
    await expect(alexInList).toBeVisible();
  });

  test('client-side navigation preserves family list even if server-side fetch fails', async ({
    page,
  }) => {
    await page.goto('/profile');
    await expect(page.getByTestId('selected-member-name')).toContainText('Alex');

    await page.route('**/api/family', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Internal Server Error' }),
      })
    );

    await page.getByTestId('nav-item-home').click();
    await expect(page).toHaveURL(/\/home/);

    await page.getByTestId('nav-item-profile').click();

    await expect(page.getByTestId('selected-member-name')).toContainText('Alex');
  });
});
