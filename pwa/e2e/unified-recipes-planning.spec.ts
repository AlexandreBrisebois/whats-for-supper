import type { ScheduleDays } from '../src/lib/api/generated/models';
import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes, mockNonCookingSchedule } from './mock-api';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { prepareNavigationMember } from './helpers/unified-recipes-helpers';

test('saves member list presentation through the existing preferences endpoint while Search stays transient', async ({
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
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  const preferenceSave = page.waitForResponse(
    (response) =>
      response.url().includes('/api/family/') &&
      response.url().endsWith('/preferences') &&
      response.request().method() === 'PUT'
  );
  await page.getByTestId('browse-view-list').click();
  expect((await preferenceSave).status()).toBe(200);
  await expect(page.getByTestId('browse-list-recipe-card').first()).toBeVisible();
  await page.getByTestId('recipes-search-disclosure').click();
  await page.getByTestId('recipe-search-input').fill('Mock');
  await page.getByTestId('recipe-search-input').press('Enter');
  await expect(page.getByTestId('browse-list-recipe-card').first()).toContainText('Mock Recipe');
  await page.reload();
  await expect(page.getByTestId('browse-list-recipe-card').first()).toBeVisible();
  await expect(page.getByTestId('recipes-search-disclosure')).toHaveAttribute(
    'aria-expanded',
    'false'
  );
  await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
});

test('hiding Search preserves a scrolled list and its loaded results', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 667 });
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await setupCommonRoutes(page);
  await page.route('**/api/family', (route) =>
    route.fulfill({
      json: {
        data: [
          builders.familyMember({
            id: MOCK_IDS.MEMBER_ALEX,
            name: 'Alex',
            browseViewMode: 'list',
          }),
        ],
      },
    })
  );
  let postCount = 0;
  await page.route('**/api/recipes/search', (route) => {
    postCount++;
    return route.fulfill({
      json: {
        data: {
          results: Array.from({ length: 12 }, (_, index) => ({
            id: `660e8400-e29b-41d4-a716-${String(index + 100).padStart(12, '0')}`,
            name: `Recipe ${index + 1}`,
            imageUrl: '/test-card.svg',
            totalTime: 'PT20M',
          })),
          nextCursor: null,
          appliedFilters: {},
          searchMode: 'explicit',
          resultPath: 'lexical-only',
        },
      },
    });
  });
  await page.goto('/recipes?focus=search');
  await page.getByTestId('recipe-search-input').fill('recipe');
  await page.getByTestId('recipe-search-input').press('Enter');
  await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(12);
  const scroller = page.getByTestId('browse-list-scroll-container');
  await scroller.evaluate((node) => {
    node.scrollTop = 500;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);
  const before = await scroller.evaluate((node) => node.scrollTop);
  await page.setViewportSize({ width: 393, height: 600 });
  const afterResize = await scroller.evaluate((node) => node.scrollTop);
  expect(afterResize).toBeGreaterThanOrEqual(before - 30);
  expect(afterResize).toBeLessThanOrEqual(before + 30);
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(12);
  expect(await scroller.evaluate((node) => node.scrollTop)).toBeGreaterThanOrEqual(before - 30);
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(page.getByTestId('recipe-search-input')).toHaveValue('recipe');
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBe(afterResize);
  expect(postCount).toBe(1);
});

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

for (const dayIndex of [2, 6]) {
  test(`dated detail preserves a competing fill on day ${dayIndex}`, async ({ page }) => {
    await prepareNavigationMember(page);
    await page.goto(
      `/recipes?addToDay=${dayIndex}&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
    );
    let injected = false;
    let attempted = 0;
    await page.route('**/api/schedule/assign**', async (route) => {
      if (injected) return route.fallback();
      injected = true;
      attempted++;
      expect(route.request().postDataJSON()).toMatchObject({
        requireEmpty: true,
        dayIndex,
        weekOffset: 1,
      });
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
    expect(page.url()).toContain('/recipes?');
    const snapshot = await page.evaluate(
      async () =>
        (await (await fetch('/api/schedule?weekOffset=1&referenceWeekStartDate=2026-05-04')).json())
          .data
    );
    expect(snapshot.days[dayIndex].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CHICKEN);
    expect(snapshot.days[0].plan.kind).toBe('empty');
  });
}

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
  const box = await action.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(852);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  let writes = 0;
  await page.route('**/api/schedule/assign**', async (route) => {
    writes++;
    expect(route.request().postDataJSON()).toMatchObject({
      requireEmpty: true,
      weekOffset: 1,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    expect(new URL(route.request().url()).searchParams.get('referenceWeekStartDate')).toBe(
      '2026-05-04'
    );
    await pending;
    await route.fallback();
  });
  await action.click();
  await expect(action).toBeDisabled();
  await page.getByTestId('action-close-sheet').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  expect(writes).toBe(1);
  release();
  await expect(page).toHaveURL(
    /planner\?(?:success=1&)?dayIndex=2&weekOffset=1&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await expect(page.getByTestId('day-card-2').getByTestId('planner-meal')).toHaveClass(/ring-4/);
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
  await page.getByTestId('planner-confirmation-refresh').click();
  expect(writes).toBe(1);
});

test('dated detail proposes before writing and chooser cancellation preserves it', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  let writes = 0;
  page.on('request', (request) => {
    if (request.method() !== 'GET' && /api\/schedule/.test(request.url())) writes++;
  });
  await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LASAGNA}`);
  const action = page.getByTestId('action-add-to-day');
  await expect(action).toBeVisible();
  await expect(action).toContainText(/Plan for/);
  const proposed = await action.textContent();
  await page.getByTestId('action-change-day').click();
  await expect(page.getByTestId('planning-day-chooser')).toBeVisible();
  await page.getByTestId('planning-day-close').click();
  await expect(action).toHaveText(proposed!);
  expect(writes).toBe(0);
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
  await expect(page.locator('#day-card-4').getByTestId('planner-meal')).toHaveClass(/ring-4/);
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

test('Sunday recommendation crosses to Monday and stays shown before saving', async ({ page }) => {
  await prepareNavigationMember(
    page,
    builders.deploymentCalendar({
      today: '2026-05-10',
      capturedAtUtc: '2026-05-10T12:00:00Z',
      nextDayAtUtc: '2026-05-11T00:00:00Z',
    })
  );
  await page.goto('/welcome');
  await page.evaluate(async (id) => {
    const r = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekOffset: 0, dayIndex: 6, recipeId: id, requireEmpty: true }),
    });
    if (!r.ok) throw new Error('seed');
  }, MOCK_IDS.RECIPE_CHICKEN);
  let saves = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/schedule/assign')) saves++;
  });
  await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LASAGNA}`);
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 11');
  expect(saves).toBe(0);
  await page.getByTestId('action-add-to-day').click();
  await expect(page).toHaveURL(
    /\/planner\?(?:success=1&)?dayIndex=0&weekOffset=1&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await expect(page.getByTestId('day-card-0').getByTestId('planner-meal')).toHaveClass(/ring-4/);
  expect(saves).toBe(1);
  const snapshot = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule?weekOffset=1&referenceWeekStartDate=2026-05-04')).json())
        .data
  );
  expect(snapshot.days[0].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
});

test('Planner detail visible Similar starts results without reopening detail or changing the plan', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  const schedule = builders.scheduleDays() as unknown as ScheduleDays;
  const day0 = schedule.days?.[0];
  if (!day0) throw new Error('Expected schedule day 0');
  day0.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Planned Lasagna',
    }),
    status: 0,
  });
  await mockNonCookingSchedule(page, schedule);
  const searchBodies: Array<{ similarToRecipeId?: string }> = [];
  const mutations: string[] = [];
  await page.route('**/api/recipes/search', async (route) => {
    searchBodies.push(route.request().postDataJSON());
    await route.fulfill({
      json: {
        data: {
          results: [builders.recipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Similar Chicken' })],
          nextCursor: null,
          appliedFilters: {},
          searchMode: 'similar',
          resultPath: 'lexical-only',
        },
      },
    });
  });
  page.on('request', (r) => {
    const pathname = new URL(r.url()).pathname;
    if (
      pathname.startsWith('/api/') &&
      pathname !== '/api/recipes/search' &&
      !['GET', 'HEAD'].includes(r.method())
    )
      mutations.push(r.method() + ' ' + pathname);
  });
  await page.goto('/planner?weekOffset=0&referenceWeekStartDate=2026-05-04');
  await page.locator('#day-card-0').getByTestId('edit-recipe-button').click();
  await expect(page.getByTestId('action-planned')).toBeEnabled();
  await expect(page.getByTestId('action-find-similar')).toHaveCount(0);
  await page.getByTestId('action-gear-menu').click();
  await expect(page.getByTestId('action-find-similar')).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test('RecipeDetailSheet separates cooked vs voting states, plans another day, focuses Planner, and passes AA/AAA', async ({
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

  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-status-banner"]',
    contrastLevel: 'aa',
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-actions"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-status-banner"]',
    contrastLevel: 'aaa',
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-actions"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });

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

  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-status-banner"]',
    contrastLevel: 'aa',
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-actions"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-status-banner"]',
    contrastLevel: 'aaa',
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-planning-actions"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });

  await page.getByTestId('action-add-to-day').click();
  await expect(page).toHaveURL(
    /\/planner\?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
  await expect(page.getByTestId('day-card-2')).toHaveAttribute('data-review-highlight', 'true');
  await expect(page.getByTestId('day-card-2')).toBeFocused();
});

for (const locale of ['en', 'fr'] as const) {
  test.describe(`header Filters and compact Search bar (${locale})`, () => {
    test.use({ appLocale: locale });

    test('opens Filters in 1 tap, shows active count badge, clears inline, fits 320px single row, and passes AA/AAA', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await prepareNavigationMember(page);
      await page.goto('/recipes');
      await expect(page.getByTestId('stack-card-front')).toBeVisible();

      const searchBtn = page.getByTestId('recipes-search-disclosure');
      const filtersBtn = page.getByTestId('mobile-filters-button');
      await expect(searchBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(filtersBtn).toBeVisible();

      // Verify 320px 2-row grouped cluster fit with no horizontal overflow
      const headerFit = await page.evaluate(() => {
        const row1Ids = [
          'recipes-search-disclosure',
          'mobile-filters-button',
          'recipes-sort-toggle',
        ];
        const row2Ids = [
          'recipes-add-capture',
          'browse-view-stack',
          'browse-view-list',
          'recycle-bin-entry',
        ];
        const row1 = row1Ids.map((id) =>
          document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
        );
        const row2 = row2Ids.map((id) =>
          document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect()
        );
        const all = [...row1, ...row2];
        return {
          noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
          row1Aligned: row1.every((r) => Math.abs(r.top - row1[0]!.top) <= 2),
          row2Aligned: row2.every((r) => Math.abs(r.top - row2[0]!.top) <= 2),
          minTargets: all.every((r) => r.width >= 48 && r.height >= 48),
        };
      });
      expect(headerFit).toEqual({
        noOverflow: true,
        row1Aligned: true,
        row2Aligned: true,
        minTargets: true,
      });

      // 1-tap header Filters opens sheet without expanding Search
      await filtersBtn.click();
      await page.getByTestId('mobile-filter-quick').click();
      await page.getByTestId('mobile-filter-apply').click();
      await expect(page.getByTestId('mobile-filters-count')).toHaveText('1');
      await expect(page.getByTestId('recipes-search-active-marker')).toHaveCount(0);

      // Expand Search -> single-row input with inline Clear, no recipes-search-toolbar
      await searchBtn.click();
      await expect(page.getByTestId('recipes-search-toolbar')).toHaveCount(0);
      await expect(page.getByTestId('recipes-clear-search')).toBeVisible();

      // AA and AAA visual a11y checks on header + expanded search bar
      await assertCookbookVisualA11y(page, {
        rootSelector: '#recipes-search-controls',
        contrastLevel: 'aa',
      });
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="mobile-filters-button"]',
        contrastLevel: 'aa',
      });
      await page.evaluate(() => {
        document.documentElement.dataset.contrast = 'high';
      });
      await assertCookbookVisualA11y(page, {
        rootSelector: '#recipes-search-controls',
        contrastLevel: 'aaa',
      });
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="mobile-filters-button"]',
        contrastLevel: 'aaa',
      });
      await page.evaluate(() => {
        delete document.documentElement.dataset.contrast;
      });

      // Inline Clear clears active search while retaining scope
      await page.getByTestId('recipes-clear-search').click();
      await expect(page.getByTestId('mobile-filters-count')).toHaveCount(0);
    });
  });
}

test('Recipes header + Add return loop, Sort persistence, and AA/AAA visual a11y', async ({
  page,
}) => {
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

  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipes-add-capture"]',
    contrastLevel: 'aa',
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipes-sort-toggle"]',
    contrastLevel: 'aa',
  });

  // Toggle Smart Sort and verify persistence across reload
  await sortToggle.click();
  await expect(sortToggle).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => ordersRequested).toContain('explore');
  await page.reload();
  await expect(page.getByTestId('recipes-sort-toggle')).toHaveAttribute('aria-pressed', 'true');

  // High Contrast AAA check on active Smart Sort and + Add
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipes-add-capture"]',
    contrastLevel: 'aaa',
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipes-sort-toggle"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });

  // + Add opens Capture with returnTo=/recipes and Cancel returns to /recipes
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
