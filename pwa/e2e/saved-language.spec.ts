import { test, expect } from './fixtures';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';

for (const route of ['/welcome', '/profile']) {
  test(`${route} loads in the saved language without a hydration error`, async ({
    page,
    baseURL,
  }) => {
    await setupCommonRoutes(page);
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! }]);
    if (route === '/profile') {
      await page.goto(route);
      await page.getByTestId('locale-btn-fr').click();
    } else {
      await page.addInitScript(() => localStorage.setItem('locale', 'fr'));
      await page.goto(route);
    }
    await expect
      .poll(async () => (await page.context().cookies()).find((c) => c.name === 'locale')?.value)
      .toBe('fr');

    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.reload({ waitUntil: 'networkidle' });

    await expect(page.locator('body')).toContainText(route === '/welcome' ? 'Entrez' : 'Langue');
    expect(errors).toEqual([]);
  });
}
