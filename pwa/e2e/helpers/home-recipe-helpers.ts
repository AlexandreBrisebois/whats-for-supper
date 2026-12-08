import { expect, type Page } from '../fixtures';
import type { ScheduleDays } from '../../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  planHeadlineRecipe,
  mockSupperServings,
  mockSseWithConnectedSchedule,
  setupCommonRoutes,
} from '../mock-api';

export async function setupHomeRecipeBeforeEach(page: Page) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);

  await setupCommonRoutes(page);
}

// Synthetic Home schedules and dated projection reads share one stateful owner.
export async function setupHomeProjection(
  page: Page,
  schedule: ReturnType<typeof builders.scheduleDays>
) {
  for (const day of schedule.days)
    if (planHeadlineRecipe(day.plan)) day.occurrenceId ??= MOCK_IDS.SUPPER_OCCURRENCE;
  await mockSupperServings(page, () => schedule, {
    readFamilyCount: () => 4,
    readRecipe: (id) =>
      builders.recipe({
        id,
        ingredients: schedule.days.find((day) => planHeadlineRecipe(day.plan)?.id === id)
          ? (planHeadlineRecipe(
              schedule.days.find((day) => planHeadlineRecipe(day.plan)?.id === id)!.plan
            )?.ingredients ?? [])
          : [],
      }),
  });
}

/** Use the existing browser schedule/SSE seams, leaving Home SSR reconciliation intact. */
export async function prepareAdaptiveTonight(page: Page, name: string) {
  const source = `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`;
  await page.route(
    (url) => url.pathname.endsWith('/hero'),
    (route) => route.fulfill({ path: 'e2e/fixtures/cookbook-light.jpg', contentType: 'image/jpeg' })
  );
  const schedule = builders.scheduleDays();
  schedule.days.find((day) => day.date === toDateStr(currentMonday()))!.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name,
      image: source,
      totalTime: 'PT25M',
      ingredients: ['Salmon', 'Green beans'],
    }),
    status: 0,
  });
  await setupHomeProjection(page, schedule);
  await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
  await page.route(
    (url) => url.pathname.endsWith('/api/schedule'),
    async (route) => {
      if (route.request().method() === 'GET') await route.fulfill({ json: { data: schedule } });
      else await route.fallback();
    }
  );
  // Closed/unowned session is the ordinary settled fixture, without intervening notices.
  await page.route('**/api/discovery/session', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            data: {
              incarnationId: MOCK_IDS.MEMBER_TEST,
              revision: 1,
              roundId: null,
              weekStartDate: null,
              phase: 'unowned',
              requiredSlots: null,
              coveredSlots: null,
              candidateCount: null,
              smartDefaults: null,
            },
          },
        })
      : route.fallback()
  );
  await page.goto('/home');
  const card = page.getByTestId('tonight-menu-card');
  await expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      card.locator('img').evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)
    )
    .toBe(true);
}
