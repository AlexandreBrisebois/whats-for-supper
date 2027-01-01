import { test, expect } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import { builders, MOCK_IDS, setupCommonRoutes } from './mock-api';

test.use({ timezoneId: 'Asia/Tokyo' });

test('Tonight uses Toronto Sunday in a Tokyo browser and pins assignment', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-12T01:30:00Z'));
  const calendar = {
    timeZone: 'America/Toronto',
    capturedAtUtc: '2026-10-12T01:30:00Z',
    today: '2026-10-11',
    currentWeekStartDate: '2026-10-05',
    referenceWeekStartDate: '2026-10-05',
    nextDayAtUtc: '2026-10-12T04:00:00Z',
  };
  await setupCommonRoutes(page, calendar, { sseMode: 'connected-once' });
  let assignedId: string | null = null;
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        json: {
          data: {
            weekOffset: 0,
            weekStartDate: '2026-10-05',
            calendar,
            locked: false,
            status: 0,
            days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day, index) => ({
              day,
              date: `2026-10-${String(5 + index).padStart(2, '0')}`,
              status: 0,
              recipe:
                index === 6 && assignedId ? builders.scheduleRecipe({ id: assignedId }) : null,
            })),
          },
        },
      });
    }
  );
  await page.route('**/api/recipes/search', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as {
      filters?: { readyToReviewOnly?: boolean };
    } | null;
    if (body?.filters?.readyToReviewOnly) {
      return route.fulfill({
        json: {
          data: {
            results: [],
            appliedFilters: { readyToReviewOnly: true },
            searchMode: 'explicit',
            nextCursor: null,
            resultPath: 'browse',
          },
        },
      });
    }
    expect(body).toMatchObject({ dayIndex: 6, weekOffset: 0 });
    await route.fulfill({
      json: {
        data: {
          results: [
            {
              ...builders.recipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Sunday Chicken' }),
              reasons: [],
            },
          ],
          appliedFilters: {},
          searchMode: 'discovery',
          nextCursor: null,
          resultPath: 'browse',
        },
      },
    });
  });
  await page.route(
    (url) => url.pathname === '/api/schedule/assign',
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      assignedId = route.request().postDataJSON().recipeId;
      await route.fulfill({ json: { data: { message: 'Recipe assigned' } } });
    }
  );
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
  await page.goto('/home');
  await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
  await page.getByTestId('discover-btn').click();
  await expect(page).toHaveURL(
    /\/recipes\?focus=search&addToDay=6&weekOffset=0&referenceWeekStartDate=2026-10-05/
  );
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  await page.getByTestId('recipe-search-input').fill('chicken');
  await page.getByTestId('recipe-search-input').press('Enter');
  await expect(page.getByTestId('stack-card-front')).toContainText('Sunday Chicken');
  await page.getByTestId('stack-card-front').click();
  const assignment = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/assign'
  );
  await page.getByTestId('action-add-to-day').click();
  const request = await assignment;
  expect(request.postDataJSON()).toMatchObject({
    weekOffset: 0,
    dayIndex: 6,
    recipeId: MOCK_IDS.RECIPE_CHICKEN,
  });
  expect(new URL(request.url()).searchParams.get('referenceWeekStartDate')).toBe('2026-10-05');
  await expect(page).toHaveURL(
    /\/planner\?(?:success=1&)?dayIndex=6&weekOffset=0&referenceWeekStartDate=2026-10-05/
  );
});

test('Sunday day chooser preserves deployment next Monday in Search', async ({ page, baseURL }) => {
  await page.clock.setFixedTime(new Date('2026-10-12T01:30:00Z'));
  await setupCommonRoutes(page, undefined, { sseMode: 'connected-once' });
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX, { baseUrl: baseURL });
  const calendar = builders.deploymentCalendar({
    timeZone: 'America/Toronto',
    capturedAtUtc: '2026-10-12T01:30:00Z',
    today: '2026-10-11',
    currentWeekStartDate: '2026-10-05',
    referenceWeekStartDate: '2026-10-05',
    nextDayAtUtc: '2026-10-12T04:00:00Z',
  });
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      await route.fulfill({
        json: {
          data: builders.scheduleDays(
            Number(new URL(route.request().url()).searchParams.get('weekOffset') ?? 0),
            calendar
          ),
        },
      });
    }
  );
  await page.route('**/api/recipes/search', async (route) => {
    await route.fulfill({
      json: {
        data: {
          results: [builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Sunday Lasagna' })],
          appliedFilters: {},
          searchMode: 'explicit',
          resultPath: 'lexical-only',
        },
      },
    });
  });
  await page.goto('/recipes?focus=search');
  await page.getByTestId('recipe-search-input').fill('lasagna');
  await page.getByTestId('recipe-search-input').press('Enter');
  await page.getByTestId('stack-card-front').click();
  await expect(page.getByTestId('action-add-to-day')).toContainText('October 11');
  await page.getByTestId('action-change-day').click();
  await page.getByTestId('planning-week-next').click();
  await expect(page.getByTestId('planning-day-0')).toContainText('October 12');
  await page.getByTestId('planning-day-0').click();
  await expect(page.getByTestId('action-add-to-day')).toContainText('October 12');
  await expect(page.getByTestId('action-add-to-day')).toBeEnabled();
  const assignment = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/assign'
  );
  await page.getByTestId('action-add-to-day').click();
  const request = await assignment;
  expect(request.postDataJSON()).toMatchObject({
    weekOffset: 1,
    dayIndex: 0,
    recipeId: MOCK_IDS.RECIPE_LASAGNA,
  });
  expect(new URL(request.url()).searchParams.get('referenceWeekStartDate')).toBe('2026-10-05');
});

test('order_in submission uses deployment Sunday in Tokyo', async ({ page, baseURL }) => {
  await page.clock.setFixedTime(new Date('2026-10-12T01:30:00Z'));
  await setupCommonRoutes(page, undefined, { sseMode: 'connected-once' });
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX, { baseUrl: baseURL });
  const calendar = builders.deploymentCalendar({
    timeZone: 'America/Toronto',
    today: '2026-10-11',
    capturedAtUtc: '2026-10-12T01:30:00Z',
    currentWeekStartDate: '2026-10-05',
    referenceWeekStartDate: '2026-10-05',
    nextDayAtUtc: '2026-10-12T04:00:00Z',
  });
  let status = 0;
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      const schedule = builders.scheduleDays(0, calendar);
      const targetDay = schedule.days[6];
      if (!targetDay) throw new Error('Expected 7th schedule day');
      targetDay.status = status;
      targetDay.plan = builders.supperPlan({
        recipe: null,
        status,
      });
      await route.fulfill({ json: { data: schedule } });
    }
  );
  await page.route(
    (url) => /^\/api\/schedule\/day\/[^/]+\/validate$/.test(url.pathname),
    async (route) => {
      status = route.request().postDataJSON().status;
      await route.fulfill({
        json: {
          data: { message: 'Cooking status updated', mealMarkedCooked: false },
        },
      });
    }
  );
  await page.goto('/home');
  const validation = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      /\/api\/schedule\/day\/[^/]+\/validate$/.test(new URL(request.url()).pathname)
  );
  await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
  await page.getByTestId('order-in-btn').click();
  const request = await validation;
  expect(new URL(request.url()).pathname).toBe('/api/schedule/day/2026-10-11/validate');
  expect(request.postDataJSON()).toMatchObject({ status: 3 });
});
