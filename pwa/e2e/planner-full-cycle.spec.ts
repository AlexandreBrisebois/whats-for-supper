/**
 * E2E — Planner Key Flows (ADR-029: Deterministic Strategy)
 *
 * Each test is fully self-contained with hardcoded static intercepts.
 * No Prism dependency, no polling-driven state, fixed reference date.
 */

import { test, expect } from './fixtures';
import type { Page } from '@playwright/test';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockSseWithConnectedSchedule,
  mockSseWithSlotUpdate,
} from './mock-api';

/** Returns the Monday of the week containing today (UTC). */
function thisWeekMonday() {
  return currentMonday();
}

function buildLockedDays() {
  // Use the current week's Monday so today's date is always in the mock.
  // Cook Mode button (E2) only shows on today's card, so the test must find today.
  const monday = thisWeekMonday();
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    return {
      day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
      date: toDateStr(d),
      plan: builders.supperPlan({
        recipe: builders.scheduleRecipe({
          id: MOCK_IDS.RECIPE_CARBONARA,
          name: 'Pasta Carbonara',
          voteCount: 3,
          ingredients: ['Spaghetti', 'Eggs', 'Pancetta', 'Pecorino'],
        }),
        status: 0,
      }),
    };
  });
}

function buildDraftDays(mondayRecipe?: object) {
  const monday = currentMonday();
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    return {
      day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
      date: toDateStr(d),
      plan: builders.supperPlan({
        recipe: i === 0 && mondayRecipe ? (mondayRecipe as any) : null,
        status: 0,
      }),
    };
  });
}

async function collapseDevelopmentBadge(page: Page) {
  const devBadge = page.getByRole('button', { name: 'Collapse issues badge' });
  if (await devBadge.isVisible()) await devBadge.click();
}

async function setupPlanner(page: Page, locked = false, capturedCooking = false) {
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

  if (capturedCooking) {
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
    return;
  }

  const draftDays = buildDraftDays();
  // Use explicit MOCK_IDS to ensure uniqueness and validity
  const [mon, tue, wed, thu, fri, sat, sun] = draftDays;
  if (!mon || !tue || !wed || !thu || !fri || !sat || !sun) {
    throw new Error('Expected 7 draft days');
  }
  mon.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_CARBONARA,
      name: 'Pasta Carbonara',
    }),
    status: 0,
  });
  tue.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Lasagna' }),
    status: 0,
  });
  wed.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Chicken' }),
    status: 0,
  });
  thu.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_GNOCCHI, name: 'Gnocchi' }),
    status: 0,
  });
  fri.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Stir Fry' }),
    status: 0,
  });
  sat.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Tacos' }),
    status: 0,
  });
  sun.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: '660e8400-e29b-41d4-a716-446655440099',
      name: 'Other',
    }),
    status: 0,
  });

  // Stateful: POST/PUT flips status/isLocked so the next GET reflects new state
  let currentStatus = locked ? 2 : 0;
  let isLockedState = locked;

  const readScheduleFixture = () => ({
    weekOffset: 0,
    calendar: builders.deploymentCalendar(),
    weekStartDate: '2026-05-04',
    votingRoundId: MOCK_IDS.VOTING_ROUND,
    locked: isLockedState,
    status: currentStatus,
    days: isLockedState ? buildLockedDays() : draftDays,
  });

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

      if (method !== 'GET') {
        if (url.includes('/voting/open')) {
          currentStatus = 1;
          isLockedState = false;
        } else if (url.includes('/lock')) {
          currentStatus = 2;
          isLockedState = true;
        }

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { message: 'ok' } }),
        });
        return;
      }
      if (url.includes('smart-defaults')) {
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
              isVotingOpen: currentStatus === 1,
            },
          }),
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
  if (locked) {
    // Locked-week readiness: today's card still exposes recipe entry via detail trigger.
    const todayStr = toDateStr(currentMonday());
    await expect(
      page.locator(`[data-date="${todayStr}"]`).getByTestId('edit-recipe-button')
    ).toBeVisible({
      timeout: 10_000,
    });
  } else {
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
  }
}

test.describe('Planner — Finalize & Lock', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
  });

  test('closing voting promotes pending items and locks the week', async ({ page }) => {
    await setupPlanner(page, false);

    // 1. Open voting to surface the "Close Voting" button
    const askFamilyCta = page.getByTestId('ask-family-cta');
    await expect(askFamilyCta).toBeVisible();
    await askFamilyCta.click();

    // 2. Wait for "Close Voting" to appear
    const closeVotingBtn = page.getByTestId('close-voting-btn');
    await expect(closeVotingBtn).toBeVisible();

    // 3. Click "Close Voting"
    await closeVotingBtn.click();

    // 4. Verify locked state: "Ask the Family" is back, "Close Voting" is gone
    await expect(askFamilyCta).toBeVisible();
    await expect(closeVotingBtn).not.toBeVisible();

    // 5. Verify success toast feedback
    await expect(page.getByTestId('planner-week-finalized')).toBeVisible();
  });
});

test.describe("Planner — Cook's Mode", () => {
  test('opens Cook Mode and navigates steps for a locked week', async ({ page }) => {
    await setupPlanner(page, true, true);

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

test.describe('Planner — Ordered-In State', () => {
  test('removing an ordered-in day clears the card immediately and after reload', async ({
    page,
  }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);

    const monday = thisWeekMonday();
    const today = toDateStr(monday);

    // Build 7 days with today's slot having status:3 and no recipe
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      const dateStr = toDateStr(d);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        date: dateStr,
        recipe: null,
        status: dateStr === today ? 3 : 0,
        plan:
          dateStr === today
            ? {
                kind: 'notCooking' as const,
                notCooking: { kind: 'order_in' as const, customLabel: null },
              }
            : { kind: 'empty' as const },
      };
    });
    const schedule = {
      weekOffset: 0,
      calendar: builders.deploymentCalendar() as any,
      weekStartDate: '2026-05-04' as any,
      locked: false,
      status: 0,
      days,
    };

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        if (route.request().method() === 'DELETE') {
          expect(new URL(route.request().url()).pathname).toBe(`/api/schedule/day/${today}/remove`);
          const firstDay = days[0];
          if (!firstDay) throw new Error('Expected day 0');
          firstDay.status = 0;
          firstDay.plan = { kind: 'empty' };
          await route.fulfill({ status: 204 });
          return;
        }
        if (
          route.request().method() === 'GET' &&
          !route.request().url().includes('smart-defaults')
        ) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: schedule }),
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
    await mockSseWithConnectedSchedule(page, schedule);

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });

    const todayCard = page.locator(`[data-date="${today}"]`);
    // Assert ordered-in-indicator is visible
    await expect(todayCard.getByTestId('ordered-in-indicator')).toBeVisible({ timeout: 3000 });
    // Assert plan-meal-button is NOT visible
    await expect(todayCard.getByTestId('plan-meal-button')).not.toBeVisible();

    await todayCard.getByTestId('ordered-in-indicator').click();
    await expect(page.getByTestId('pivot-remove-recipe')).toHaveAccessibleName(
      'Remove supper plan Leave this day unplanned'
    );
    await page.getByTestId('pivot-remove-recipe').click();
    await expect(todayCard.getByTestId('plan-meal-button')).toBeVisible();
    await expect(todayCard.getByTestId('ordered-in-indicator')).toHaveCount(0);

    await page.reload();
    await expect(todayCard.getByTestId('plan-meal-button')).toBeVisible();
    await expect(todayCard.getByTestId('ordered-in-indicator')).toHaveCount(0);
  });
});

test.describe('Planner — Voting Flow', () => {
  test('Ask the Family opens voting and shows Nudge in planner action row only', async ({
    page,
  }) => {
    await setupPlanner(page, false);

    const askFamilyCta = page.getByTestId('ask-family-cta');
    await expect(askFamilyCta).toBeVisible();

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        if (route.request().method() !== 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { message: 'ok' } }),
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
                isVotingOpen: true,
              },
            }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              weekOffset: 0,
              calendar: builders.deploymentCalendar() as any,
              weekStartDate: '2026-05-04' as any,
              locked: false,
              status: 1,
              days: buildDraftDays(
                builders.scheduleRecipe({
                  id: MOCK_IDS.RECIPE_CARBONARA,
                  name: 'Pasta Carbonara',
                  voteCount: 3,
                })
              ),
            },
          }),
        });
      }
    );

    await askFamilyCta.click();

    await expect(page.getByTestId('nudge-family-cta')).toBeVisible({ timeout: 5_000 });
    await expect(
      page.locator('[data-testid="planner-action-row"] [data-testid="nudge-family-cta"]')
    ).toBeVisible();

    await page.getByTestId('day-card-0').getByTestId('change-recipe-button').click();
    await expect(page.getByTestId('pivot-sheet')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('pivot-nudge-family')).toHaveCount(0);
  });

  test('locked non-past week shows Ask the Family', async ({ page }) => {
    await setupPlanner(page, true);

    await expect(page.getByTestId('ask-family-cta')).toBeVisible();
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
