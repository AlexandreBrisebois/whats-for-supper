import { test, expect } from './fixtures';
import {
  fixtureGroceryId,
  fixtureGroceryChecks,
  scalarQuantity,
} from '../src/testing/grocery-fixtures';
import { setupGroceryPage } from './grocery-helpers';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockNonCookingSchedule,
  mockSseWithConnectedSchedule,
  mockSseWithGroceryUpdated,
} from './mock-api';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
});

test('a held item save leaves another row usable and failure reverts only that item', async ({
  page,
}) => {
  await setupGroceryPage(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const pending = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route('**/api/schedule/*/grocery/item**', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    if (route.request().postDataJSON().rowId === fixtureGroceryId('Pasta')) {
      started();
      await held;
      await route.fulfill({ status: 500, json: { message: 'Save failed' } });
    } else await route.fallback();
  });
  const pasta = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Pasta' });
  const beef = page.getByTestId('grocery-item-checkbox').filter({ hasText: 'Beef' });
  await pasta.click();
  await pending;
  await expect(pasta).toHaveAttribute('aria-checked', 'true');
  await beef.click();
  await expect(beef).toHaveAttribute('aria-checked', 'true');
  release();
  await expect(pasta).toHaveAttribute('aria-checked', 'false');
  await expect(pasta.getByTestId('grocery-item-error')).toBeVisible();
  await expect(beef).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.animate-spin')).toHaveCount(0);
});

test('queued same-row intents reconcile after a lost reply without crossing navigation', async ({
  page,
}) => {
  const { groceryRows } = await setupGroceryPage(page);
  const week = '2026-05-04';
  const pastaId = fixtureGroceryId('Pasta');
  const beefId = fixtureGroceryId('Beef');
  let firstStarted!: () => void,
    secondStarted!: () => void,
    releaseFirst!: () => void,
    releaseSecond!: () => void;
  const firstPending = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const secondPending = new Promise<void>((resolve) => {
    secondStarted = resolve;
  });
  const firstHeld = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const secondHeld = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  const requests: any[] = [];
  await page.route('**/api/schedule/*/grocery/item**', async (route) => {
    const body = route.request().postDataJSON();
    if (body.rowId !== pastaId) return route.fallback();
    requests.push(body);
    const result = groceryRows.mutate(week, 'item', body);
    if (requests.length === 1) {
      firstStarted();
      await firstHeld;
      await route.abort('connectionreset');
    } else {
      secondStarted();
      await secondHeld;
      await route.fulfill(result).catch(() => {});
    }
  });
  const pasta = page.locator(`[data-row-id="${pastaId}"]`);
  const beef = page.locator(`[data-row-id="${beefId}"]`);
  try {
    await pasta.click();
    await test.step('First write starts', () => firstPending, { timeout: 5000 });
    await pasta.click();
    await beef.click();
    await expect.poll(() => groceryRows.snapshot(week).groceryState[beefId]).toBe(true);
    expect(requests).toHaveLength(1);
    releaseFirst();
    await test.step('Queued write starts after reread', () => secondPending, { timeout: 5000 });
    expect(requests[1].expectedRowVersion).toBe('2');
    expect(requests[1].clientMutationId).not.toBe(requests[0].clientMutationId);
    expect(requests[1].weekStartDate).toBe(week);
    await test.step(
      'Flush the optimistic render',
      () =>
        page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        ),
      { timeout: 2000 }
    );
    await expect(pasta).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('grocery-item-error')).toHaveCount(0);
    await test.step(
      'Navigate while the reply is held',
      async () => {
        await page.getByRole('button', { name: 'Close grocery list', exact: true }).click();
        await page.getByTestId('next-week').click();
      },
      { timeout: 5000 }
    );
    await expect(page.getByRole('heading', { name: 'May 11 — 17', exact: true })).toBeVisible();
    const reply = page.waitForResponse(
      (response) =>
        response.url().includes('/grocery/item') &&
        response.request().postDataJSON().clientMutationId === requests[1].clientMutationId
    );
    releaseSecond();
    await reply;
    await expect.poll(() => groceryRows.snapshot(week).groceryState[pastaId]).toBe(false);
    expect(
      Object.values(groceryRows.snapshot('2026-05-11').groceryState).every(
        (value) => value === false
      )
    ).toBe(true);
    await page.getByRole('button', { name: 'Previous week', exact: true }).click();
    await page.getByTestId('grocery-tab').click();
    await expect(pasta).toHaveAttribute('aria-checked', 'false');
    await expect(beef).toHaveAttribute('aria-checked', 'true');
  } finally {
    releaseFirst();
    releaseSecond();
  }
});

test.describe('Grocery List — everyday extras', () => {
  test('adds a distinct extra from the bottom composer and preserves it after reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 500 });
    const suggestionRequests: string[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        new URL(request.url()).pathname === '/api/grocery-extras/suggestions'
      ) {
        suggestionRequests.push(request.url());
      }
    });
    await setupGroceryPage(page);
    const composer = page.getByTestId('grocery-extra-composer');
    await expect(composer).toBeVisible();
    await expect(composer.getByRole('combobox')).toHaveCount(0);
    const input = composer.getByRole('textbox', { name: 'Add an extra' });
    await input.fill('Coffee');
    await page.waitForTimeout(300);
    expect(suggestionRequests).toEqual([]);
    await expect(composer.getByRole('listbox')).toHaveCount(0);
    await composer.getByRole('button', { name: 'Add' }).click();
    const toast = page.getByTestId('toast');
    await expect(toast).toContainText('Saved to Grocery');
    await expect(toast).toBeInViewport();
    await expect(input).toBeFocused();
    await expect(page.getByTestId('grocery-extra-row')).toContainText('Coffee');
    await expect(page.getByTestId('grocery-extra-row').getByText('Extra')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('grocery-tab').click();
    await expect(page.getByTestId('grocery-extra-row')).toContainText('Coffee');
  });

  test('desktop keeps combobox semantics and suggestion tray behavior', async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.context().addCookies([
      {
        name: 'x-family-member-id',
        value: MOCK_IDS.MEMBER_ALEX,
        url: baseURL || 'http://127.0.0.1:3000',
      },
    ]);
    const ctx = await setupCommonRoutes(page);
    const schedule = builders.scheduleDays() as any;
    schedule.groceryItems = builders.groceryItems(['Pasta']);
    ctx.groceryRows.decorate(schedule);
    await mockNonCookingSchedule(page, schedule);
    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
    const composer = page.getByTestId('grocery-extra-composer');
    await expect(composer).toBeVisible({ timeout: 10_000 });
    const input = composer.getByRole('combobox', { name: 'Add an extra' });
    await input.fill('Milk');
    await composer.getByRole('button', { name: 'Add' }).click();
    const row = page.getByTestId('grocery-extra-row');
    await expect(row).toContainText('Milk');
    await row.getByRole('checkbox').click();

    await input.focus();
    const suggestionReply = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === '/api/grocery-extras/suggestions' &&
        response.status() === 200
    );
    await input.fill('mi');
    await suggestionReply;
    const listbox = composer.getByRole('listbox');
    await expect(listbox).toBeVisible();
    await expect(listbox.getByRole('option')).toHaveCount(1);
    await expect(listbox.getByRole('option').first()).toContainText('Milk');
    await input.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'grocery-extra-option-0');
    await input.press('Enter');
    await expect(input).toHaveValue('Milk');
    await expect(listbox).toHaveCount(0);
  });

  test('checks, renames, recategorizes, and deletes only the selected occurrence', async ({
    page,
  }) => {
    await setupGroceryPage(page);
    const composer = page.getByTestId('grocery-extra-composer');
    await composer.getByRole('textbox', { name: 'Add an extra' }).fill('Milk');
    await composer.getByRole('button', { name: 'Add' }).click();
    const row = page.getByTestId('grocery-extra-row');
    await row.getByRole('checkbox').click();
    const groceryHeader = page.getByTestId('aisle-section-Grocery').getByRole('button').first();
    await expect(groceryHeader).toHaveAttribute('aria-expanded', 'false');
    await groceryHeader.click();
    await expect(groceryHeader).toHaveAttribute('aria-expanded', 'true');
    await expect(row.getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');
    await row.getByRole('button', { name: 'Edit Milk' }).click();
    const editor = row.getByRole('textbox', { name: 'Extra name' });
    const save = row.getByRole('button', { name: 'Save' });
    await expect(row.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await editor.fill('Oat milk');
    await save.click();
    await expect(row).toContainText('Oat milk');
    await row.getByRole('button', { name: /Change section/ }).click();
    await row.getByRole('button', { name: 'Pantry' }).click();
    await row.getByRole('button', { name: 'Edit Oat milk' }).click();
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(row).toHaveCount(0);
  });
});

test.describe('Grocery List — category reclassification', () => {
  test('failed category PATCH preserves the item and a successful retry survives reconciliation', async ({
    page,
  }) => {
    const { categoryOverrides } = await setupGroceryPage(page);
    let attempts = 0;
    await page.route('**/api/ingredients/beef/category', async (route) => {
      attempts += 1;
      if (attempts === 1) {
        await route.fulfill({ status: 500 });
      } else {
        await route.fallback();
      }
    });
    const source = page.getByTestId('aisle-section-Meat');
    await source.getByTestId('reclassify-btn').click();
    await page.getByTestId('section-option-Produce').click();
    await expect(source.getByTestId('reclassify-error')).toBeVisible();
    await expect(source.getByTestId('grocery-item-checkbox')).toHaveAttribute(
      'aria-checked',
      'false'
    );
    await expect(page.getByTestId('aisle-section-Produce')).toHaveCount(0);
    expect(categoryOverrides.beef).toBeUndefined();
    await expect(page.getByTestId('section-option-Produce')).toBeEnabled();
    await page.getByTestId('section-option-Produce').click();
    await expect(source).toHaveCount(0);
    await expect(
      page.getByTestId('aisle-section-Produce').getByTestId('grocery-item-checkbox')
    ).toHaveAttribute('aria-checked', 'false');
    expect(attempts).toBe(2);
    expect(categoryOverrides.beef).toBe('Produce');

    await page.reload();
    await page.getByTestId('grocery-tab').click();
    await expect(
      page.getByTestId('aisle-section-Produce').getByTestId('grocery-item-checkbox')
    ).toBeVisible();
    await expect(source).toHaveCount(0);
  });
});

test.describe('grocery recipe sources en 390', () => {
  test.use({ appLocale: 'en' });
  test('uses loaded names, resolves lunch-only titles and keeps known subtotals and shopping actions without retired warnings', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.context().addCookies([
      {
        name: 'x-family-member-id',
        value: MOCK_IDS.MEMBER_ALEX,
        url: process.env.BASE_URL || 'http://127.0.0.1:3000',
      },
    ]);
    await setupCommonRoutes(page);
    const loadedName = 'Family lasagna with vegetables for an unhurried Sunday supper';
    const loaded = MOCK_IDS.RECIPE_LASAGNA;
    const lunch = MOCK_IDS.RECIPE_SPAGHETTI;
    const schedule = builders.scheduleDays() as any;
    schedule.days[2].plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({ id: loaded, name: loadedName }),
      status: 0,
    });
    schedule.groceryItems = [
      {
        rowId: fixtureGroceryId('pasta'),
        rowVersion: '1',
        weekStartDate: schedule.weekStartDate,
        demandIdentity: 'fixture:pasta',
        source: 'recipe',
        displayName: 'pasta',
        normalizedKey: 'pasta',
        section: 'Pantry',
        quantity: scalarQuantity(400),
        unitText: 'g',
        quantityComplete: false,
        checkReviewReason: 'prior_amount_unknown',
        recipeIds: [loaded, lunch, lunch],
      },
    ];
    schedule.groceryState = { [fixtureGroceryId('pasta')]: true };
    schedule.groceryListVersion = '1';
    await mockNonCookingSchedule(page, schedule);
    let loadedGets = 0;
    let lunchGets = 0;
    await page.route(`**/api/recipes/${loaded}`, (route) => {
      loadedGets++;
      return route.fallback();
    });
    await page.route(`**/api/recipes/${lunch}`, (route) => {
      lunchGets++;
      return route.fulfill({
        json: {
          recipe: builders.recipe({
            id: lunch,
            name: 'Lunch-only pasta',
            servings: 2,
            ingredients: ['200 g pasta'],
          }),
          updatedAt: '2026-05-04T12:00:00Z',
        },
      });
    });
    await page.goto('/planner');
    await page.getByTestId('grocery-tab').click();
    const aisle = page.getByTestId('aisle-section-Pantry').locator('button').first();
    await expect(aisle).toHaveAttribute('aria-expanded', 'false');
    await aisle.click();
    const writes: string[] = [];
    page.on('request', (request) => {
      if (
        !['GET', 'HEAD'].includes(request.method()) &&
        new URL(request.url()).pathname.startsWith('/api/')
      )
        writes.push(request.url());
    });
    const book = page.getByTestId('grocery-recipe-sources-toggle');
    await expect(book).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('400 g');
    await expect(
      page.getByText(/Review amounts|Vérifier les quantités/, { exact: true })
    ).toHaveCount(0);
    await book.focus();
    await book.press('Enter');
    await expect(book).toBeFocused();
    await expect(page.getByRole('link', { name: loadedName, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Lunch-only pasta', exact: true })).toBeVisible();
    await expect(
      page.getByTestId('grocery-recipe-sources-region').getByRole('listitem')
    ).toHaveCount(2);
    expect(loadedGets).toBe(0);
    expect(lunchGets).toBe(1);
    const sourceHref = await page
      .getByRole('link', { name: 'Lunch-only pasta', exact: true })
      .getAttribute('href');
    const sourceUrl = new URL(sourceHref!, page.url());
    expect(sourceUrl.pathname).toBe('/recipes');
    expect(sourceUrl.searchParams.get('open')).toBe(lunch);
    expect(sourceUrl.searchParams.get('reviewAmounts')).toBe('true');
    expect(sourceUrl.searchParams.get('sourceGroceryWeekOffset')).toBe('0');
    expect(sourceUrl.searchParams.get('sourceGroceryReferenceWeekStartDate')).toBe(
      String(schedule.calendar.referenceWeekStartDate).slice(0, 10)
    );
    await expect(page.getByTestId('reclassify-btn')).toBeVisible();
    expect(writes).toEqual([]);
    await page.getByRole('link', { name: 'Lunch-only pasta', exact: true }).click();
    await expect(page.getByTestId('recipe-detail-name')).toContainText('Lunch-only pasta');
    await expect(page.getByTestId('action-add-to-day')).toHaveCount(0);
    await expect(page.getByTestId('recipe-ingredient-projection')).toHaveCount(0);
    await expect(page.getByTestId('action-begin-planning')).toHaveAccessibleName('Plan');
    expect(writes).toEqual([]);
    await page.getByTestId('action-begin-planning').click();
    await expect(page.getByTestId('action-add-to-day')).toBeEnabled();
    await expect(page.getByTestId('action-change-day')).toBeVisible();
    await expect(page.getByTestId('action-cooks-mode')).toBeVisible();
    expect(writes).toEqual([]);
    await page.getByTestId('action-close-sheet').click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/planner' &&
        url.searchParams.get('weekOffset') === '0' &&
        url.searchParams.get('referenceWeekStartDate') ===
          String(schedule.calendar.referenceWeekStartDate).slice(0, 10)
    );
    await expect(page.getByTestId('grocery-checklist')).toBeVisible();
    const returnedAisle = page.getByTestId('aisle-section-Pantry').locator('button').first();
    await expect(returnedAisle).toHaveAttribute('aria-expanded', 'false');
    await returnedAisle.click();
    await expect(page.getByTestId('grocery-item-checkbox')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('grocery-check-review')).toHaveCount(0);
    await expect(page.getByTestId('grocery-amount-review')).toHaveCount(0);
    await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('400 g');
    await expect(
      page.getByText(/Review amounts|Vérifier les quantités/, { exact: true })
    ).toHaveCount(0);
    expect(writes).toEqual([]);
  });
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
    Object.assign(groceryState, publishedState);
    publishedVersion = '2';
    await triggerGroceryUpdated();
    await expect(pastaItem).toBeVisible();
    await expect(pastaItem).toHaveAttribute('aria-checked', 'true');
    await expect(beefItem).toHaveAttribute('aria-checked', 'true');
    await expect(cheeseItem).toHaveAttribute('aria-checked', 'false');
    await expect(page.getByTestId('grocery-item-checkbox')).toHaveCount(4);
    await expect(page).toHaveURL(selectedUrl);
    await expect(page.getByRole('heading', { name: 'May 11 — 17', exact: true })).toBeVisible();
    expect(navigations).toEqual([]);
  });
});

test('a refused pre-restore grocery check refreshes the generation before a deliberate new check', async ({
  page,
  baseURL,
}) => {
  const { groceryRows: initialRows } = await setupCommonRoutes(page);
  await page
    .context()
    .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! }]);
  const schedule = {
    ...builders.scheduleDays(),
    groceryItems: builders.groceryItems(['Onion']),
    presentationVersion: '9',
  };
  initialRows.decorate(schedule);
  const week = schedule.weekStartDate;
  if (!week) throw new Error('Expected schedule.weekStartDate');
  const row = initialRows.snapshot(week).groceryItems[0];
  if (!row) throw new Error('Expected initial grocery row');
  const oldEpoch = initialRows.snapshot(week).presentationEpoch;
  for (let index = 0; index < 8; index++) {
    expect(
      initialRows.mutate(week, 'item', {
        rowId: row.rowId,
        expectedRowVersion: '1',
        weekStartDate: week,
        checked: false,
        clientMutationId: `09000000-0000-4000-8000-${String(index + 20).padStart(12, '0')}`,
        expectedPresentationEpoch: oldEpoch,
      }).status
    ).toBe(200);
  }
  let restored = false;
  let freshReads = 0;
  const writes: Record<string, unknown>[] = [];
  await page.route(
    (url) => url.pathname === '/api/schedule',
    (route) => {
      if (restored) freshReads++;
      return route.fulfill({ json: { data: { ...schedule, ...initialRows.snapshot(week) } } });
    }
  );
  page.on('request', (request) => {
    if (request.method() === 'PATCH' && new URL(request.url()).pathname.endsWith('/grocery/item'))
      writes.push(request.postDataJSON());
  });
  await mockSseWithConnectedSchedule(page, { ...schedule, ...initialRows.snapshot(week) } as any);
  await page.goto('/planner?tab=grocery');
  await page.getByTestId('grocery-tab').click();
  const checkbox = page.getByTestId('grocery-item-checkbox');
  await expect(checkbox).toHaveCount(1);
  const restoreStatus = await page.evaluate(async () => {
    const saved = await (
      await fetch('/api/management/recovery/snapshots', { method: 'POST' })
    ).json();
    return (await fetch(`/api/management/recovery/restore/${saved.snapshotId}`, { method: 'POST' }))
      .status;
  });
  expect(restoreStatus).toBe(200);
  restored = true;
  const newEpoch = initialRows.snapshot(week).presentationEpoch;
  expect(newEpoch).not.toBe(oldEpoch);
  await checkbox.click();
  await expect.poll(() => freshReads).toBeGreaterThan(0);
  await expect(checkbox).toHaveAttribute('aria-checked', 'false');
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ expectedPresentationEpoch: oldEpoch, expectedRowVersion: '1' });
  await checkbox.click();
  await expect(checkbox).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('grocery-item-error')).toHaveCount(0);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({ expectedPresentationEpoch: newEpoch, expectedRowVersion: '1' });
  expect(initialRows.snapshot(week).groceryState[row.rowId]).toBe(true);
});

test('Grocery checklist persists state across refresh', async ({ page, baseURL }) => {
  const TODAY = toDateStr(currentMonday());
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: baseURL || 'http://127.0.0.1:3000',
      httpOnly: true,
    },
  ]);
  const control = await setupCommonRoutes(page);
  const thisMonday = currentMonday();
  const UTILITY_GROCERY_INGREDIENTS = ['Pasta Sheets', 'Ground Beef', 'Tomato Sauce', 'Ricotta'];
  const UTILITY_GROCERY_SECTION_MAP: Record<string, string> = {
    'Pasta Sheets': 'Pantry',
    'Ground Beef': 'Meat',
    'Tomato Sauce': 'Pantry',
    Ricotta: 'Dairy & Eggs',
  };
  const schedule = {
    ...builders.scheduleDays(),
    locked: true,
    status: 2,
    days: Array.from({ length: 7 }, (_, i) => {
      const date = new Date(thisMonday);
      date.setUTCDate(thisMonday.getUTCDate() + i);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
        date: toDateStr(date),
        recipe:
          toDateStr(date) === TODAY
            ? builders.scheduleRecipe({
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Test Lasagna',
                ingredients: UTILITY_GROCERY_INGREDIENTS,
              })
            : null,
      };
    }),
    groceryItems: builders.groceryItems(UTILITY_GROCERY_INGREDIENTS, UTILITY_GROCERY_SECTION_MAP),
  };
  control.groceryRows.decorate(schedule);
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      control.groceryRows.decorate(schedule);
      return route.fulfill({ status: 200, json: { data: schedule } });
    }
  );
  await mockSseWithConnectedSchedule(page, schedule as any);
  await page.route(
    (url) => url.pathname.startsWith('/api/schedule/') && url.pathname.endsWith('/grocery/item'),
    async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      const result = control.groceryRows.mutate(
        String(schedule.weekStartDate),
        'item',
        route.request().postDataJSON()
      );
      control.groceryRows.decorate(schedule);
      return route.fulfill(result);
    }
  );
  await page.goto('/planner');
  await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 15_000 });

  const itemName = 'Tomato Sauce';
  await page.getByTestId('grocery-tab').click();
  const checklist = page.getByTestId('grocery-checklist');
  await expect(checklist).toBeVisible();
  await expect(page.getByText('Your list is empty')).not.toBeVisible();

  const firstItem = checklist.getByRole('checkbox', { name: itemName, exact: true });
  await expect(firstItem).toBeVisible({ timeout: 10_000 });
  await expect(firstItem).toHaveAttribute('aria-checked', 'false');
  await expect(firstItem).toHaveAttribute('data-state', 'unchecked');

  const groceryPatchRequest = page.waitForRequest(
    (request) =>
      request.method() === 'PATCH' && request.url().includes('/api/schedule/0/grocery/item')
  );
  const groceryPatchResponse = page.waitForResponse(
    (response) =>
      response.request().method() === 'PATCH' &&
      new URL(response.url()).pathname === '/api/schedule/0/grocery/item'
  );
  await firstItem.click({ delay: 100 });
  await groceryPatchRequest;
  expect((await groceryPatchResponse).status()).toBe(200);
  const persisted = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')).json())
        .data
  );
  const savedRow = persisted.groceryItems.find((item: any) => item.displayName === itemName);
  expect(savedRow).toBeDefined();
  expect(persisted.groceryState[savedRow.rowId]).toBe(true);
  await expect(firstItem).toBeChecked();
  await expect(firstItem).toHaveAttribute('aria-checked', 'true');

  await page.reload();
  await expect(page.locator(`[data-date="${TODAY}"]`)).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('grocery-tab').click();
  await expect(checklist).toBeVisible({ timeout: 10_000 });
  const pantrySection = checklist.getByTestId('aisle-section-Pantry');
  const refreshedItem = pantrySection.getByRole('checkbox', { name: itemName, exact: true });
  await expect(refreshedItem).toBeVisible({ timeout: 10_000 });
  await expect(refreshedItem).toBeChecked();
  await expect(refreshedItem).toHaveAttribute('aria-checked', 'true');
});

test('browser back and Close from grocery source detail restore Grocery tab and source week', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await setupCommonRoutes(page);
  const lunch = MOCK_IDS.RECIPE_SPAGHETTI;
  const schedule = builders.scheduleDays() as any;
  schedule.groceryItems = [
    {
      rowId: fixtureGroceryId('pasta'),
      rowVersion: '1',
      weekStartDate: schedule.weekStartDate,
      demandIdentity: 'fixture:pasta',
      source: 'recipe',
      displayName: 'pasta',
      normalizedKey: 'pasta',
      section: 'Pantry',
      quantity: scalarQuantity(400),
      unitText: 'g',
      quantityComplete: true,
      recipeIds: [lunch],
    },
  ];
  schedule.groceryState = { [fixtureGroceryId('pasta')]: false };
  schedule.groceryListVersion = '1';
  await mockNonCookingSchedule(page, schedule);
  await page.route(`**/api/recipes/${lunch}`, (route) =>
    route.fulfill({
      json: {
        recipe: builders.recipe({
          id: lunch,
          name: 'Lunch-only pasta',
          servings: 2,
          ingredients: ['200 g pasta'],
        }),
        updatedAt: '2026-05-04T12:00:00Z',
      },
    })
  );

  const writes: string[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (
      !['GET', 'HEAD'].includes(request.method()) &&
      pathname.startsWith('/api/') &&
      pathname !== '/api/recipes/search'
    ) {
      writes.push(request.url());
    }
  });

  await page.goto('/home');
  await page.getByTestId('nav-item-planner').click();
  await expect(page).toHaveURL(/\/planner/);
  await page.getByTestId('grocery-tab').click();

  const ensureSourcesVisible = async () => {
    const aisle = page.getByTestId('aisle-section-Pantry').locator('button').first();
    if ((await aisle.getAttribute('aria-expanded')) === 'false') {
      await aisle.click();
    }
    await page.getByTestId('grocery-recipe-sources-toggle').click();
    await page.getByRole('link', { name: 'Lunch-only pasta', exact: true }).click();
  };

  await ensureSourcesVisible();

  await expect(page.getByTestId('recipe-detail-name')).toContainText('Lunch-only pasta');

  await page.goBack();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/planner' &&
      url.searchParams.get('weekOffset') === '0' &&
      url.searchParams.get('referenceWeekStartDate') ===
        String(schedule.calendar.referenceWeekStartDate).slice(0, 10)
  );
  await expect(page.getByTestId('grocery-checklist')).toBeVisible();

  await ensureSourcesVisible();
  await expect(page.getByTestId('recipe-detail-name')).toContainText('Lunch-only pasta');

  await page.reload();
  await expect(page.getByTestId('recipe-detail-name')).toContainText('Lunch-only pasta');
  await page.getByTestId('action-begin-planning').click();
  await expect(page.getByTestId('action-add-to-day')).toBeEnabled();

  await page.goBack();
  await expect(page).toHaveURL(/\/planner/);
  await expect(page.getByTestId('grocery-checklist')).toBeVisible();

  await ensureSourcesVisible();
  await expect(page.getByTestId('recipe-detail-name')).toContainText('Lunch-only pasta');
  await page.getByTestId('action-close-sheet').click();
  await expect(page).toHaveURL(/\/planner/);
  await expect(page.getByTestId('grocery-checklist')).toBeVisible();
  expect(writes).toEqual([]);
});

test.describe('Grocery List — two-shopper conflict reconciliation', () => {
  test('convergent 409 on recipe row and extra resolves silently without extra schedule read', async ({
    page,
  }) => {
    const { groceryRows } = await setupGroceryPage(page);
    const week = '2026-05-04';
    const pastaId = fixtureGroceryId('Pasta');
    let scheduleReadsAfterTap = 0;

    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (route.request().method() === 'GET') scheduleReadsAfterTap += 1;
        await route.fallback();
      }
    );

    await page.route('**/api/schedule/*/grocery/item**', async (route) => {
      const body = route.request().postDataJSON();
      if (route.request().method() !== 'PATCH' || body.rowId !== pastaId) {
        return route.fallback();
      }
      const otherShopper = groceryRows.mutate(week, 'item', {
        rowId: pastaId,
        weekStartDate: week,
        checked: true,
        expectedRowVersion: body.expectedRowVersion,
        clientMutationId: '22222222-2222-4222-8222-222222222222',
      });
      await route.fulfill({
        status: 409,
        json: {
          code: 'grocery_conflict',
          absent: false,
          current: otherShopper.json,
        },
      });
    });

    scheduleReadsAfterTap = 0;
    const pasta = page.locator(`[data-row-id="${pastaId}"]`);
    await pasta.click();
    await expect(pasta).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('grocery-item-error')).toHaveCount(0);
    expect(scheduleReadsAfterTap).toBe(0);

    const composer = page.getByTestId('grocery-extra-composer');
    await composer.getByRole('textbox', { name: 'Add an extra' }).fill('Coffee');
    await composer.getByRole('button', { name: 'Add' }).click();
    const extraRow = page.getByTestId('grocery-extra-row');
    await expect(extraRow).toContainText('Coffee');

    await page.route(
      (url) => /^\/api\/grocery-extras\/[^/]+$/.test(url.pathname),
      async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        const id = new URL(route.request().url()).pathname.split('/').at(-1)!;
        await route.fulfill({
          status: 409,
          json: {
            message: 'Changed elsewhere.',
            absent: false,
            current: {
              id,
              lineageId: id,
              name: 'Coffee',
              normalizedKey: 'coffee',
              grocerySection: 'Grocery',
              checked: true,
              occurrenceWeekStartDate: week,
              readOnly: false,
              source: 'extra',
              version: 2,
            },
          },
        });
      }
    );

    const extraCheckbox = extraRow.getByTestId('grocery-extra-checkbox');
    await extraCheckbox.click();
    const groceryHeader = page.getByTestId('aisle-section-Grocery').getByRole('button').first();
    if ((await groceryHeader.getAttribute('aria-expanded')) === 'false') {
      await groceryHeader.click();
    }
    await expect(extraCheckbox).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('grocery-extra-error')).toHaveCount(0);
    await expect(page.getByTestId('grocery-checklist').getByRole('alert')).toHaveCount(0);
  });

  test('check-only version-drift 409 silently retries once and persists checked state', async ({
    page,
  }) => {
    const { groceryRows } = await setupGroceryPage(page);
    const week = '2026-05-04';
    const pastaId = fixtureGroceryId('Pasta');
    const requests: Array<{
      expectedRowVersion: string;
      clientMutationId: string;
      checked: boolean;
    }> = [];

    await page.route('**/api/schedule/*/grocery/item**', async (route) => {
      const body = route.request().postDataJSON();
      if (route.request().method() !== 'PATCH' || body.rowId !== pastaId) {
        return route.fallback();
      }
      requests.push(body);
      if (requests.length === 1) {
        const snapshot = groceryRows.snapshot(week);
        const currentRows = snapshot.groceryItems.map((row) =>
          row.rowId === pastaId ? { ...row, rowVersion: '3' } : row
        );
        await route.fulfill({
          status: 409,
          json: {
            code: 'grocery_conflict',
            absent: false,
            current: {
              weekStartDate: week,
              listVersion: '3',
              presentationVersion: '0',
              presentationEpoch: '00000000-0000-0000-0000-000000000000',
              rowId: pastaId,
              rowVersion: '3',
              checked: false,
              checks: snapshot.groceryState,
              rows: currentRows,
            },
          },
        });
        return;
      }

      const snapshot = groceryRows.snapshot(week);
      const updatedChecks = { ...snapshot.groceryState, [pastaId]: body.checked };
      const updatedRows = snapshot.groceryItems.map((row) =>
        row.rowId === pastaId ? { ...row, rowVersion: '4' } : row
      );
      await route.fulfill({
        status: 200,
        json: {
          weekStartDate: week,
          listVersion: '4',
          presentationVersion: '0',
          presentationEpoch: '00000000-0000-0000-0000-000000000000',
          rowId: pastaId,
          rowVersion: '4',
          checked: body.checked,
          checks: updatedChecks,
          rows: updatedRows,
        },
      });
    });

    const pasta = page.locator(`[data-row-id="${pastaId}"]`);
    await pasta.click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]?.expectedRowVersion).toBe('3');
    expect(requests[1]?.clientMutationId).not.toBe(requests[0]?.clientMutationId);
    expect(requests[1]?.checked).toBe(true);
    await expect(pasta).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('grocery-item-error')).toHaveCount(0);
  });

  test('quantity-changed 409 updates displayed quantity, stays unchecked, and shows Updated · Tap to check', async ({
    page,
  }) => {
    const { groceryRows } = await setupGroceryPage(page);
    const week = '2026-05-04';
    const pastaId = fixtureGroceryId('Pasta');
    const requests: Array<{ expectedRowVersion: string; checked: boolean }> = [];

    await page.route('**/api/schedule/*/grocery/item**', async (route) => {
      const body = route.request().postDataJSON();
      if (route.request().method() !== 'PATCH' || body.rowId !== pastaId) {
        return route.fallback();
      }
      requests.push(body);
      const snapshot = groceryRows.snapshot(week);
      const updatedQuantity = scalarQuantity(600);
      const updatedRows = snapshot.groceryItems.map((row) =>
        row.rowId === pastaId
          ? {
              ...row,
              rowVersion: '3',
              quantity: updatedQuantity,
              unitText: 'g',
              quantityComplete: true,
            }
          : row
      );
      if (requests.length === 1) {
        await route.fulfill({
          status: 409,
          json: {
            code: 'grocery_conflict',
            absent: false,
            current: {
              weekStartDate: week,
              listVersion: '3',
              presentationVersion: '0',
              presentationEpoch: '00000000-0000-0000-0000-000000000000',
              rowId: pastaId,
              rowVersion: '3',
              checked: false,
              checks: snapshot.groceryState,
              rows: updatedRows,
            },
          },
        });
        return;
      }

      await route.fulfill({
        status: 200,
        json: {
          weekStartDate: week,
          listVersion: '4',
          presentationVersion: '0',
          presentationEpoch: '00000000-0000-0000-0000-000000000000',
          rowId: pastaId,
          rowVersion: '4',
          checked: body.checked,
          checks: { ...snapshot.groceryState, [pastaId]: body.checked },
          rows: updatedRows.map((row) =>
            row.rowId === pastaId ? { ...row, rowVersion: '4' } : row
          ),
        },
      });
    });

    const pasta = page.locator(`[data-row-id="${pastaId}"]`);
    await pasta.click();
    await expect(pasta).toHaveAttribute('aria-checked', 'false');
    await expect(pasta.getByTestId('grocery-item-quantity-hint')).toHaveText('(600 g)');
    await expect(pasta.getByTestId('grocery-item-error')).toHaveText('Updated · Tap to check');
    expect(requests).toHaveLength(1);

    await pasta.click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]?.expectedRowVersion).toBe('3');
    expect(requests[1]?.checked).toBe(true);
    await expect(pasta).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('grocery-item-error')).toHaveCount(0);
  });

  test('genuine 500 error reverts unchecked with Couldn’t save · Tap to retry and retries without inverting', async ({
    page,
  }) => {
    await setupGroceryPage(page);
    const pastaId = fixtureGroceryId('Pasta');
    const requests: Array<{ checked: boolean }> = [];

    await page.route('**/api/schedule/*/grocery/item**', async (route) => {
      const body = route.request().postDataJSON();
      if (route.request().method() !== 'PATCH' || body.rowId !== pastaId) {
        return route.fallback();
      }
      requests.push(body);
      if (requests.length === 1) {
        await route.fulfill({ status: 500, json: { message: 'Server error' } });
        return;
      }
      await route.fallback();
    });

    const pasta = page.locator(`[data-row-id="${pastaId}"]`);
    await pasta.click();
    await expect(pasta).toHaveAttribute('aria-checked', 'false');
    await expect(pasta.getByTestId('grocery-item-error')).toHaveText(
      "Couldn't save · Tap to retry"
    );

    await pasta.click();
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[1]?.checked).toBe(true);
    await expect(pasta).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('grocery-item-error')).toHaveCount(0);
  });
});
