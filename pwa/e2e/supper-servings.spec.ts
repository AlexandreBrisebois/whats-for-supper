import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { settingsFixture, fixture, draftFixture } from './helpers/supper-servings-helpers';

function groceryChecked(schedule: any, name = 'pasta') {
  const row = schedule.groceryItems.find((item: any) => item.normalizedKey === name);
  if (!row) throw new Error(`Missing fixture grocery row: ${name}`);
  return schedule.groceryState[row.rowId];
}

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

test('native Back pauses invalid drafts in a Hearth card until discard and does not trap later history', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page);
  await page.getByTestId('portion-input-2026-05-06').fill('0');
  await page.goBack();
  await expect(page.getByTestId('portions-departure')).toBeVisible();
  await expect(page.getByTestId('portions-save-continue')).toBeDisabled();
  await page.getByTestId('portions-discard').click();
  await expect(page).toHaveURL(/\/recipes$/);
  expect(bodies).toHaveLength(0);
  await page.goForward();
  await expect(page).toHaveURL(/\/planner$/);
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
});

test('reload retains the exact draft and captured baseline in a calm Garden notice without an automatic save', async ({
  page,
}) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  const capturedVersion = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')).json()).data
        .version
  );
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload();
  const restoredNotice = page.getByTestId('portions-restored');
  await expect(restoredNotice).toBeVisible();
  await expect(page.getByTestId('usual-portions')).toHaveCount(0);
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  expect(bodies).toHaveLength(0);
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies[0]).toMatchObject({
    expectedVersion: capturedVersion,
    days: [{ date: '2026-05-06', servings: 6 }],
  });
});
