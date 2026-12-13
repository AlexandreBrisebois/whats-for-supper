import { qualifyPreparedCorrection } from './prepared-correction';
import { cookingStepRecipe } from './cooking-step-fixture';
import { test, expect } from './fixtures';
import { setupCommonRoutes, builders, MOCK_IDS } from './mock-api';
import { asCurrentRecipe } from './current-recipe';

test.use({ dateOnlyClock: true });

const recipe = MOCK_IDS.RECIPE_SPAGHETTI;
const reference = '2026-05-04';

async function fixture(
  page: import('@playwright/test').Page,
  options: Parameters<typeof setupCommonRoutes>[2] = {}
) {
  const calendar = builders.deploymentCalendar({
    today: '2026-05-05',
    capturedAtUtc: '2026-05-05T12:00:00Z',
    nextDayAtUtc: '2026-05-06T00:00:00Z',
  });
  await setupCommonRoutes(page, calendar, {
    ...options,
    supperServings: {
      knownRecipe: { id: recipe, basis: 2, quantity: 200, ingredient: 'pasta', unit: 'g' },
    },
  });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await page.goto('/planner');
  await page.evaluate(async (id) => {
    await fetch(`/api/recipes/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Pasta for Friday',
        servings: 2,
        ingredients: ['200 g pasta'],
        recipeInstructions: ['Serve.'],
      }),
    });
  }, recipe);
  await page.evaluate(
    async ({ recipe, reference }) => {
      for (const [dayIndex, recipeId] of [
        [1, '550e8400-e29b-41d4-a716-446655440002'],
        [2, recipe],
        [4, recipe],
      ]) {
        await fetch(`/api/schedule/assign?referenceWeekStartDate=${reference}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex, recipeId }),
        });
      }
    },
    { recipe, reference }
  );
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
  await page.getByTestId('portion-input-2026-05-08').fill('6');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('portions-editor')).toHaveCount(0);
  return calendar;
}

async function read(page: import('@playwright/test').Page) {
  return page.evaluate(
    async (reference) =>
      (await (await fetch(`/api/schedule?referenceWeekStartDate=${reference}`)).json()).data,
    reference
  );
}

test('prepares only captured Friday with six portions and Tuesday actual date; prepared reading offers no repeat completion', async ({
  page,
}) => {
  await fixture(page);
  const before = await read(page);
  const writes: { url: string; body: any }[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      /\/(prepare|validate)$/.test(new URL(request.url()).pathname)
    )
      writes.push({ url: request.url(), body: request.postDataJSON() });
  });
  await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('6 portions');
  await page.getByTestId('cooks-mode-step-next').click();
  await page.getByRole('button', { name: 'Mark recipe as cooked' }).click();
  await expect.poll(async () => (await read(page)).days[4].status).toBe(2);
  const after = await read(page);
  expect(after.days[1]).toEqual(before.days[1]);
  expect(after.days[2]).toEqual(before.days[2]);
  const beforeDay = before.days[4];
  const afterDay = after.days[4];
  if (!beforeDay || !afterDay) throw new Error('Expected day 4 in schedule');
  expect(afterDay.occurrenceId).toBe(beforeDay.occurrenceId);
  expect(afterDay.preparation).toMatchObject({
    preparedOn: '2026-05-05',
    servings: 6,
    portionContext: 'dated',
  });
  expect(writes).toHaveLength(1);
  const firstWrite = writes[0];
  if (!firstWrite) throw new Error('Expected recorded prepare write');
  expect(firstWrite.url).toContain('/day/2026-05-08/prepare');
  expect(firstWrite.body.expectedOccurrenceId).toBe(beforeDay.occurrenceId);
  await expect(page.getByTestId('cooks-mode-overlay')).toHaveCount(0);
  // One browser boundary owns physical dismissal and the interactive parent.
  await expect(page.getByTestId('recipe-detail-sheet')).not.toHaveAttribute('inert');
  await page.getByTestId('action-close-sheet').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('day-card-4')).toContainText('Prepared');
  await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toContainText('Prepared');
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooks-mode-overlay')).toContainText('Prepared');
  await page.getByTestId('cooks-mode-step-next').click();
  await expect(page.getByRole('button', { name: 'Mark recipe as cooked' })).toHaveCount(0);
});

async function openCooking(page: import('@playwright/test').Page) {
  await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('6');
  await page.getByTestId('cooks-mode-step-next').click();
}

test('reconciles lost reply with one preparation and the original committed receipt', async ({
  page,
}) => {
  await fixture(page, { schedulePreparationReplyLost: () => true });
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/prepare')) posts++;
  });
  await openCooking(page);
  await page.getByRole('button', { name: 'Mark recipe as cooked' }).click();
  await expect.poll(async () => (await read(page)).days[4].status).toBe(2);
  expect(posts).toBe(1);
  const day = (await read(page)).days[4];
  expect(day.preparation).toMatchObject({ preparedOn: '2026-05-05', servings: 6 });
  await expect(page.getByTestId('day-card-4')).toContainText('Prepared');
});

test('keeps work through unavailable reread until explicit review and a separate completion', async ({
  page,
}) => {
  await fixture(page);
  let writes = 0;
  let attempted = false;
  let readUnavailable = true;
  await page.route('**/api/schedule/day/*/prepare', async (route) => {
    writes++;
    if (!attempted) {
      attempted = true;
      return route.fulfill({
        status: 504,
        json: { message: 'Unconfirmed' },
      });
    }
    return route.fallback();
  });
  await page.route('**/api/recipes/*/ingredient-projection*', async (route) => {
    if (attempted && readUnavailable)
      return route.fulfill({ status: 500, json: { message: 'Read unavailable' } });
    return route.fallback();
  });
  await openCooking(page);
  await page.getByRole('button', { name: 'Mark recipe as cooked' }).click();
  const completionError = page.getByTestId('cooks-mode-overlay').getByRole('alert').filter({
    hasText: 'Could not save cooking completion. Please try again.',
  });
  await expect(completionError).toBeVisible();
  await expect(page.getByTestId('cooks-mode-instructions')).toContainText('Serve.');
  await page.getByRole('button', { name: 'Check preparation' }).click();
  // Keep the read fault active until this recovery attempt has finished.
  // A click acknowledgement is not the asynchronous read acknowledgement.
  await expect(completionError).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check preparation' })).toBeEnabled();
  expect(writes).toBe(1);
  readUnavailable = false;
  await page.getByRole('button', { name: 'Check preparation' }).click();
  await page.getByRole('button', { name: 'Review current supper' }).click();
  await expect(page.getByRole('button', { name: 'Mark recipe as cooked' })).toBeEnabled();
  expect(writes).toBe(1);
  expect((await read(page)).days[4].status).not.toBe(2);
  await page.getByRole('button', { name: 'Mark recipe as cooked' }).click();
  await expect.poll(async () => (await read(page)).days[4].status).toBe(2);
  expect(writes).toBe(2);
});

test('planned-day Home, Planner, detail and table retain frozen prepared context after usual-size changes', async ({
  page,
}) => {
  const calendar = await fixture(page);
  await openCooking(page);
  await page.getByRole('button', { name: 'Mark recipe as cooked' }).click();
  await expect.poll(async () => (await read(page)).days[4].status).toBe(2);
  await page.evaluate(async () => {
    const state = (
      await (await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')).json()
    ).data;
    await fetch('/api/schedule/servings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referenceWeekStartDate: '2026-05-04',
        weekOffset: 0,
        expectedVersion: state.version,
        defaultServings: 5,
        days: [],
      }),
    });
  });
  expect(
    await page.evaluate(
      async () =>
        (await (await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')).json())
          .data.defaultServings
    )
  ).toBe(5);
  Object.assign(calendar, {
    today: '2026-05-08',
    capturedAtUtc: '2026-05-08T12:00:00Z',
    nextDayAtUtc: '2026-05-09T00:00:00Z',
  });
  await page.goto('/home');
  await expect(page.getByTestId('preparation-status')).toContainText('Prepared');
  await expect(page.getByTestId('preparation-status')).toContainText('Tuesday');
  await page.getByTestId('preparation-status').click();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('6 portions');
  await page.getByTestId('cooks-mode-step-next').click();
  await expect(page.getByRole('button', { name: 'Mark recipe as cooked' })).toHaveCount(0);
  await page.getByTestId('close-cooks-mode').click();
  await page.goto('/planner');
  await expect(page.getByTestId('day-card-4')).toContainText('Prepared');
  await page.getByTestId('at-the-table-mode').click();
  const preparedRow = page.getByTestId('portion-row-2026-05-08');
  await expect(preparedRow.getByTestId('portion-input-2026-05-08')).toHaveCount(0);
  await expect(preparedRow.getByTestId('portion-prepared-status-2026-05-08')).toContainText(
    'Prepared'
  );
  await expect(preparedRow.getByTestId('portion-prepared-count-2026-05-08')).toHaveText(
    '6 portions'
  );
});

for (const changed of ['count', 'identity'] as const) {
  test(`actual raced ${changed} conflict retains checks, reading and instruction draft`, async ({
    page,
  }) => {
    // Editing a step needs current content, so seed this supper's recipe in that shape.
    const content = asCurrentRecipe({
      id: recipe,
      name: 'Pasta for Friday',
      servings: 2,
      ingredients: ['200 g pasta'],
      recipeInstructions: [{ '@type': 'HowToStep', text: 'Serve.' }],
    });
    Object.assign(content.ingredientLines![0]!, {
      description: 'pasta',
      amount: { kind: 'scalar', value: { n: '200', d: '1' } },
      amountText: '200',
      unit: { text: 'g', definitionId: null },
      scaling: 'proportional',
    });
    await fixture(page, { structuredEditor: content });
    let writes = 0;
    await page.route('**/api/schedule/day/*/prepare', async (route) => {
      writes++;
      if (writes === 1)
        await page.evaluate(
          async ({ changed, recipe }) => {
            if (changed === 'count') {
              const state = (
                await (
                  await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')
                ).json()
              ).data;
              await fetch('/api/schedule/servings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  referenceWeekStartDate: '2026-05-04',
                  weekOffset: 0,
                  expectedVersion: state.version,
                  days: [{ date: '2026-05-08', servings: 8 }],
                }),
              });
            } else {
              await fetch('/api/schedule/day/2026-05-08/remove', { method: 'DELETE' });
              await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ weekOffset: 0, dayIndex: 4, recipeId: recipe }),
              });
            }
          },
          { changed, recipe }
        );
      return route.fallback();
    });
    await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
    await page.getByTestId('action-cooks-mode').click();
    await page.getByTestId('ingredient-toggle').first().click();
    await page.getByTestId('cooks-mode-step-next').click();
    await page.getByRole('button', { name: 'Mark recipe as cooked' }).click();
    await expect(page.getByTestId('preparation-review')).toBeVisible();
    await page.getByTestId('single-page-edit-step-1').click();
    const draft = page.getByTestId('cooks-mode-overlay').getByRole('textbox');
    await draft.fill('Keep my correction while the supper changes');
    await page.getByRole('button', { name: 'Review current supper' }).click();
    if (changed === 'identity') {
      await expect(
        page.getByText('Could not review this supper. Your cooking work is kept.')
      ).toBeVisible();
    } else {
      await page.getByRole('button', { name: 'Refresh quantities' }).click();
      await expect(page.getByTestId('cooking-portion-context')).toContainText('8 portions');
      await expect(page.getByTestId('preparation-review')).toHaveCount(0);
    }
    await expect(draft).toHaveValue('Keep my correction while the supper changes');
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText('1');
    expect(writes).toBe(1);
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByTestId('cooking-view-all-steps').click();
    await page.getByTestId('cooks-mode-step-prev').click();
    await expect(page.getByTestId('ingredient-toggle').first()).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect((await read(page)).days[4].preparation).toBeNull();
  });
}

test('canonical prepared correction retains six after defaults and roster change', async ({
  page,
}, info) => {
  const content: any = cookingStepRecipe();
  content.name = 'Prepared canonical pasta';
  content.sourceUrl = 'https://example.test/prepared';
  content.canReimport = true;
  const step = content.instructionSections[0].steps[0];
  step.text +=
    ' Keep stirring gently and consult the original recipe for equipment and timing.'.repeat(16);
  content.recipeInstructions[0].itemListElement[0].text = step.text;
  const sauce = structuredClone(content.ingredientLines[0]);
  sauce.id = MOCK_IDS.MEMBER_JORDAN;
  sauce.description = 'sauce';
  sauce.shopping.name = 'sauce';
  sauce.amount.value.n = '100';
  sauce.amountText = '100';
  sauce.unit.text = 'ml';
  content.ingredientLines.push(sauce);
  content.ingredients.push('100 ml sauce');
  await setupCommonRoutes(
    page,
    builders.deploymentCalendar({
      today: '2026-05-05',
      capturedAtUtc: '2026-05-05T12:00:00Z',
      nextDayAtUtc: '2026-05-06T00:00:00Z',
    }),
    {
      structuredEditor: content,
      supperServings: {
        knownRecipe: {
          id: content.id,
          basis: 4,
          quantity: 200,
          ingredient: 'pasta',
          unit: 'g',
          source: {
            ingredients: content.ingredients,
            supplies: [
              { name: 'pasta', quantity: 200, unitText: 'g' },
              { name: 'sauce', quantity: 100, unitText: 'ml' },
            ],
          },
        },
      },
    }
  );
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await page.goto('/planner');
  const preparedFixture = await page.evaluate(
    async ({ id }) => {
      const state = (
        await (await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')).json()
      ).data;
      await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceWeekStartDate: '2026-05-04',
          weekOffset: 0,
          expectedVersion: state.version,
          defaultServings: 6,
          days: [],
        }),
      });
      await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 4, recipeId: id }),
      });
      const day = (await (await fetch('/api/schedule?referenceWeekStartDate=2026-05-04')).json())
        .data.days[4];
      const projection = await (
        await fetch(
          `/api/recipes/${id}/ingredient-projection?supperDate=2026-05-08&context=assigned&occurrenceId=${day.occurrenceId}`
        )
      ).json();
      const response = await fetch('/api/schedule/day/2026-05-08/prepare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipeId: id,
          expectedOccurrenceId: day.occurrenceId,
          expectedPlanToken: projection.preparationPlanToken,
          expectedServingVersion: projection.preparationServingVersion,
        }),
      });
      const memberResponse = await fetch('/api/family', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Later reader' }),
      });
      return { status: response.status, member: (await memberResponse.json()).data };
    },
    { id: content.id }
  );
  expect(preparedFixture.status).toBe(200);
  // Mount acceptance with an actual remaining profile after roster replacement.
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: preparedFixture.member.id,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
      httpOnly: true,
    },
  ]);
  await page.reload();
  await qualifyPreparedCorrection(page, content.id, '2026-05-04', '2026-05-08', true, info);
});

test('auto-applies pre-progress quantity changes and renders unified Era 3 recovery bar once cooking starts', async ({
  page,
}) => {
  await fixture(page);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByTestId('day-card-4').getByTestId('edit-recipe-button').click();
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('6 portions');

  const updateServings = async (servings: number) => {
    await page.evaluate(async (nextServings) => {
      const state = (
        await (await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04')).json()
      ).data;
      await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceWeekStartDate: '2026-05-04',
          weekOffset: 0,
          expectedVersion: state.version,
          days: [{ date: '2026-05-08', servings: nextServings }],
        }),
      });
    }, servings);
  };

  await updateServings(8);
  await expect(page.getByTestId('cooking-portion-context')).toContainText('8 portions');
  await expect(page.getByTestId('cooking-quantities-available')).toHaveCount(0);
  await expect(page.getByTestId('cooking-update-bar')).toHaveCount(0);

  await page.getByTestId('cooks-mode-step-next').click();
  await updateServings(10);

  const bar = page.getByTestId('cooking-update-bar');
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId('cooking-quantities-available')).toBeVisible();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('8 portions');
  await expect(
    page.locator('[data-testid="cooking-update-bar"], [data-testid="preparation-review"]')
  ).toHaveCount(1);

  await bar.scrollIntoViewIfNeeded();

  await bar.getByRole('button', { name: 'Refresh quantities', exact: true }).click();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('10 portions');
  await expect(page.getByTestId('cooking-update-bar')).toHaveCount(0);
});
