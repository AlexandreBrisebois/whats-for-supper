import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';
import { groceryChecked } from './supper-grocery';
import { settingsFixture, fixture } from './helpers/supper-servings-helpers';

test('Settings portions use persisted family size, preserve explicit five, and reset equal-five source', async ({
  page,
}) => {
  const { section, read } = await settingsFixture(page);
  const automatic = section.getByTestId('usual-portions-automatic');
  const display = section.getByTestId('usual-portions-display');
  await expect(automatic).toBeChecked();
  await expect(display).toHaveText('2 portions');
  await expect(section.getByTestId('save-usual-portions')).toHaveCount(0);
  await page.getByTestId('add-member-trigger').click();
  for (const name of ['Sam', 'Pat']) {
    await page.getByTestId('family-name-input').fill(name);
    await page.getByTestId('add-member-submit').click();
    await expect(page.getByTestId('family-name-input')).toHaveValue('');
  }
  await expect(display).toHaveText('4 portions');
  await automatic.uncheck();
  const input = section.getByTestId('usual-portions-input');
  await input.fill('5');
  const committed = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings'
  );
  await input.blur();
  const response = await committed;
  expect(response.ok()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({ defaultServings: 5, days: [] });
  await expect(section.getByText('Saved', { exact: true })).toHaveCount(0);
  await page.getByTestId('family-name-input').fill('Lee');
  await page.getByTestId('add-member-submit').click();
  await expect(page.getByTestId('family-name-input')).toHaveValue('');
  await expect(input).toHaveValue('5');
  expect(await read()).toMatchObject({ defaultServingsSource: 'explicit', defaultServings: 5 });
  await page.reload();
  await expect(automatic).not.toBeChecked();
  await expect(input).toHaveValue('5');
  const before = await read();
  const resetCommitted = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings'
  );
  await automatic.check();
  await resetCommitted;
  await expect(display).toHaveText('5 portions');
  const after = await read();
  expect(after).toMatchObject({ defaultServingsSource: 'family', defaultServings: 5 });
  expect(after.version).not.toBe(before.version);
});

test('Settings portions retain invalid drafts and explicit values during roster failure', async ({
  page,
}) => {
  const { section, read } = await settingsFixture(page);
  await section.getByTestId('usual-portions-automatic').uncheck();
  const input = section.getByTestId('usual-portions-input');
  for (const value of ['0', '-1', '1.5', '2147483648']) {
    await input.fill(value);
    await expect(input).toHaveValue(value);
    await expect(section.getByRole('alert')).toBeVisible();
  }
  await input.fill('7');
  const firstSave = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings'
  );
  await input.blur();
  await firstSave;
  await page.route('**/api/family', async (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status: 503,
          // CI uses a cross-origin API; expose the header so Kiota can avoid backoff.
          headers: { 'Retry-After': '0', 'Access-Control-Expose-Headers': 'Retry-After' },
          json: { message: 'Roster unavailable' },
        })
      : route.fallback()
  );
  await page.reload();
  await expect(input).toHaveValue('7');
  await expect(input).toBeEnabled();
  await expect(section.getByRole('button', { name: 'Retry family list' })).toBeVisible();
  await input.fill('5');
  const secondSave = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings'
  );
  await input.blur();
  await secondSave;
  expect(await read()).toMatchObject({ defaultServingsSource: 'explicit', defaultServings: 5 });
});

test('Settings portions reconcile a dropped acknowledgement without replaying a write', async ({
  page,
}) => {
  const { control, section, read } = await settingsFixture(page);
  let writes = 0;
  page.on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/schedule/servings')
      writes++;
  });
  await section.getByTestId('usual-portions-automatic').uncheck();
  const input = section.getByTestId('usual-portions-input');
  await input.fill('5');
  control.loseNextSaveReply();
  await input.blur();
  // The lost reply is reconciled automatically: no manual Review gate, no routine Saved notice.
  await expect.poll(async () => (await read()).defaultServings).toBe(5);
  await expect(section.getByRole('button', { name: 'Review current portions' })).toHaveCount(0);
  await expect(section.getByText('Saved', { exact: true })).toHaveCount(0);
  await expect(input).toHaveValue('5');
  expect(await read()).toMatchObject({ defaultServingsSource: 'explicit', defaultServings: 5 });
  expect(writes).toBe(1);
});

test('Settings portions protect a dirty baseline across a concurrent membership update', async ({
  page,
}) => {
  const { section, read } = await settingsFixture(page);
  await section.getByTestId('usual-portions-automatic').uncheck();
  const input = section.getByTestId('usual-portions-input');
  await input.focus();
  await input.fill('7');
  await page.evaluate(async () => {
    const response = await fetch('/api/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Concurrent member' }),
    });
    if (!response.ok) throw new Error(`add concurrent member ${response.status}`);
    window.dispatchEvent(new Event('focus'));
  });
  await expect(section.getByText('Current saved portions: 3 (Family size)')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Review current portions' })).toHaveCount(0);
  await expect(input).toHaveValue('7');
  const current = await read();
  const committed = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings'
  );
  await input.blur();
  expect((await committed).request().postDataJSON()).toMatchObject({
    expectedVersion: current.version,
    defaultServings: 7,
    days: [],
  });
});

test('Settings portions late reads cannot replace the newest authoritative count', async ({
  page,
}) => {
  const { section } = await settingsFixture(page);
  const captured = await page.evaluate(async () =>
    (await fetch('/api/schedule/servings?weekOffset=0')).json()
  );
  let release!: () => void;
  const blocked = new Promise<void>((done) => {
    release = done;
  });
  let seen = 0;
  await page.route('**/api/schedule/servings?**', async (route) => {
    if (route.request().method() !== 'GET' || ++seen !== 1) return route.fallback();
    await blocked;
    await route.fulfill({ json: captured });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => seen).toBeGreaterThan(0);
  await page.evaluate(async () => {
    await fetch('/api/family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Later member' }),
    });
    window.dispatchEvent(new Event('focus'));
  });
  await expect(section.getByTestId('usual-portions-display')).toHaveText('3 portions');
  release();
  await expect(section.getByTestId('usual-portions-display')).toHaveText('3 portions');
});

test('Settings portions retain the draft after a real mock optimistic conflict', async ({
  page,
}) => {
  const { section } = await settingsFixture(page);
  await section.getByTestId('usual-portions-automatic').uncheck();
  const input = section.getByTestId('usual-portions-input');
  await input.fill('7');
  let competed = false;
  await page.route('**/api/schedule/servings', async (route) => {
    if (route.request().method() !== 'PUT' || competed) return route.fallback();
    competed = true;
    await page.evaluate(async () => {
      const baseline = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
      const other = await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceWeekStartDate: baseline.referenceWeekStartDate,
          weekOffset: baseline.weekOffset,
          expectedVersion: baseline.version,
          defaultServings: 5,
          days: [],
        }),
      });
      if (!other.ok) throw new Error(`competing save ${other.status}`);
    });
    return route.fallback();
  });
  const conflict = page.waitForResponse(
    (response) =>
      response.status() === 409 && new URL(response.url()).pathname === '/api/schedule/servings'
  );
  await input.blur();
  await conflict;
  await expect(section.getByRole('button', { name: 'Review current portions' })).toHaveCount(0);
  await expect(input).toHaveValue('7');
  await expect(section.getByText('Current saved portions: 5 (Your chosen total)')).toBeVisible();
  await expect(section.getByTestId('usual-portions-recovery')).toHaveClass(/bg-terracotta-50/);
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="usual-portions-section"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="usual-portions-section"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
    document.documentElement.style.fontSize = '32px';
  });
  await page.setViewportSize({ width: 320, height: 740 });
  expect(
    await section.evaluate(
      (el) =>
        document.documentElement.scrollWidth <= el.ownerDocument.documentElement.clientWidth + 1
    )
  ).toBe(true);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });
  await expect(input).toBeEnabled();
  await expect(section.getByText('Saved', { exact: true })).toHaveCount(0);
});

test('Settings portions display an actual empty family as unavailable through the generated client', async ({
  page,
}) => {
  const { section, read } = await settingsFixture(page);
  await page.evaluate(async () => {
    const members = (await (await fetch('/api/family')).json()).data as { id: string }[];
    for (const member of members) {
      const response = await fetch(`/api/family/${member.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`delete member ${response.status}`);
    }
    window.dispatchEvent(new Event('focus'));
  });
  expect(await read()).toMatchObject({ defaultServingsSource: 'family', defaultServings: null });
  await expect(
    section.getByText('Family size is unavailable. You can set usual portions.')
  ).toBeVisible();
  await section.getByTestId('usual-portions-automatic').uncheck();
  await section.getByTestId('usual-portions-input').fill('3');
  const savedExplicit = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings' &&
      response.ok()
  );
  await section.getByTestId('usual-portions-input').blur();
  await savedExplicit;
  expect(await read()).toMatchObject({ defaultServingsSource: 'explicit', defaultServings: 3 });
});

for (const locale of ['en', 'fr'] as const) {
  test.describe(`Settings portions ${locale} layout`, () => {
    test.use({ appLocale: locale });
    test(`Settings portions localized controls fit a 320px phone and 820px tablet in ${locale}`, async ({
      page,
    }, info) => {
      const { section } = await settingsFixture(page);
      for (const width of [320, 820]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(
          section.getByRole('heading', {
            name: locale === 'fr' ? 'Portions habituelles' : 'Usual portions',
          })
        ).toBeVisible();
        await section.getByTestId('usual-portions-automatic').uncheck();
        await section.getByTestId('usual-portions-input').fill('7');
        await section.getByTestId('usual-portions-input').focus();
        await expect(section.getByTestId('usual-portions-input')).toBeFocused();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        ).toBe(true);
        await section.screenshot({ path: info.outputPath(`settings-${locale}-${width}.png`) });
        await section.getByTestId('usual-portions-automatic').check();
      }
    });
  });
}

test('grocery PATCH mocks retain captured reference and guarded row/full-map bodies across rollover', async ({
  page,
}) => {
  await setupCommonRoutes(page, undefined, {
    supperServings: {
      knownRecipe: {
        id: MOCK_IDS.RECIPE_CARBONARA,
        basis: 2,
        quantity: 200,
        ingredient: 'pasta',
        unit: 'g',
      },
    },
  });
  await page.goto('/onboarding');
  const result = await page.evaluate(async (recipeId) => {
    const reference = '2026-04-27';
    const read = async (offset: number) =>
      (
        await (
          await fetch(`/api/schedule?weekOffset=${offset}&referenceWeekStartDate=${reference}`)
        ).json()
      ).data;
    const write = (suffix: string, body: unknown, capturedReference = reference) =>
      fetch(`/api/schedule/1/grocery${suffix}?referenceWeekStartDate=${capturedReference}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const assigned = await fetch(`/api/schedule/assign?referenceWeekStartDate=${reference}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekOffset: 1, dayIndex: 0, recipeId }),
    });
    if (!assigned.ok) throw new Error('Could not seed grocery row');
    const before = await read(1);
    const row = before.groceryItems.find((item: any) => item.normalizedKey === 'pasta');
    const itemStatus = (
      await write('/item', {
        rowId: row.rowId,
        weekStartDate: before.weekStartDate,
        expectedRowVersion: row.rowVersion,
        checked: true,
        clientMutationId: crypto.randomUUID(),
      })
    ).status;
    const item = await read(1);
    const mapStatus = (
      await write('', {
        weekStartDate: item.weekStartDate,
        expectedListVersion: item.groceryListVersion,
        checks: { [row.rowId]: false },
        clientMutationId: crypto.randomUUID(),
      })
    ).status;
    const map = await read(1);
    const legacy = await Promise.all(
      ['/item', ''].map(
        async (suffix) =>
          (
            await write(
              suffix,
              suffix ? { ingredientName: 'pasta', checked: true } : { pasta: true }
            )
          ).status
      )
    );
    const invalid = await Promise.all(
      ['/item', ''].map(async (suffix) => (await write(suffix, {}, '2026-04-28')).status)
    );
    return {
      itemStatus,
      item: item.groceryState[row.rowId],
      mapStatus,
      map: map.groceryState[row.rowId],
      week: map.weekStartDate,
      other: (await read(2)).groceryState,
      legacy,
      invalid,
    };
  }, MOCK_IDS.RECIPE_CARBONARA);
  expect(result).toEqual({
    itemStatus: 200,
    item: true,
    mapStatus: 200,
    map: false,
    week: '2026-05-04',
    other: {},
    legacy: [409, 409],
    invalid: [400, 400],
  });
});

test('saved portions return before refresh, then 600 g and one quiet check-reset explanation', async ({
  page,
}) => {
  const { schedule, writes } = await fixture(page);
  await expect(page.getByTestId('grocery-portions-updating')).not.toBeVisible({ timeout: 10000 });
  const notice = page
    .getByTestId('toast')
    .filter({ hasText: /Shopping list updated\. Items needing more are unchecked\./ });
  await expect(notice).toBeVisible();
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="toast"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="toast"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });
  const aisle = page.getByRole('button', { name: /Pantry/ });
  if ((await aisle.getAttribute('aria-expanded')) === 'false') await aisle.click();
  await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('600');
  expect(groceryChecked(schedule)).toBe(false);
  expect(groceryChecked(schedule, 'unrelated')).toBe(true);
  await expect(page.getByText(/more needed|\+400/)).toHaveCount(0);
  await page.getByTestId('grocery-item-checkbox').filter({ hasText: 'pasta' }).click();
  await expect.poll(() => groceryChecked(schedule)).toBe(true);
  // Interacting with the list clears the quiet notice without a manual Dismiss tap.
  await expect(notice).toHaveCount(0);
  expect(writes()).toBe(1);
});

test('a failed grocery refresh retains saved counts and Retry does not replay the save', async ({
  page,
}) => {
  const { writes, schedule, control } = await fixture(page, true, 'true', 'polling');
  await expect(page.getByText('Portions saved. Shopping list needs updating.')).toBeVisible({
    timeout: 10000,
  });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByTestId('grocery-portions-updating')).toBeVisible();
  control.finishRefresh();
  await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('600', {
    timeout: 10000,
  });
  expect(writes()).toBe(1);
  expect(groceryChecked(schedule)).toBe(false);
});
