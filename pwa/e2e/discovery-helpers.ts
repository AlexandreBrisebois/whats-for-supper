import type { Page } from '@playwright/test';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

export const MOCK_STACK = [
  builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Mock Gourmet Discovery' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Mock Comfort Classic' }),
];

export const ORDERED_SIX_RECIPE_STACK = [
  builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Oldest ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Second ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_GNOCCHI, name: 'Third ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Fourth ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Fifth ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Recently cooked recipe' }),
];

export async function setupDiscoveryFlowRoutes(page: Page): Promise<{
  discoveryRequests: Array<{ mealType: string | null; hasCategory: boolean }>;
}> {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  const discoveryRequests: Array<{ mealType: string | null; hasCategory: boolean }> = [];

  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);

  await setupCommonRoutes(page);

  await page.route(
    (url) => url.pathname.endsWith('/api/discovery'),
    async (route) => {
      const requestUrl = new URL(route.request().url());
      discoveryRequests.push({
        mealType: requestUrl.searchParams.get('mealType'),
        hasCategory: requestUrl.searchParams.has('category'),
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: MOCK_STACK }),
      });
    }
  );

  await page.route(
    (url) => url.pathname.includes('/api/discovery/') && url.pathname.endsWith('/vote'),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true }),
      });
    }
  );

  return { discoveryRequests };
}
