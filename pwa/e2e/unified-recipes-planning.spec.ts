import type { ScheduleDays } from '../src/lib/api/generated/models';
import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes, mockNonCookingSchedule } from './mock-api';
import { prepareNavigationMember } from './helpers/unified-recipes-helpers';

test('confirmed Go-To change retries only its failed Explore read', async ({ page }) => {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await setupCommonRoutes(page);
  await page.goto('/recipes');
  await page.evaluate(async (recipeId) => {
    const response = await fetch('/api/goto', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ recipeId, description: 'Saved', status: 'ready' }] }),
    });
    if (!response.ok) throw new Error('Could not seed Go-To membership');
  }, MOCK_IDS.RECIPE_LASAGNA);
  await page.goto('/recipes?gotoOnly=true');
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  let failedReads = false;
  let allowRead = false;
  let mutationCount = 0;
  page.on('response', (response) => {
    if (
      response.url().endsWith('/api/goto') &&
      response.request().method() === 'PUT' &&
      response.status() === 200
    ) {
      mutationCount++;
      failedReads = true;
    }
  });
  await page.route('**/api/recipes?**', async (route) => {
    if (failedReads && !allowRead)
      return route.fulfill({ status: 503, json: { message: 'Read temporarily unavailable' } });
    return route.fallback();
  });
  await page.getByTestId('stack-card-front').click();
  await expect(page.getByTestId('action-current-goto')).toBeVisible();
  await page.getByTestId('action-current-goto').click();
  await expect.poll(() => mutationCount).toBe(1);
  await page.getByTestId('action-close-sheet').click();
  await expect(page.getByTestId('browse-request-error')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  allowRead = true;
  await page.getByTestId('browse-request-retry').click();
  await expect(page.getByTestId('stack-card-front')).toHaveCount(0);
  await expect(page.getByTestId('browse-goto-empty')).toBeVisible();
  expect(mutationCount).toBe(1);
});

test('search recipe stars separate rejected saves from saved removal and read retry', async ({
  page,
  baseURL,
}) => {
  await setupCommonRoutes(page);
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL!, httpOnly: true },
    ]);
  await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LASAGNA}`);
  await page.getByTestId('action-set-goto').click();
  await expect(page.getByTestId('action-current-goto')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('action-close-sheet').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await page.goto('/recipes?focus=search');
  await expect(page.getByTestId('mobile-filters-button')).toHaveCount(1);
  await page.getByTestId('mobile-filters-button').click();
  await page.getByTestId('mobile-filter-goto').click();
  await page.getByTestId('mobile-filter-apply').click();
  await page.getByTestId('stack-card-front').click();
  let rejectSave = true;
  let puts = 0;
  await page.route('**/api/goto', async (route) => {
    if (route.request().method() === 'PUT') {
      puts++;
      if (rejectSave) {
        rejectSave = false;
        await route.fulfill({ status: 400, json: { message: 'Save rejected' } });
        return;
      }
    }
    await route.fallback();
  });
  await page.getByTestId('action-current-goto').click();
  await expect(page.getByTestId('action-current-goto')).toBeEnabled();
  await expect(page.getByTestId('action-current-goto')).toHaveAttribute('aria-pressed', 'true');
  let rejectRead = true;
  await page.getByTestId('action-current-goto').click();
  await expect(page.getByTestId('action-set-goto')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('action-close-sheet').click();
  await page.route('**/api/recipes/search', async (route) => {
    if (rejectRead) {
      rejectRead = false;
      await route.fulfill({ status: 400, json: { message: 'Read rejected after save' } });
      return;
    }
    await route.fallback();
  });
  await page.getByTestId('recipe-search-input').fill('pasta');
  await page.getByTestId('recipe-search-input').press('Enter');
  await expect(page.getByTestId('search-request-error')).toBeVisible();
  await page.getByTestId('search-request-retry').click();
  await expect(page.getByTestId('search-request-error')).not.toBeVisible();
  expect(puts).toBe(2);
});

test('planner entry resolves an occupied target before assigning the selected recipe', async ({
  page,
}) => {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await setupCommonRoutes(page);
  await page.goto('/recipes');
  await page.evaluate(async (recipeId) => {
    const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekOffset: 1, dayIndex: 2, recipeId, requireEmpty: true }),
    });
    if (!response.ok) throw new Error('Could not seed occupied planner slot');
  }, MOCK_IDS.RECIPE_CHICKEN);
  let assignments = 0;
  let removals = 0;
  page.on('request', (request) => {
    if (request.url().includes('/api/schedule/assign') && request.method() === 'POST')
      assignments++;
    if (
      request.url().includes('/api/schedule/day/') &&
      new URL(request.url()).pathname.endsWith('/remove') &&
      request.method() === 'DELETE'
    )
      removals++;
  });
  await page.goto('/recipes?addToDay=2&weekOffset=1&referenceWeekStartDate=2026-05-04');
  await expect(page.getByTestId('planning-mode-banner')).toBeVisible();
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  await page.getByTestId('stack-card-front').click();
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('recovery-action-drop')).toBeVisible();
  expect(assignments).toBe(0);
  await page.getByTestId('recovery-action-drop').click();
  await expect(page).toHaveURL(
    /\/planner\?(?:success=1&)?dayIndex=2&weekOffset=1&referenceWeekStartDate=2026-05-04/
  );
  expect(removals).toBe(1);
  expect(assignments).toBe(1);
});

test('dated detail preserves a competing fill on day 2', async ({ page }) => {
  const dayIndex = 2;
  await prepareNavigationMember(page);
  await page.goto(
    `/recipes?addToDay=${dayIndex}&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  let injected = false;
  let attempted = 0;
  let capturedAssignBody: unknown = null;
  await page.route('**/api/schedule/assign**', async (route) => {
    if (injected) return route.fallback();
    injected = true;
    attempted++;
    capturedAssignBody = route.request().postDataJSON();
    await page.evaluate(
      async ({ id, dayIndex }) => {
        const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 1, dayIndex, recipeId: id, requireEmpty: true }),
        });
        if (!response.ok) throw new Error('Competing save failed');
      },
      { id: MOCK_IDS.RECIPE_CHICKEN, dayIndex }
    );
    await route.fallback();
  });
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('recipe-detail-sheet').getByRole('alert')).toContainText(
    'Your plan changed'
  );
  expect(attempted).toBe(1);
  expect(capturedAssignBody).toMatchObject({
    requireEmpty: true,
    dayIndex,
    weekOffset: 1,
  });
  expect(page.url()).toContain('/recipes?');
  const snapshot = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule?weekOffset=1&referenceWeekStartDate=2026-05-04')).json())
        .data
  );
  expect(snapshot.days[dayIndex].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CHICKEN);
  expect(snapshot.days[0].plan.kind).toBe('empty');
});

test('dated empty-day save is reachable immediately, single-submit and authoritatively confirmed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  await page.goto(
    `/recipes?addToDay=2&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  const action = page.getByTestId('action-add-to-day');
  await expect(action).toHaveText(/Wednesday, May 13/);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  let capturedWrite: { body: unknown; reference: string | null } | null = null;
  await page.route('**/api/schedule/assign**', async (route) => {
    writes++;
    capturedWrite = {
      body: route.request().postDataJSON(),
      reference: new URL(route.request().url()).searchParams.get('referenceWeekStartDate'),
    };
    await pending;
    await route.fallback();
  });
  await action.click();
  await expect(action).toBeDisabled();
  await page.getByTestId('action-close-sheet').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  expect(writes).toBe(1);
  expect(capturedWrite).toEqual({
    body: expect.objectContaining({
      requireEmpty: true,
      weekOffset: 1,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    }),
    reference: '2026-05-04',
  });
  release();
  await expect(page).toHaveURL(
    /planner\?(?:success=1&)?dayIndex=2&weekOffset=1&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('toast')).toHaveCount(0);
  expect(writes).toBe(1);
});

test('saved meal refresh failure is distinct from retrying its assignment', async ({ page }) => {
  await prepareNavigationMember(page);
  await page.goto(
    `/recipes?addToDay=2&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  let saved = false;
  let writes = 0;
  page.on('response', (response) => {
    if (response.url().includes('/api/schedule/assign') && response.ok()) {
      saved = true;
      writes++;
    }
  });
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (saved) return route.fulfill({ status: 503, json: { message: 'Refresh unavailable' } });
      return route.fallback();
    }
  );
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('planner-planning-confirmation')).toContainText('was saved');
  await expect(page.getByTestId('planner-planning-confirmation')).toContainText(
    'could not refresh'
  );
  const refreshResponsePromise = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/schedule'
  );
  await page.getByTestId('planner-confirmation-refresh').click();
  await refreshResponsePromise;
  expect(writes).toBe(1);
});

test('dated chooser saves the alternate date, preserves Planner source and avoids an identical write', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  let saves = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/schedule/assign') saves++;
  });
  await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LASAGNA}`);
  await page.getByTestId('action-change-day').click();
  await page.getByTestId('planning-week-next').click();
  await expect(page.getByTestId('planning-day-4')).toContainText('May 15');
  await page.getByTestId('planning-day-4').click();
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 15');
  expect(saves).toBe(0);
  await page.getByTestId('action-add-to-day').click();
  await expect(page).toHaveURL(
    /\/planner\?(?:success=1&)?dayIndex=4&weekOffset=1&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await expect(page.locator('#day-card-4').getByTestId('planner-meal')).toBeVisible();
  const snapshot = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule?weekOffset=1&referenceWeekStartDate=2026-05-04')).json())
        .data
  );
  expect(snapshot.days[4]).toMatchObject({
    date: '2026-05-15',
    plan: { kind: 'meal', dishes: [{ role: 'main', recipe: { id: MOCK_IDS.RECIPE_LASAGNA } }] },
  });
  await page.locator('#day-card-4').getByTestId('edit-recipe-button').click();
  await expect(page.getByTestId('recipe-planning-actions')).toContainText('May 15');
  await expect(page.getByTestId('action-cooks-mode')).toBeVisible();
  await expect(page.getByTestId('action-plan-another-day')).toHaveCount(0);
  await page.getByTestId('action-planned').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/planner' &&
      url.searchParams.get('dayIndex') === '4' &&
      url.searchParams.get('weekOffset') === '1' &&
      url.searchParams.get('referenceWeekStartDate') === '2026-05-04'
  );
  await page.goto(
    `/recipes?addToDay=4&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  await expect(page.getByTestId('action-planned')).toHaveText('Planned for Friday, May 15');
  await expect(page.getByTestId('recipe-planning-actions')).not.toContainText('Already planned');
  await expect(page.getByTestId('action-change-day')).toHaveCount(0);
  await page.getByTestId('action-planned').click();
  await expect(page).toHaveURL(/planner/);
  expect(saves).toBe(1);
});

test('RecipeDetailSheet separates cooked vs voting states, plans another day, and focuses Planner', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  const schedule = builders.scheduleDays() as unknown as ScheduleDays;
  const day1 = schedule.days?.[1];
  const day2 = schedule.days?.[2];
  if (!day1 || !day2) throw new Error('Expected schedule days 1 and 2');
  day1.status = 2;
  day1.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Cooked Chicken',
    }),
    status: 2,
  });
  (day1 as Record<string, unknown>).preparation = {
    preparedOn: '2026-05-03',
    preparedAtUtc: '2026-05-03T22:00:00Z',
  };
  day2.status = 4;
  day2.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_CARBONARA,
      name: 'Voting Carbonara',
    }),
    status: 4,
  });
  await mockNonCookingSchedule(page, schedule);

  await page.goto(
    `/recipes?addToDay=1&weekOffset=0&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  const reading = page.getByTestId('recipe-detail-reading');
  const planningActions = page.getByTestId('recipe-planning-actions');
  const preparedBanner = reading.getByTestId('recipe-planning-status-banner');
  await expect(preparedBanner).toHaveAttribute('role', 'status');
  await expect(preparedBanner).toContainText('Prepared on Sun, May 3');
  await expect(planningActions.getByRole('status')).toHaveCount(0);
  await expect(planningActions.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('action-add-to-day')).toHaveText('Plan for another day');
  await expect(page.getByTestId('action-open-day-in-planner')).toHaveText(
    'Open Tue, May 5 in Planner'
  );
  await expect(page.getByTestId('action-change-day')).toHaveCount(0);

  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('planning-day-chooser')).toBeVisible();
  await page.getByTestId('planning-day-4').click();
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 8');

  await page.goto(
    `/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  const votingBanner = reading.getByTestId('recipe-planning-status-banner');
  await expect(votingBanner).toHaveAttribute('role', 'status');
  await expect(votingBanner).toContainText('Your household is still voting on Wed, May 6.');
  await expect(planningActions.getByRole('status')).toHaveCount(0);
  await expect(planningActions.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('action-add-to-day')).toHaveText('Open voting in Planner');
  await expect(page.getByTestId('action-plan-another-day')).toHaveText('Plan for another day');

  await page.getByTestId('action-add-to-day').click();
  await expect(page).toHaveURL(
    /\/planner\?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
  await expect(page.getByTestId('day-card-2')).toHaveAttribute('data-review-highlight', 'true');
  await expect(page.getByTestId('day-card-2')).toBeFocused();
});

test('Recipes header + Add return loop and Sort persistence', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareNavigationMember(page);
  const ordersRequested: Array<string | null> = [];
  page.on('request', (req) => {
    if (req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/api/recipes')) {
      ordersRequested.push(new URL(req.url()).searchParams.get('order'));
    }
  });

  await page.goto('/recipes');
  const sortToggle = page.getByTestId('recipes-sort-toggle');
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('browse-filter-goto')).toHaveCount(0);
  await expect.poll(() => ordersRequested).toContain('alphabetical');

  await sortToggle.click();
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ordersRequested).toContain('explore');
  await page.reload();
  await expect(page.getByTestId('recipes-sort-toggle')).toHaveAttribute('aria-pressed', 'true');

  await page.getByTestId('recipes-add-capture').click();
  await expect(page).toHaveURL(/\/capture\?returnTo=%2Frecipes|\/capture\?returnTo=\/recipes/);
  await page.getByTestId('capture-cancel-btn').click();
  await expect(page).toHaveURL(/\/recipes$/);
});

test('Sort toggle re-queries and reorders active search and filtered results', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareNavigationMember(page);

  const searchOrders: Array<string | null> = [];
  const zucchini = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Zucchini Pasta',
    description: 'Fresh zucchini pasta',
    imageUrl: null,
    totalTime: '20 min',
    rating: 2,
    notes: null,
    isDiscoverable: true,
    importIssueStatus: null,
    isPromotionEligible: false,
    reasons: [],
  };
  const apple = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Apple Pasta',
    description: 'Roasted apple pasta',
    imageUrl: null,
    totalTime: '25 min',
    rating: 2,
    notes: null,
    isDiscoverable: true,
    importIssueStatus: null,
    isPromotionEligible: false,
    reasons: [],
  };

  await page.route('**/api/recipes/search', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as { order?: string | null };
    const order = body.order ?? null;
    searchOrders.push(order);
    const results = order === 'alphabetical' ? [apple, zucchini] : [zucchini, apple];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          results,
          appliedFilters: {},
          searchMode: 'explicit',
          nextCursor: null,
          resultPath: 'lexical-only',
        },
      }),
    });
  });

  const preferenceUpdates: Array<Record<string, unknown>> = [];
  await page.route('**/api/family/*/preferences', async (route) => {
    if (route.request().method() === 'PUT') {
      preferenceUpdates.push(route.request().postDataJSON() as Record<string, unknown>);
    }
    await route.fallback();
  });

  await page.goto('/recipes');
  await page.getByTestId('browse-view-list').click();
  preferenceUpdates.length = 0;

  const sortToggle = page.getByTestId('recipes-sort-toggle');
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'false');

  await page.getByTestId('recipes-search-disclosure').click();
  const input = page.getByTestId('recipe-search-input');
  await input.fill('pasta');
  await input.press('Enter');

  await expect.poll(() => searchOrders).toEqual(['explore']);
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'true');
  const cards = page.getByTestId('browse-list-recipe-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Zucchini Pasta');
  await expect(cards.nth(1)).toContainText('Apple Pasta');
  expect(preferenceUpdates).toEqual([]);

  await sortToggle.click();
  await expect.poll(() => searchOrders).toEqual(['explore', 'alphabetical']);
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(cards.nth(0)).toContainText('Apple Pasta');
  await expect(cards.nth(1)).toContainText('Zucchini Pasta');
  expect(preferenceUpdates).toEqual([]);

  await sortToggle.click();
  await expect.poll(() => searchOrders).toEqual(['explore', 'alphabetical', 'explore']);
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'true');
  await expect(cards.nth(0)).toContainText('Zucchini Pasta');
  await expect(cards.nth(1)).toContainText('Apple Pasta');
  expect(preferenceUpdates).toEqual([]);

  await page.getByTestId('recipes-clear-search').click();
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'false');
  expect(preferenceUpdates).toEqual([]);
});

test.describe('automatic planning date freshness', () => {
  test.use({ appLocale: 'en', timezoneId: 'Asia/Tokyo' });
  test('refreshes an expired dated action without writing until its replacement is activated', async ({
    page,
  }) => {
    const recipeId = MOCK_IDS.RECIPE_LASAGNA;
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page.context().addCookies([
      {
        name: 'x-family-member-id',
        value: MOCK_IDS.MEMBER_ALEX,
        url: baseUrl,
        httpOnly: true,
      },
    ]);
    await setupCommonRoutes(page);
    const recipe = builders.recipe({ id: recipeId });
    await page.route(`**/api/recipes/${recipeId}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({ json: { recipe, updatedAt: '2026-05-04T12:00:00Z' } });
    });
    const mutations: string[] = [];
    page.on('request', (req) => {
      if (
        req.url().includes('/api/') &&
        new URL(req.url()).pathname !== '/api/recipes/search' &&
        !['GET', 'HEAD'].includes(req.method())
      )
        mutations.push(req.method() + ' ' + new URL(req.url()).pathname);
    });
    let today = '2026-05-04';
    const writes: { body: any; reference: string | null }[] = [];
    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        const url = new URL(route.request().url());
        const calendar = builders.deploymentCalendar({
          timeZone: 'America/Toronto',
          today,
          capturedAtUtc: today + 'T16:00:00Z',
          nextDayAtUtc: today === '2026-05-04' ? '2026-05-05T04:00:00Z' : '2026-05-06T04:00:00Z',
          referenceWeekStartDate: url.searchParams.get('referenceWeekStartDate') ?? '2026-05-04',
        });
        const week = builders.scheduleDays(
          Number(url.searchParams.get('weekOffset') ?? 0),
          calendar
        );
        if (writes.length) {
          const day1 = week.days[1];
          if (!day1) throw new Error('Expected schedule day 1');
          day1.plan = builders.supperPlan({
            recipe: builders.scheduleRecipe({ id: recipeId }),
            status: 0,
          });
        }
        await route.fulfill({ json: { data: week } });
      }
    );
    await page.route('**/api/schedule/assign**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      writes.push({
        body: route.request().postDataJSON(),
        reference: new URL(route.request().url()).searchParams.get('referenceWeekStartDate'),
      });
      await route.fulfill({ json: { data: { message: 'Recipe assigned' } } });
    });
    await page.goto('/recipes?open=' + recipeId);
    const action = page.getByTestId('action-add-to-day');
    await expect(action).toContainText('May 4');
    today = '2026-05-05';
    await action.click();
    await expect(action).toContainText('May 5');
    expect(writes).toEqual([]);
    expect(mutations).toEqual([]);
    await action.click();
    await expect(page).toHaveURL(/\/planner\?.*weekOffset=0&referenceWeekStartDate=2026-05-04/);
    await expect(page.getByTestId('toast')).toHaveCount(0);
    await expect(page.getByTestId('day-card-1').getByTestId('planner-meal')).toBeVisible();
    await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
    await expect(page.getByTestId('planner-confirmation-refresh')).toHaveCount(0);
    expect(writes).toEqual([
      {
        body: { weekOffset: 0, dayIndex: 1, recipeId, requireEmpty: true },
        reference: '2026-05-04',
      },
    ]);
    expect(mutations).toEqual(['POST /api/schedule/assign']);
  });
});
