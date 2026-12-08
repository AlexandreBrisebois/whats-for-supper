import { test, expect } from './fixtures';
import { setupCommonRoutes, builders, MOCK_IDS } from './mock-api';

test('four-portion preview keeps five saved portions and groceries unchanged', async ({ page }) => {
  const id = MOCK_IDS.RECIPE_SPAGHETTI;
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await setupCommonRoutes(page, builders.deploymentCalendar({ today: '2026-05-04' }), {
    sseMode: 'connected-once',
    supperServings: {
      knownRecipe: { id, basis: 2, quantity: 200, ingredient: 'pasta', unit: 'g' },
    },
  });
  await page.goto('/profile/settings');
  await page.getByTestId('usual-portions-automatic').uncheck();
  await page.getByTestId('usual-portions-input').fill('5');
  const savedPortions = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings' &&
      response.ok()
  );
  await page.getByTestId('usual-portions-input').blur();
  await savedPortions;
  await page.goto(`/recipes?open=${id}&addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04`);
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('500 g pasta');
  const writes: string[] = [];
  page.on('request', (request) => {
    if (!['GET', 'HEAD'].includes(request.method()))
      writes.push(request.method() + ' ' + new URL(request.url()).pathname);
  });
  await page.getByRole('button', { name: 'Preview 4 portions', exact: true }).click();
  await expect(page.getByTestId('recipe-ingredient-preview')).toContainText('400 g pasta');
  await expect(page.getByTestId('recipe-portion-context')).toHaveCount(0);
  await expect(page.getByTestId('recipe-servings')).toContainText('4 servings');
  expect(writes).toEqual([]);
  await expect(page.getByTestId('recipe-original-yield')).toContainText('2');
  await expect(page.getByRole('button', { name: 'Original quantities', exact: true })).toHaveCount(
    0
  );
  await expect(page.getByRole('button', { name: 'Planned quantities', exact: true })).toHaveCount(
    0
  );
  await expect(
    page.getByText('Preview only. Your plan and shopping list stay unchanged.', { exact: true })
  ).toHaveCount(0);
  await page.getByTestId('action-gear-menu').click();
  await expect(page.getByTestId('action-reset-view')).toHaveAccessibleName('Reset view');
  await page.getByTestId('action-reset-view').click();
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('500 g pasta');
  await expect(page.getByTestId('recipe-servings')).toHaveText('5 servings');
  await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('early preview survives initial target resolution, schedule hints and resume without writes', async ({
  page,
}) => {
  const id = MOCK_IDS.RECIPE_SPAGHETTI;
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await setupCommonRoutes(page, builders.deploymentCalendar({ today: '2026-05-04' }), {
    sseMode: 'connected-once',
    supperServings: {
      knownRecipe: { id, basis: 2, quantity: 200, ingredient: 'pasta', unit: 'g' },
    },
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let scheduleReads = 0;
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      scheduleReads++;
      await gate;
      await route.fallback();
    }
  );
  const writes: string[] = [];
  page.on('request', (request) => {
    if (
      !['GET', 'HEAD'].includes(request.method()) &&
      new URL(request.url()).pathname.startsWith('/api/')
    )
      writes.push(request.method() + ' ' + new URL(request.url()).pathname);
  });
  await page.goto(`/recipes?open=${id}&addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04`);
  await expect.poll(() => scheduleReads).toBeGreaterThan(0);
  const selected = page.getByRole('button', { name: 'Preview 2 portions', exact: true });
  await selected.click();
  await expect(page.getByTestId('recipe-ingredient-preview')).toContainText('200 g pasta');
  release();
  await expect(page.getByTestId('action-change-day')).toBeVisible();
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recipe-ingredient-preview')).toContainText('200 g pasta');
  await page.evaluate(async () => {
    const schedule = (
      await (await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')).json()
    ).data;
    (window as any).__sseSource.dispatchEvent(
      new MessageEvent('week_updated', { data: JSON.stringify({ schedule }) })
    );
  });
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recipe-ingredient-preview')).toContainText('200 g pasta');
  await page.getByTestId('action-change-day').click();
  await page.getByTestId('planning-day-3').click();
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 7');
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('200 g pasta');
  // The new confirmed default is two; its pressed control is not temporary intent.
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recipe-ingredient-preview')).toHaveCount(0);
  await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
  await expect(
    page.getByText('Preview only. Your plan and shopping list stay unchanged.', { exact: true })
  ).toHaveCount(0);
  expect(writes).toEqual([]);
});
