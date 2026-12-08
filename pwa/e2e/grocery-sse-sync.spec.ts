import { test, expect } from './fixtures';
import { fixtureGroceryId, fixtureGroceryChecks } from '../src/testing/grocery-fixtures';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockSseWithGroceryUpdated,
  mockSseWithWeekUpdate,
} from './mock-api';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test.describe('Grocery List — SSE sync', () => {
  test('grocery_updated SSE → checklist updates without navigation', async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);

    // Mock SSE to emit grocery_updated with Pasta checked — registered AFTER
    // setupCommonRoutes so LIFO gives this handler priority over the default stream route.
    const groceryState = fixtureGroceryChecks({
      Pasta: false,
      Beef: true,
      'Tomato Sauce': false,
      Cheese: false,
    });
    const publishedState = { ...groceryState, [fixtureGroceryId('Pasta')]: true };
    let publishedVersion = '1';
    const { triggerGroceryUpdated } = await mockSseWithGroceryUpdated(
      page,
      1,
      publishedState,
      builders.groceryItems(['Pasta', 'Beef', 'Tomato Sauce', 'Cheese']).map((row) => ({
        ...row,
        weekStartDate: '2026-05-11' as any,
        rowVersion: row.rowId === fixtureGroceryId('Pasta') ? '2' : '1',
      }))
    );

    // Override schedule to return a week with one recipe that has known ingredients
    const monday = currentMonday();
    monday.setUTCDate(monday.getUTCDate() + 7);
    const GROCERY_INGREDIENTS_SSE = ['Pasta', 'Beef', 'Tomato Sauce', 'Cheese'];
    const GROCERY_SECTION_MAP_SSE: Record<string, string> = {
      Pasta: 'Pantry',
      Beef: 'Meat',
      'Tomato Sauce': 'Pantry',
      Cheese: 'Dairy & Eggs',
    };
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        date: toDateStr(d),
        recipe:
          i === 0
            ? builders.scheduleRecipe({
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Homemade Lasagna',
                ingredients: GROCERY_INGREDIENTS_SSE,
              })
            : null,
        status: 0,
      };
    });

    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (
          route.request().method() === 'GET' &&
          new URL(route.request().url()).searchParams.get('weekOffset') === '1'
        ) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 1,
                calendar: builders.deploymentCalendar() as any,
                weekStartDate: '2026-05-11' as any,
                groceryListVersion: publishedVersion,
                groceryState,
                locked: false,
                status: 0,
                days,
                groceryItems: builders.groceryItems(
                  GROCERY_INGREDIENTS_SSE,
                  GROCERY_SECTION_MAP_SSE
                ),
              },
            }),
          });
        } else {
          await route.fallback();
        }
      }
    );

    await page.goto('/planner?weekOffset=1');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });

    // Switch to the grocery tab
    await page.getByTestId('grocery-tab').click();
    await expect(page.getByTestId('grocery-checklist')).toBeVisible({ timeout: 10_000 });

    const pastaItem = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Pasta' });
    const beefItem = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Beef' });
    const cheeseItem = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Cheese' });
    await expect(pastaItem).toBeVisible();
    await expect(pastaItem).toHaveAttribute('aria-checked', 'false');
    await expect(beefItem).toHaveAttribute('aria-checked', 'true');
    await expect(cheeseItem).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByRole('heading', { name: 'May 11 — 17', exact: true })).toBeVisible();
    const selectedUrl = page.url();
    const navigations: string[] = [];
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations.push(frame.url());
    });
    const received = page.waitForEvent('console', {
      predicate: (message) => message.text() === '[SSE] Received "grocery_updated" event',
    });
    // A committed event and subsequent reads must describe the same persisted state.
    Object.assign(groceryState, publishedState);
    publishedVersion = '2';
    await triggerGroceryUpdated();
    await received;
    await expect(pastaItem).toBeVisible();
    await expect(pastaItem).toHaveAttribute('aria-checked', 'true');
    const persisted = await page.evaluate(
      async () =>
        (await (await fetch('/api/schedule?referenceWeekStartDate=2026-05-04&weekOffset=1')).json())
          .data
    );
    expect(persisted.groceryState[fixtureGroceryId('Pasta')]).toBe(true);
    await expect(beefItem).toHaveAttribute('aria-checked', 'true');
    await expect(cheeseItem).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('grocery-item-checkbox')).toHaveCount(4);
    await expect(page).toHaveURL(selectedUrl);
    await expect(page.getByRole('heading', { name: 'May 11 — 17', exact: true })).toBeVisible();
    expect(navigations).toEqual([]);
  });

  test('week_updated SSE → grocery checkboxes do not flash (jitter regression test)', async ({
    page,
  }) => {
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
        .addCookies([
          { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: origin, httpOnly: true },
        ]);
    }
    await page.setViewportSize({ width: 390, height: 844 });

    const monday = currentMonday();
    const GROCERY_INGREDIENTS_WEEK = ['Pasta', 'Beef', 'Tomato Sauce', 'Cheese'];
    const GROCERY_SECTION_MAP_WEEK: Record<string, string> = {
      Pasta: 'Pantry',
      Beef: 'Meat',
      'Tomato Sauce': 'Pantry',
      Cheese: 'Dairy & Eggs',
    };
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        date: toDateStr(d),
        recipe:
          i === 0
            ? builders.scheduleRecipe({
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Homemade Lasagna',
                ingredients: GROCERY_INGREDIENTS_WEEK,
              })
            : null,
        status: 0,
      };
    });

    // Build a week_updated schedule that carries groceryState with Pasta already checked.
    // groceryItems must be included so applySnapshot doesn't reset the list to [].
    // groceryState.additionalData matches the Kiota AdditionalDataHolder pattern.
    const scheduleWithGrocery = {
      weekOffset: 0,
      calendar: builders.deploymentCalendar() as any,
      weekStartDate: '2026-05-04' as any,
      groceryListVersion: '2',
      locked: false,
      status: 0,
      days,
      groceryItems: builders.groceryItems(GROCERY_INGREDIENTS_WEEK, GROCERY_SECTION_MAP_WEEK),
      groceryState: {
        additionalData: fixtureGroceryChecks({
          Pasta: true,
          Beef: false,
          'Tomato Sauce': false,
          Cheese: false,
        }),
      },
    };

    await setupCommonRoutes(page);

    // Mock SSE (connected only) — registered AFTER setupCommonRoutes so LIFO
    // gives this handler priority over the default stream route. The week_updated
    // event is dispatched manually after the page loads to avoid the mount-race
    // where the static SSE body is consumed before useScheduleStream's listener
    // is attached (was causing flaky 10s poll timeouts on CI).
    const { triggerWeekUpdated } = await mockSseWithWeekUpdate(
      page,
      scheduleWithGrocery as Parameters<typeof mockSseWithWeekUpdate>[1]
    );

    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (route.request().method() === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 0,
                calendar: builders.deploymentCalendar() as any,
                weekStartDate: '2026-05-04' as any,
                groceryListVersion: '2',
                groceryState: fixtureGroceryChecks({
                  Pasta: true,
                  Beef: false,
                  'Tomato Sauce': false,
                  Cheese: false,
                }),
                locked: false,
                status: 0,
                days,
                groceryItems: builders.groceryItems(
                  GROCERY_INGREDIENTS_WEEK,
                  GROCERY_SECTION_MAP_WEEK
                ),
              },
            }),
          });
        } else {
          await route.continue();
        }
      }
    );

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });

    // Fire week_updated now that useScheduleStream is mounted and __sseSource is set.
    await triggerWeekUpdated();

    // Switch to the grocery tab
    await page.getByTestId('grocery-tab').click();
    await expect(page.getByTestId('grocery-checklist')).toBeVisible({ timeout: 10_000 });

    // Pasta must be checked (set by week_updated groceryState) and Beef unchecked.
    const pastaItem = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Pasta' });
    await expect(pastaItem).toHaveAttribute('aria-checked', 'true');

    const beefItem = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Beef' });
    await expect(beefItem).toHaveAttribute('aria-checked', 'false');
  });
});
