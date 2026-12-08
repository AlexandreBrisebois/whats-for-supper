import { MOCK_IDS, setupCommonRoutes } from '../mock-api';

export async function prepareNavigationMember(
  page: import('@playwright/test').Page,
  calendar?: Parameters<typeof setupCommonRoutes>[1]
) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await setupCommonRoutes(page, calendar);
}
