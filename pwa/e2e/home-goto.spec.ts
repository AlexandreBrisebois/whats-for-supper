import { test, expect } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  setupCommonRoutes,
  currentMonday,
  toDateStr,
  mockSseWithRecipeReady,
  mockSseWithConnectedSchedule,
} from './mock-api';

test.describe('Home Command Center — GOTO & Pivot Flow', () => {
  test.beforeEach(async ({ page }) => {
    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
    await setupCommonRoutes(page);
  });

  test('pending and unavailable GOTO preserves Mystery plan and Quick Find without mutation', async ({
    page,
  }) => {
    const schedule = builders.scheduleDays();
    const today = schedule.days.find((day) => day.date === toDateStr(currentMonday()))!;
    today.status = 0;
    today.plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({
        id: MOCK_IDS.RECIPE_LASAGNA,
        name: 'Planned Supper',
      }),
      status: 0,
    });
    await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
    await page.route(
      (url) => url.pathname === '/api/schedule',
      (route) => route.fulfill({ json: { data: schedule } })
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/goto/active', async (route) => {
      await gate;
      return route.fulfill({ status: 404, json: { message: 'Synthetic unavailable suggestion' } });
    });
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/schedule'))
        writes.push(request.url());
    });
    await page.goto('/home');
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
    today.status = 3;
    today.plan = builders.supperPlan({
      status: 3,
      nonCooking: { kind: 'mystery', customLabel: null },
    });
    await page.evaluate((date) => {
      const source = (window as unknown as { __sseSource?: EventSource }).__sseSource;
      source?.dispatchEvent(
        new MessageEvent('slot_updated', {
          data: JSON.stringify({
            type: 'slot_updated',
            date,
            status: 3,
            plan: { kind: 'mystery' },
          }),
        })
      );
    }, today.date);
    await expect(page.getByTestId('mystery-availability')).toHaveText('Checking your GOTO…');
    release();
    await expect(page.getByTestId('mystery-availability')).toHaveText(
      'No GOTO suggestion available right now.',
      { timeout: 30_000 }
    );
    const card = page.getByTestId('tonight-pivot-card');
    await expect(card.getByTestId('mystery-status-pill')).toHaveText('Deciding tonight');
    await expect(card.getByTestId('confirm-goto-btn')).toBeHidden();
    await page.getByTestId('discover-btn').click();
    await expect(page.getByTestId('quick-find-modal')).toBeVisible();
    await page.getByTestId('quick-find-close').click();
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Mystery night');
    expect(writes).toEqual([]);
  });

  test('Confirming GOTO plans the meal and persists across reload and planner', async ({
    page,
  }) => {
    // Seed original detail through the shared recipe owner. Assignment, REST,
    // projection and every SSE reconnect then use the same persisted fixture.
    await page.goto('/welcome');
    await page.evaluate(async (id) => {
      const response = await fetch(`/api/recipes/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Family Lasagna',
          description: 'E2E Hydrated Description',
          ingredients: ['Pasta', 'Cheese'],
          totalTime: 'PT45M',
        }),
      });
      if (!response.ok) throw new Error('Could not seed coherent GOTO detail');
    }, MOCK_IDS.RECIPE_LASAGNA);
    await page.route('**/api/goto/active', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({
            json: {
              data: {
                description: 'Family GOTO',
                recipeId: MOCK_IDS.RECIPE_LASAGNA,
                status: 'ready',
              },
            },
          })
        : route.fallback()
    );
    // Hold the eager detail read until the authoritative assignment echo is
    // installed: that sparse schedule read is not the recipe-detail owner.
    let releaseHydration!: () => void;
    const hydrationGate = new Promise<void>((resolve) => {
      releaseHydration = resolve;
    });
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await hydrationGate;
      return route.fallback();
    });
    const assignments: unknown[] = [];
    let recipeFetched = false;
    const projectionQueries: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/schedule/assign' && request.method() === 'POST')
        assignments.push(request.postDataJSON());
      if (url.pathname === `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}` && request.method() === 'GET')
        recipeFetched = true;
      if (url.pathname.endsWith('/ingredient-projection') && request.method() === 'GET')
        projectionQueries.push(url.search);
    });
    await page.goto('/home');
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
    const confirmBtn = page.getByTestId('confirm-goto-btn');
    await expect(confirmBtn).toBeEnabled();
    await expect(confirmBtn).toHaveText('Make this tonight');
    await confirmBtn.click();
    await expect.poll(() => assignments.length).toBe(1);
    expect(assignments[0]).toMatchObject({
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      weekOffset: 0,
      dayIndex: 0,
    });
    const card = page.getByTestId('tonight-menu-card');
    await expect(card).toBeVisible({ timeout: 3000 });
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
    await expect(card.getByRole('heading', { name: 'Family Lasagna', exact: true })).toBeVisible();
    releaseHydration();
    await page.getByTestId('tonight-ingredients-toggle').click();
    await expect(card.getByText('E2E Hydrated Description', { exact: true })).toBeVisible();
    await expect(card.getByText('Pasta', { exact: true })).toBeVisible();
    await expect(card.getByText('Cheese', { exact: true })).toBeVisible();
    expect(recipeFetched).toBe(true);
    const planned = await page.evaluate(
      async () =>
        (await (await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')).json())
          .data
    );
    const today = planned.days.find((day: { date: string }) => day.date === '2026-05-04');
    expect(today).toMatchObject({
      date: '2026-05-04',
      status: 0,
      preparation: null,
      plan: {
        kind: 'meal',
        dishes: [{ role: 'main', recipe: { id: MOCK_IDS.RECIPE_LASAGNA, name: 'Family Lasagna' } }],
      },
    });
    expect(today.occurrenceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(
      planned.days.filter(
        (day: { plan?: { kind?: string; dishes?: Array<{ recipe?: { id?: string } }> } }) =>
          day.plan?.kind === 'meal' && day.plan.dishes?.[0]?.recipe?.id === MOCK_IDS.RECIPE_LASAGNA
      )
    ).toHaveLength(1);
    expect(projectionQueries.length).toBeGreaterThan(0);
    for (const query of projectionQueries) {
      const params = new URLSearchParams(query);
      expect(params.get('context')).toBe('assigned');
      expect(params.get('supperDate')).toBe('2026-05-04');
      expect(params.get('occurrenceId')).toBe(today.occurrenceId);
    }
    // A full reload/reconnect must retain the actual assignment, not only its optimistic card.
    await page.reload();
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
    await page.getByTestId('tonight-ingredients-toggle').click();
    await expect(
      page.getByTestId('tonight-menu-card').getByText('Pasta', { exact: true })
    ).toBeVisible();

    // Navigating to /planner shows the same saved assignment in today's slot and across reload.
    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
    const todayCard = page.locator(`[data-date="${today.date}"]`);
    await expect(todayCard.getByTestId('recipe-name')).toContainText('Family Lasagna');
    await page.reload();
    await expect(todayCard.getByTestId('recipe-name')).toContainText('Family Lasagna');
    expect(assignments).toHaveLength(1);
  });

  test('SSE recipe_ready event makes confirm-goto-btn appear without polling', async ({ page }) => {
    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        if (route.request().url().includes('weekOffset=0') && route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 0,
                calendar: builders.deploymentCalendar() as any,
                weekStartDate: '2026-05-04' as any,
                days: [],
              },
            }),
          });
        } else {
          await route.continue();
        }
      }
    );

    let activeCallCount = 0;
    await page.route(
      (url) => url.pathname.includes('/api/goto/active'),
      async (route) => {
        activeCallCount++;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              description: 'Mock Recipe',
              recipeId: MOCK_IDS.RECIPE_LASAGNA,
              status: activeCallCount === 1 ? 'pending' : 'ready',
            },
          }),
        });
      }
    );

    await mockSseWithRecipeReady(page, MOCK_IDS.RECIPE_LASAGNA);
    await page.goto('/home');

    const confirmBtn = page.getByTestId('confirm-goto-btn');
    await expect(confirmBtn).toBeVisible({ timeout: 10000 });
    await expect(confirmBtn).toBeEnabled();
    await expect(page.getByText(/mock recipe/i)).toBeVisible();
    expect(activeCallCount).toBe(2);
  });
});
