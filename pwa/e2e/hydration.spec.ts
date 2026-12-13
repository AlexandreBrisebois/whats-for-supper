import { test, expect } from './fixtures';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';

const routes = [
  '/welcome',
  '/onboarding',
  '/invite',
  '/home',
  '/planner',
  '/recipes',
  '/discovery',
  '/capture',
  '/profile',
  '/profile/settings',
  '/browse-all-stack',
];

test.use({ viewport: { width: 1280, height: 800 } });

for (const locale of ['en', 'fr']) {
  for (const route of routes) {
    test(`${route} loads in ${locale} for a signed-in member without a page error`, async ({
      page,
      baseURL,
    }) => {
      await setupCommonRoutes(page);
      await page.context().addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! },
        { name: 'locale', value: locale, url: baseURL! },
      ]);
      await page.addInitScript((value) => window.localStorage.setItem('locale', value), locale);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));

      await page.goto(route, { waitUntil: 'networkidle' });

      expect(errors).toEqual([]);
    });
  }
}
