import { test, expect, type Page } from './fixtures';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';
import { scalarQuantity } from '../src/testing/grocery-fixtures';

const reference = '2026-05-04';
const pasta = MOCK_IDS.RECIPE_CARBONARA;

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

async function readWeek(page: Page, offset = 0) {
  return page.evaluate(
    async ({ reference, offset }) =>
      (
        await (
          await fetch(`/api/schedule?weekOffset=${offset}&referenceWeekStartDate=${reference}`)
        ).json()
      ).data,
    { reference, offset }
  );
}

async function assign(page: Page, dayIndex: number, weekOffset = 0, recipeId = pasta) {
  return page.evaluate(
    async ({ reference, dayIndex, weekOffset, recipeId }) => {
      const response = await fetch(`/api/schedule/assign?referenceWeekStartDate=${reference}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset, dayIndex, recipeId }),
      });
      return response.status;
    },
    { reference, dayIndex, weekOffset, recipeId }
  );
}

async function openMovement(
  page: Page,
  recovery: Parameters<typeof setupCommonRoutes>[2] = {},
  unit = 'g'
) {
  const refresh = {
    delayed: false,
    failRefresh: false,
    knownRecipe: { id: pasta, basis: 2, quantity: 200, ingredient: 'pasta', unit },
  };
  await page.setViewportSize({ width: 900, height: 1100 });
  const control = await setupCommonRoutes(page, undefined, {
    ...recovery,
    supperServings: refresh,
  });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await page.goto('/planner');
  expect(await assign(page, 2)).toBe(200);
  await page.reload();
  await page.goto('/profile/settings');
  await page.getByTestId('usual-portions-automatic').uncheck();
  await page.getByTestId('usual-portions-input').fill('4');
  const savedPortions = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings' &&
      response.ok()
  );
  await page.getByTestId('usual-portions-input').blur();
  await savedPortions;
  await page.goto('/planner');
  await page.getByTestId('at-the-table-mode').click();
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('portions-editor')).toHaveCount(0);
  await expect
    .poll(async () => (await readWeek(page)).groceryItems?.[0]?.quantity)
    .toEqual(scalarQuantity(600));
  return { refresh, control };
}

test('common calendar move Wednesday six to Thursday four recomputes groceries and keeps dated counts', async ({
  page,
}) => {
  await openMovement(page);
  const name = (await readWeek(page)).days[2].plan.dishes[0].recipe.name;
  const handle = page.getByTestId('day-card-2').getByTestId('planner-drag-handle');
  await handle.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('day-card-3')).toContainText(name);
  await expect
    .poll(async () => (await readWeek(page)).groceryItems?.[0]?.quantity)
    .toEqual(scalarQuantity(400));
  const counts = await page.evaluate(
    async () =>
      (
        await (
          await fetch('/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-05-04')
        ).json()
      ).data
  );
  expect(counts.days[2]).toMatchObject({ date: '2026-05-06', servings: 6, overrideServings: 6 });
  expect(counts.days[3]).toMatchObject({ date: '2026-05-07', servings: 4, overrideServings: null });
  await page.getByTestId('grocery-tab').click();
  await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('400');
  const recipe = await page.evaluate(
    async (id) => (await (await fetch(`/api/recipes/${id}`)).json()).recipe,
    pasta
  );
  expect(recipe).toMatchObject({ servings: 2, ingredients: ['200 g pasta'] });
});

test('common lost Tomorrow receipt keeps UI recovery and never replays movement or assignment', async ({
  page,
}) => {
  let lost = true;
  await openMovement(page, {
    schedulePostCommitFailure: (operation) => operation === 'move' && lost && !(lost = false),
  });
  await page.goto(
    `/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=${reference}&open=${MOCK_IDS.RECIPE_CHICKEN}`
  );
  await page.getByTestId('action-add-to-day').click();
  const writes: string[] = [];
  page.on('request', (request) => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push(new URL(request.url()).pathname);
  });
  await page.getByTestId('recovery-action-tomorrow').click();
  await expect(page.getByTestId('recovery-retry-check')).toBeVisible();
  await page.getByTestId('recovery-retry-check').click();
  await expect(page.getByTestId('replacement-feedback')).toContainText(
    'original meal could not be confirmed'
  );
  await page.getByTestId('recovery-review-plan').click();
  await expect(page.getByTestId('replacement-feedback')).toContainText('unconfirmed');
  await page.getByTestId('recovery-abandon').click();
  await expect(page).toHaveURL(/planner/);
  const week = await readWeek(page);
  expect(week.days[2].plan.kind).toBe('empty');
  expect(week.days[3].plan.dishes[0].recipe.id).toBe(pasta);
  expect(week.groceryItems.find((line: any) => line.normalizedKey === 'pasta').quantity).toEqual(
    scalarQuantity(400)
  );
  expect(week.groceryRefresh.status).toBe('current');
  expect(writes.filter((path) => path === '/api/schedule/move')).toHaveLength(1);
  expect(
    writes.filter((path) => ['/api/schedule/assign', '/api/schedule/servings'].includes(path))
  ).toHaveLength(0);
});
