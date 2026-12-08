import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  planHeadlineRecipe,
  toDateStr,
  setupCommonRoutes,
  mockSseWithSlotUpdate,
} from './mock-api';

test.describe('Supper Planner', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await setupCommonRoutes(page);

    // Override semantic search so the recipes page can render a Top Pick during planner handoff.
    await page.route('**/api/recipes/search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [
              {
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Homemade Lasagna',
                imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
                totalTime: '45 min',
                rating: 3,
                isDiscoverable: true,
                notes: null,
                reasons: [{ source: 'name-match', label: 'Name matches your search' }],
              },
            ],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'Homemade Lasagna',
              description: 'A classic family lasagna.',
              imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
              totalTime: '45 min',
              rating: 3,
              ingredients: ['Pasta', 'Beef', 'Tomato', 'Cheese'],
              notes: 'Family favorite.',
            }),
          }),
        });
        return;
      }

      await route.fallback();
    });

    const baseUrl = baseURL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    const assignments = new Map<number, ReturnType<typeof builders.scheduleRecipe>>();

    const readScheduleFixture = () => {
      const monday = currentMonday();
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setUTCDate(monday.getUTCDate() + i);
        const recipe =
          i === 0 || i === 1
            ? builders.scheduleRecipe({
                id: i === 0 ? MOCK_IDS.RECIPE_LASAGNA : MOCK_IDS.RECIPE_TACOS,
                name: i === 0 ? 'Homemade Lasagna' : 'Street Tacos',
                voteCount: i === 0 ? 3 : 2,
                ingredients: ['Pasta', 'Beef', 'Tomato', 'Cheese'],
              })
            : null;
        return {
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          date: toDateStr(d),
          status: 0,
          plan: builders.supperPlan({ recipe, status: 0 }),
        };
      });
      for (const [index, recipe] of assignments) {
        const day = days[index];
        if (!day) throw new Error(`Expected day ${index}`);
        Object.assign(day, { plan: builders.supperPlan({ recipe, status: 0 }), status: 0 });
      }
      return {
        ...builders.scheduleDays(),
        weekOffset: 0,
        locked: false,
        status: 0,
        days,
      };
    };

    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: { 'Cache-Control': 'no-cache' },
        body: `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule: readScheduleFixture() })}\n\n`,
      });
    });

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const url = route.request().url();
        const method = route.request().method();

        if (method === 'POST' && new URL(url).pathname === '/api/schedule/assign') {
          const body = route.request().postDataJSON();
          const target = readScheduleFixture().days[body.dayIndex];
          if (!target || body.weekOffset !== 0)
            return route.fulfill({ status: 400, json: { message: 'Invalid target.' } });
          if (body.requireEmpty && planHeadlineRecipe(target.plan))
            return route.fulfill({ status: 409, json: { message: 'That supper changed.' } });
          assignments.set(
            body.dayIndex,
            builders.scheduleRecipe({ id: body.recipeId, name: 'Homemade Lasagna' })
          );
          return route.fulfill({
            json: { data: { message: 'Recipe assigned', displacedRecipe: null } },
          });
        }

        if (method !== 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { message: 'ok' } }),
          });
          return;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: readScheduleFixture() }),
        });
      }
    );

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
  });

  test('should flip weeks when clicking chevrons', async ({ page }) => {
    await page.goto('/planner?view=family');
    await expect(page.getByTestId('planner-this-week-pill')).toHaveCount(0);
    const initialDateRange = await page.getByTestId('week-range').textContent();
    await page.getByTestId('next-week').click();

    // Wait for the date range to change (indicates data has loaded)
    await expect(page.getByTestId('week-range')).not.toHaveText(initialDateRange || '', {
      timeout: 10_000,
    });

    const nextDateRange = await page.getByTestId('week-range').textContent();
    expect(initialDateRange).not.toBe(nextDateRange);

    await expect(page.getByTestId('planner-this-week-pill')).toBeVisible();
    await expect(page.getByTestId('planner-this-week-pill')).toContainText('Back to this week');
    await page.getByTestId('planner-this-week-pill').click();

    await expect(page.getByTestId('week-range')).toContainText('This week', { timeout: 10_000 });
    await expect(page).toHaveURL(/\/planner\?view=family$/);
    await expect(page.getByTestId('planner-this-week-pill')).toHaveCount(0);
    await page.getByTestId('prev-week').click();
    await expect(page.getByTestId('week-range')).not.toHaveText(initialDateRange || '');
    await expect(page.getByTestId('planner-this-week-pill')).toBeVisible();
    await page.getByTestId('planner-this-week-pill').click();
    await expect(page.getByTestId('week-range')).toHaveText(initialDateRange || '');
    await expect(page).toHaveURL(/\/planner\?view=family$/);
    await expect(page.getByTestId('planner-this-week-pill')).toHaveCount(0);
  });

  test('should complete the search-to-planner round-trip with success feedback', async ({
    page,
  }) => {
    // 1. Open pivot sheet for an unplanned day — Wednesday (index 2) has no smart default
    const targetCard = page.getByTestId('day-card-2');
    await targetCard.getByTestId('plan-meal-button').click();

    // 2. Click "Search library"
    await page.getByTestId('pivot-search-library').click();
    await expect(page).toHaveURL(/\/recipes\?addToDay=2&weekOffset=0/);

    // 3. Verify Planning Mode banner
    await expect(page.getByTestId('planning-mode-banner')).toBeVisible();

    // 4. Open the first ordinary Explore card and confirm the planner CTA.
    // Contextual planner entry expands Search without forcing an empty POST.
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('action-add-to-day')).toBeVisible();
    await page.getByTestId('action-add-to-day').click();

    // 5. Verify redirect back to planner with success params
    await expect(page).toHaveURL(/\/planner\?.*referenceWeekStartDate=2026-05-04/);

    // 6. Confirm the persisted recipe/date explicitly without a redundant toast.
    await expect(page.getByTestId('toast')).toHaveCount(0);
    await expect(targetCard).toContainText('Homemade Lasagna');
    await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
    await expect(page.getByTestId('planner-confirmation-refresh')).toHaveCount(0);
  });
});

async function collapseDevelopmentBadge(page: Page) {
  const devBadge = page.getByRole('button', { name: 'Collapse issues badge' });
  if (await devBadge.isVisible()) await devBadge.click();
}

async function setupCapturedCookingPlanner(page: Page) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

  const origins = [
    baseUrl,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://pwa.wfs.localhost',
  ];

  for (const origin of origins) {
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: origin }]);
  }

  await setupCommonRoutes(page);

  await page.goto('/onboarding');
  await page.evaluate(async (recipeId) => {
    for (let dayIndex = 0; dayIndex < 7; dayIndex++) {
      const assigned = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex, recipeId }),
      });
      if (!assigned.ok) throw new Error('Could not seed dated cooking fixture');
    }
    const locked = await fetch(
      '/api/schedule/lock?referenceWeekStartDate=2026-05-04&weekOffset=0',
      { method: 'POST' }
    );
    if (!locked.ok) throw new Error('Could not lock cooking fixture');
    const schedule = (await (await fetch('/api/schedule?weekOffset=0')).json()).data;
    if (
      !schedule.locked ||
      schedule.days.some((day: { occurrenceId?: string }) => !day.occurrenceId)
    )
      throw new Error('Locked fixture must retain captured occurrences');
  }, MOCK_IDS.RECIPE_SPAGHETTI);
  await page.goto('/planner');
}

test.describe("Planner — Cook's Mode", () => {
  test('opens Cook Mode and navigates steps for a locked week', async ({ page }) => {
    await setupCapturedCookingPlanner(page);

    // Current planner contract: open detail sheet from card, then launch Cook Mode from sheet.
    const todayStr = toDateStr(currentMonday());
    const todayCard = page.locator(`[data-date="${todayStr}"]`);
    await expect(todayCard.getByTestId('edit-recipe-button')).toBeVisible({ timeout: 10_000 });
    await todayCard.getByTestId('edit-recipe-button').click();

    const detailSheet = page.getByTestId('recipe-detail-sheet');
    await expect(detailSheet).toBeVisible();
    await detailSheet.getByTestId('action-cooks-mode').click();

    const overlay = page.getByTestId('cooks-mode-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText(/Check & Prep/i);
    await expect(page.getByTestId('cooks-mode-step-next')).toContainText(/Let's Cook/i);

    await collapseDevelopmentBadge(page);
    await page.getByTestId('cooking-view-step-by-step').click();

    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText(/1 \/ /i);

    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText(/2 \/ /i);

    await page.getByTestId('close-cooks-mode').click();
    await expect(overlay).not.toBeVisible();
  });
});

test.describe('Planner — SSE Live Updates', () => {
  test('SSE slot_updated → planner day card shows recipe name without poll', async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);

    // Build an initial empty week so the planner loads with no recipes assigned.
    const monday = currentMonday();
    const emptyDays = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        date: toDateStr(d),
        recipe: null,
        status: 0,
      };
    });

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        if (
          route.request().method() === 'GET' &&
          !route.request().url().includes('smart-defaults')
        ) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 0,
                calendar: builders.deploymentCalendar() as any,
                weekStartDate: '2026-05-04' as any,
                locked: false,
                status: 0,
                days: emptyDays,
              },
            }),
          });
          return;
        }
        if (route.request().url().includes('smart-defaults')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 0,
                calendar: builders.deploymentCalendar() as any,
                weekStartDate: '2026-05-04' as any,
                familySize: 3,
                consensusThreshold: 2,
                preSelectedRecipes: [],
                openSlots: [],
                consensusRecipesCount: 0,
                isVotingOpen: false,
              },
            }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { message: 'ok' } }),
        });
      }
    );

    // Target Monday's slot — the first day card (index 0).
    const targetDate = toDateStr(monday);
    if (!targetDate) throw new Error('Expected targetDate');
    const pushedRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_CARBONARA,
      name: 'Pasta Carbonara',
    });

    // Override the SSE stream to emit slot_updated for Monday after the connected snapshot.
    // BS-10: route.fulfill() closes the connection; EventSource reconnects automatically.
    // The test asserts on DOM state after the event is processed, not on connection state.
    await mockSseWithSlotUpdate(page, {
      date: targetDate,
      recipe: pushedRecipe,
      status: 0,
    });

    await page.goto('/planner');

    // Wait for the planner to render the day cards.
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });

    // Assert the recipe name appears on Monday's card via SSE push — no poll required.
    // The SSE slot_updated event is processed by weekStore.applySlotUpdate, which updates
    // the schedule in-place. The planner re-renders the card with the pushed recipe name.
    const mondayCard = page.locator(`[data-date="${targetDate}"]`);
    await expect(mondayCard.getByTestId('recipe-name')).toHaveText('Pasta Carbonara', {
      timeout: 5_000,
    });
  });
});
