import { test, expect } from './fixtures';
import { MOCK_IDS, builders, currentMonday, toDateStr, mockSseWithSlotUpdate } from './mock-api';
import { setupHomeRecipeBeforeEach } from './helpers/home-recipe-helpers';

test.describe('Home Command Center — Pivots & Recovery', () => {
  test.beforeEach(async ({ page }) => {
    await setupHomeRecipeBeforeEach(page);
  });
  test('Tonight pivot choices: Take Out with no recipe writes status:3 and hides pivot card', async ({
    page,
  }) => {
    // Empty schedule — no recipe for today
    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.searchParams.get('weekOffset') === '0' && route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days: [] } }),
          });
        } else {
          await route.continue();
        }
      }
    );

    // Capture validate call
    let validateBody: unknown = null;
    await page.route(
      (url) => url.pathname.includes('/api/schedule/day/') && url.pathname.endsWith('/validate'),
      async (route) => {
        validateBody = route.request().postDataJSON();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/home');

    // Pivot card is visible with no recipe
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();

    // Tap "Take Out"
    await page.getByTestId('order-in-btn').click();

    // Backend write must have fired with status: 3
    await expect.poll(() => validateBody).toEqual({ status: 3 });

    // Pivot card must disappear for the session
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible({ timeout: 3000 });
  });

  // B6: "Take Out" with a recipe opens SkipRecoveryDialog before any state change
  test('"Take Out" with recipe opens SkipRecoveryDialog before committing', async ({ page }) => {
    // Schedule with a planned recipe for today
    const monday = currentMonday();
    const today = toDateStr(monday);
    if (!today) throw new Error('Expected today date string');
    const lasagnaRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Test Lasagna',
    });
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      const dateStr = toDateStr(d);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        date: dateStr,
        status: 0,
        recipe: dateStr === today ? lasagnaRecipe : null,
      };
    });

    // Override SSE to send the recipe for today so todayStore.currentRecipe is set
    // deterministically — avoids a race between SSE (empty schedule) and sync() (GET schedule).
    await mockSseWithSlotUpdate(page, { date: today, recipe: lasagnaRecipe, status: 0 });

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.searchParams.get('weekOffset') === '0' && route.request().method() === 'GET') {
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

    // Ensure validate is NOT called before dialog confirmation
    let validateCalled = false;
    await page.route(
      (url) => url.pathname.includes('/api/schedule/day/') && url.pathname.endsWith('/validate'),
      async (route) => {
        validateCalled = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/home');

    // Wait for loader to clear and menu card to appear (recipe is planned)
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();

    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();

    // Recovery dialog must open
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();

    // No backend write yet
    expect(validateCalled).toBe(false);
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

    // Mock schedule with a planned recipe for today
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
          const monday = currentMonday();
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

    // Click "Pick Something Else"
    await page.getByTestId('recovery-action-pick-else').click();

    // Dialog should close, Quick Find should open
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
    await expect(page.getByTestId('quick-find-modal')).toBeVisible();

    // Select the recipe
    await page.getByTestId('quick-find-select').click();

    // Quick Find should close, Recovery Dialog should re-open at Step 2
    await expect(page.getByTestId('quick-find-modal')).not.toBeVisible();
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();
    await expect(page.getByTestId('recovery-meal-context')).toContainText('Test Lasagna');

    // Click "Move to Tomorrow"
    await page.getByTestId('recovery-action-tomorrow').click();

    // Verify both APIs called and move sent the correct recipeId (regression: BS-10)
    await expect.poll(() => moveCalled).toBe(true);
    await expect.poll(() => assignCalled).toBe(true);
    expect(moveRecipeId).toBe(MOCK_IDS.RECIPE_LASAGNA);

    // Dialog should be closed
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
  });

  test('"Take Out → Move to Tomorrow" sends recipeId and closes dialog', async ({ page }) => {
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

    await mockSseWithSlotUpdate(page, { date: today, recipe: lasagnaRecipe, status: 0 });

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const method = request.method();

        if (url.pathname.endsWith('/move') && method === 'POST') {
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
        } else if (url.pathname.endsWith('/api/schedule') && method === 'GET') {
          const days = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(monday);
            d.setUTCDate(monday.getUTCDate() + i);
            const dateStr = toDateStr(d);
            return { date: dateStr, status: 0, recipe: dateStr === today ? lasagnaRecipe : null };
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

    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();

    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();

    // Click "Take Out" → step 2
    await page.getByTestId('recovery-action-order-in').click();
    await expect(page.getByTestId('recovery-meal-context')).toContainText('Test Lasagna');

    // Click "Move to Tomorrow"
    await page.getByTestId('recovery-action-tomorrow').click();

    // Move must be called with the original recipe's ID (regression: BS-10)
    await expect.poll(() => moveCalled).toBe(true);
    expect(moveRecipeId).toBe(MOCK_IDS.RECIPE_LASAGNA);

    // Dialog must be closed
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
  });

  test('"Take Out → Drop Tonight" marks tonight ordered in and navigates to planner', async ({
    page,
  }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    if (!today) throw new Error('Expected today date string');
    const lasagnaRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Test Lasagna',
      image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
    });

    let validateCalled = false;

    // The EventSource mock reconnects after every fulfilled response. Replay the
    // current server state so a stale planned-slot event cannot overwrite the
    // completed order-in validation while the planner initializes.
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
        } else if (
          url.pathname.includes('/day/') &&
          url.pathname.endsWith('/validate') &&
          method === 'POST'
        ) {
          validateCalled = true;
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

    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();

    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();

    // Click "Take Out" → step 2
    await page.getByTestId('recovery-action-order-in').click();
    await expect(page.getByTestId('recovery-meal-context')).toContainText('Test Lasagna');

    // Click "Just Drop Tonight"
    await page.getByTestId('recovery-action-drop').click();

    // Ordered-in validation must be called
    await expect.poll(() => validateCalled).toBe(true);

    // Dialog must be closed
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();

    // Flow exits to planner with tonight marked ordered in
    await expect(page).toHaveURL(/\/planner/);
    const tonightCard = page.locator(`[data-date="${today}"]`);
    await expect(tonightCard).toBeVisible({ timeout: 10_000 });
    await expect(tonightCard.getByTestId('ordered-in-indicator')).toBeVisible();
  });

  test('Closing Quick Find after "Pick Something Else" exits without changing tonight', async ({
    page,
  }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);

    const lasagnaRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Test Lasagna',
      image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
    });

    let moveCalled = false;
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
    await expect(page.getByRole('heading', { name: 'Test Lasagna' }).first()).toBeVisible();

    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();

    await page.getByTestId('recovery-action-pick-else').click();

    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
    await expect(page.getByTestId('quick-find-modal')).toBeVisible();

    await page.getByTestId('quick-find-close').click();

    await expect(page.getByTestId('quick-find-modal')).not.toBeVisible();
    await expect(page.getByTestId('recovery-dialog-title')).not.toBeVisible();
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Test Lasagna' }).first()).toBeVisible();
    expect(moveCalled).toBe(false);
    expect(assignCalled).toBe(false);
  });

  // B5 + reload: page reload after "Take Out" (no recipe) does not show pivot card
  test('Page reload after "Take Out" (no recipe) does not show pivot card', async ({ page }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);

    // Track whether "Take Out" has been tapped so we can switch the schedule response
    let orderInDone = false;

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.searchParams.get('weekOffset') === '0' && route.request().method() === 'GET') {
          if (!orderInDone) {
            // Before "Take Out": empty schedule
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                data: { ...builders.scheduleDays(), weekOffset: 0, days: [] },
              }),
            });
          } else {
            // After "Take Out": return status:3 for today (simulates server state after write)
            const days = Array.from({ length: 7 }, (_, i) => {
              const d = new Date(monday);
              d.setUTCDate(monday.getUTCDate() + i);
              const dateStr = toDateStr(d);
              return { date: dateStr, status: dateStr === today ? 3 : 0, recipe: null };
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
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/home');

    // Wait for loader to clear, then pivot card should be visible (empty schedule, no recipe)
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();

    // Tap "Take Out" with no recipe
    await page.getByTestId('order-in-btn').click();
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible({ timeout: 3000 });

    // Override the SSE route to send status:3 for today before reload.
    // Without this, the SSE `connected` event fires with status:0 on reconnect,
    // racing against the schedule GET (which returns status:3) and potentially
    // resetting todayStore.status back to 0 — causing the pivot card to reappear.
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

    // Reload — server now returns status:3 for today
    await page.reload();
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });

    // Pivot card must NOT reappear after reload
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
  });

  test('ready Go-To confirmation shows TonightMenuCard immediately and calls assign API', async ({
    page,
  }) => {
    // Override fill-the-gap to return one recipe
    await page.route(
      (url) => url.pathname.includes('/api/schedule/fill-the-gap'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [{ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Test Lasagna', image: '' }],
          }),
        });
      }
    );

    // 2. Track assign call
    let assignCalled = false;
    await page.route(
      (url) => url.pathname.includes('/api/schedule/assign'),
      async (route) => {
        assignCalled = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    // 3. Mock recipe detail fetch (triggered by eager hydration)
    let recipeFetched = false;
    await page.route(
      (url) => url.pathname.endsWith(`/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`),
      async (route) => {
        if (route.request().method() !== 'GET') {
          return route.continue();
        }
        recipeFetched = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            updatedAt: new Date().toISOString(),
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'Test Lasagna',
              description: 'Quick Hydrated Description',
              ingredients: ['Pasta'],
            }),
          }),
        });
      }
    );

    await page.route('**/api/goto/active', (route) =>
      route.fulfill({
        json: {
          data: { recipeId: MOCK_IDS.RECIPE_LASAGNA, description: 'Test Lasagna', status: 'ready' },
        },
      })
    );
    await page.goto('/home');
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible({ timeout: 5000 });

    await page.getByTestId('confirm-goto-btn').click();

    // TonightMenuCard must appear immediately (optimistic — within 300ms)
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible({ timeout: 300 });

    // Assign API must have been called
    await expect.poll(() => assignCalled).toBe(true);

    // Verify hydration through explicit inline disclosure
    await page.getByTestId('tonight-ingredients-toggle').click();
    await expect(page.getByText('Quick Hydrated Description')).toBeVisible({ timeout: 5000 });
    expect(recipeFetched).toBe(true);
  });

  test('Completing Cook Mode marks meal as cooked', async ({ page }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    // Seed the captured occurrence through the same owner used by projection,
    // preparation, REST reads and every EventSource reconnect.
    await page.goto('/welcome');
    const captured = await page.evaluate(
      async ({ recipeId, today }) => {
        const assigned = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId }),
        });
        if (!assigned.ok) throw new Error('Could not seed supper occurrence');
        const schedule = (await (await fetch('/api/schedule?weekOffset=0')).json()).data;
        return schedule.days.find((day: { date: string }) => day.date === today);
      },
      { recipeId: MOCK_IDS.RECIPE_LASAGNA, today }
    );
    expect(captured.occurrenceId).toBeTruthy();
    const preparations: Record<string, unknown>[] = [];
    let cookedReconnects = 0;
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (request.method() === 'POST' && path === `/api/schedule/day/${today}/prepare`)
        preparations.push(request.postDataJSON());
      if (path === '/api/stream' && preparations.length) cookedReconnects++;
    });

    await page.goto('/home');
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('cook-mode-btn').click();

    // Step through Cook's Mode
    const nextBtn = page.getByTestId('cooks-mode-step-next');
    await expect(nextBtn).toBeVisible({ timeout: 15_000 });

    // Stop at completion so it is clicked exactly once.
    for (let i = 0; i < 5; i++) {
      if ((await nextBtn.getAttribute('aria-label')) === 'Mark recipe as cooked') break;
      await nextBtn.click();
    }

    await expect(nextBtn).toHaveText('Cooked');
    await expect(nextBtn).toHaveAccessibleName('Mark recipe as cooked');
    await nextBtn.click();

    await expect.poll(() => preparations.length).toBe(1);
    expect(preparations[0]).toMatchObject({
      expectedOccurrenceId: captured.occurrenceId,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    const cookedCard = page.getByTestId('cooked-success-card');
    await expect(cookedCard).toBeVisible();
    await expect(page.getByTestId('preparation-status')).toHaveCount(0);
    await expect.poll(() => cookedReconnects, { timeout: 10_000 }).toBeGreaterThan(0);
    await expect(cookedCard).toBeVisible();
    await page.reload();
    await expect(cookedCard).toBeVisible();
    await expect(page.getByTestId('preparation-status')).toHaveCount(0);
    const persisted = await page.evaluate(
      async () => (await (await fetch('/api/schedule?weekOffset=0')).json()).data.days[0]
    );
    expect(persisted.status).toBe(2);
    expect(persisted.occurrenceId).toBe(captured.occurrenceId);
    expect(persisted.plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(persisted.preparation.preparedOn).toBe(today);
    await page.getByTestId('cooked-success-dismiss').click();
    const compactBadge = page.getByTestId('cooked-compact-badge');
    await expect(compactBadge).toBeVisible();
    await compactBadge.click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Mark recipe as cooked', exact: true })
    ).toHaveCount(0);
    await page.getByTestId('close-cooks-mode').click();
    await expect(compactBadge).toBeVisible();
    expect(preparations).toHaveLength(1);
    await expect(page).toHaveURL(/\/home$/);
  });
});

// ── Group C: todayStore integration ──────────────────────────────────────────
