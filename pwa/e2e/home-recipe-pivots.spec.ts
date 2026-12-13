import { test, expect } from './fixtures';
import { MOCK_IDS, builders, currentMonday, toDateStr, mockSseWithSlotUpdate } from './mock-api';
import { setupHomeRecipeBeforeEach } from './helpers/home-recipe-helpers';

test.describe('Home Command Center — Pivots & Recovery', () => {
  test.beforeEach(async ({ page }) => {
    await setupHomeRecipeBeforeEach(page);
  });

  test('"Pick Something Else" flow opens Quick Find then Step 2', async ({ page }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    if (!today) throw new Error('Expected today date string');
    const lasagnaRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Test Lasagna',
      image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
    });

    let moveCalled = false;
    let moveRecipeId: string | null = null;
    let assignCalled = false;

    await mockSseWithSlotUpdate(page, { date: today, recipe: lasagnaRecipe, status: 0 });

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const method = request.method();

        if (url.pathname.endsWith('/fill-the-gap')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                builders.scheduleRecipe({
                  id: MOCK_IDS.RECIPE_CHICKEN,
                  name: 'Test Chicken',
                  image: '/chicken.jpg',
                }),
              ],
            }),
          });
        } else if (url.pathname.endsWith('/move') && method === 'POST') {
          moveCalled = true;
          const body = request.postDataJSON();
          moveRecipeId = body?.recipeId ?? null;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: { message: 'Recipe moved', moved: true, refreshComplete: true },
            }),
          });
        } else if (url.pathname.endsWith('/assign') && method === 'POST') {
          assignCalled = true;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true }),
          });
        } else if (url.pathname.endsWith('/api/schedule') && method === 'GET') {
          const days = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(monday);
            d.setUTCDate(monday.getUTCDate() + i);
            const dateStr = toDateStr(d);
            return {
              date: dateStr,
              status: 0,
              recipe: dateStr === today ? lasagnaRecipe : null,
            };
          });
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days } }),
          });
        } else {
          await route.continue();
        }
      }
    );

    await page.goto('/home');
    await expect(page.getByTestId('home-loader')).not.toBeVisible();
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();

    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();
    await page.getByTestId('recovery-action-pick-else').click();

    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
    await expect(page.getByTestId('quick-find-modal')).toBeVisible();
    await page.getByTestId('quick-find-select').click();

    await expect(page.getByTestId('quick-find-modal')).not.toBeVisible();
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();
    await expect(page.getByTestId('recovery-meal-context')).toContainText('Test Lasagna');

    await page.getByTestId('recovery-action-tomorrow').click();

    await expect.poll(() => moveCalled).toBe(true);
    await expect.poll(() => assignCalled).toBe(true);
    expect(moveRecipeId).toBe(MOCK_IDS.RECIPE_LASAGNA);
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
  });

  test('"Take Out → Drop Tonight" marks tonight ordered in and stays on Home', async ({ page }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    if (!today) throw new Error('Expected today date string');
    const lasagnaRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Test Lasagna',
      image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
    });

    let validateCalled = false;
    let validateBody: unknown = null;

    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      const isOrderedIn = validateCalled;
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setUTCDate(monday.getUTCDate() + i);
        const dateStr = toDateStr(d);
        return {
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          date: dateStr,
          status: dateStr === today && isOrderedIn ? 3 : 0,
          recipe: dateStr === today && !isOrderedIn ? lasagnaRecipe : null,
        };
      });
      const schedule = {
        ...builders.scheduleDays(),
        weekOffset: 0,
        locked: false,
        status: 0,
        days,
      };
      const slotUpdate = {
        type: 'slot_updated',
        date: today,
        plan: builders.supperPlan({
          recipe: isOrderedIn ? null : lasagnaRecipe,
          status: isOrderedIn ? 3 : 0,
          nonCooking: isOrderedIn ? { kind: 'order_in', customLabel: null } : null,
        }),
        status: isOrderedIn ? 3 : 0,
      };

      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: { 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
        body: `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule })}\n\nevent: slot_updated\ndata: ${JSON.stringify(slotUpdate)}\n\n`,
      });
    });

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const method = request.method();

        if (
          url.pathname.includes('/day/') &&
          url.pathname.endsWith('/validate') &&
          method === 'POST'
        ) {
          validateCalled = true;
          validateBody = request.postDataJSON();
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        } else if (url.pathname.endsWith('/api/schedule') && method === 'GET') {
          const days = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(monday);
            d.setUTCDate(monday.getUTCDate() + i);
            const dateStr = toDateStr(d);
            return {
              date: dateStr,
              status: dateStr === today && validateCalled ? 3 : 0,
              recipe: dateStr === today && !validateCalled ? lasagnaRecipe : null,
            };
          });
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days } }),
          });
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        }
      }
    );

    await page.goto('/home');
    await expect(page.getByTestId('home-loader')).not.toBeVisible();
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();

    await page.getByTestId('skip-tonight-btn').click();
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();

    await page.getByTestId('recovery-action-order-in').click();
    await expect(page.getByTestId('recovery-meal-context')).toContainText('Test Lasagna');

    await page.getByTestId('recovery-action-drop').click();

    await expect.poll(() => validateCalled).toBe(true);
    expect(validateBody).toMatchObject({ status: 3 });
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();

    await expect(page).toHaveURL(/\/home/);
    await expect(page.getByTestId('tonight-menu-card')).not.toBeVisible();
  });

  test('Take Out with no recipe writes status:3, hides pivot card, and stays hidden after reload', async ({
    page,
  }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    let orderInDone = false;
    let validateBody: unknown = null;
    // The API always sends the day's plan alongside its status.
    const ORDERED_IN = { kind: 'notCooking', notCooking: { kind: 'order_in', customLabel: null } };

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.searchParams.get('weekOffset') === '0' && route.request().method() === 'GET') {
          if (!orderInDone) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                data: { ...builders.scheduleDays(), weekOffset: 0, days: [] },
              }),
            });
          } else {
            const days = Array.from({ length: 7 }, (_, i) => {
              const d = new Date(monday);
              d.setUTCDate(monday.getUTCDate() + i);
              const dateStr = toDateStr(d);
              return {
                date: dateStr,
                status: dateStr === today ? 3 : 0,
                recipe: null,
                plan: dateStr === today ? ORDERED_IN : { kind: 'empty' },
              };
            });
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days } }),
            });
          }
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        }
      }
    );

    await page.route(
      (url) => url.pathname.includes('/api/schedule/day/') && url.pathname.endsWith('/validate'),
      async (route) => {
        orderInDone = true;
        validateBody = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/home');
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();

    await page.getByTestId('order-in-btn').click();
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible({ timeout: 3000 });
    await expect.poll(() => validateBody).toMatchObject({ status: 3 });

    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setUTCDate(monday.getUTCDate() + i);
        const dateStr = toDateStr(d);
        return {
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          date: dateStr,
          recipe: null,
          status: dateStr === today ? 3 : 0,
          plan: dateStr === today ? ORDERED_IN : { kind: 'empty' },
        };
      });
      const body = `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule: { ...builders.scheduleDays(), weekOffset: 0, locked: false, status: 0, days } })}\n\n`;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body,
      });
    });

    await page.reload();
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
  });

  test('Plan B Made plans resolves through Step 2 to the Cookbook Bookmark card', async ({
    page,
  }) => {
    await page.goto('/onboarding');
    await page.evaluate(async (recipeId) => {
      await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId }),
      });
    }, MOCK_IDS.RECIPE_LASAGNA);

    await page.goto('/home');
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();
    await page.getByTestId('recovery-action-made-plans').click();
    await page.getByTestId('recovery-custom-plan-input').fill("Supper at Grandma's");
    await page.getByTestId('recovery-custom-plan-next').click();
    await expect(page.getByTestId('recovery-dialog-panel')).toContainText("Supper at Grandma's");

    const deferReq = page.waitForRequest(
      (r) =>
        r.method() === 'POST' &&
        r.url().includes('/api/schedule/move') &&
        r.postDataJSON()?.intent === 'defer'
    );
    await page.getByTestId('recovery-action-next-week').click();
    expect((await deferReq).postDataJSON()).toMatchObject({
      intent: 'defer',
      sourceNonCooking: { kind: 'custom', customLabel: "Supper at Grandma's" },
    });
    await expect(page.getByTestId('today-non-cooking-plan')).toBeVisible();
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText("Supper at Grandma's");
  });
});
