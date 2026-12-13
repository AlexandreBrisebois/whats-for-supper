import { test, expect } from './fixtures';
import {
  setupCommonRoutes,
  builders,
  MOCK_IDS,
  mockNonCookingSchedule,
  mockSupperServings,
} from './mock-api';

async function contextFixture(page: import('@playwright/test').Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await page.addInitScript(() =>
    document.addEventListener(
      'DOMContentLoaded',
      () => {
        const style = document.createElement('style');
        style.textContent = 'nextjs-portal{display:none}';
        document.head.append(style);
      },
      { once: true }
    )
  );
  const common = await setupCommonRoutes(page);
  const schedule = builders.scheduleDays() as any;
  for (const i of [2, 4]) {
    schedule.days[i].plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({
        id: MOCK_IDS.RECIPE_CARBONARA,
        name: 'Pasta for two',
        image: '',
      }),
      status: 0,
    });
  }
  await mockNonCookingSchedule(page, schedule);
  const control = await mockSupperServings(page, () => schedule, {
    readFamilyCount: common.readFamilyCount,
    delayed: true,
    knownRecipe: {
      id: MOCK_IDS.RECIPE_CARBONARA,
      basis: 2,
      quantity: 200,
      unit: 'g',
      ingredient: 'pasta',
    },
  });
  await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_CARBONARA,
              name: 'Pasta for two',
              imageUrl: null,
              servings: 2,
              contentSchemaVersion: 2,
              contentRevision: 'current',
              notes: 'Family note: keep the sauce for serving.',
              sourceType: 'url',
              sourceUrl: 'https://example.test/original-pasta',
              ingredients: ['200 g pasta'],
              recipeInstructions: [
                {
                  '@type': 'HowToSection',
                  name: 'Pasta',
                  itemListElement: [
                    { '@type': 'HowToStep', text: 'Add 200 g pasta.' },
                    { '@type': 'HowToStep', text: 'Serve.' },
                  ],
                },
              ] as any,
            }),
            updatedAt: '2026-05-04T12:00:00Z',
          },
        })
      : route.fallback()
  );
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
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  return { schedule, control };
}

test('assigned detail and cooking keep separate dated quantities without completion or count writes', async ({
  page,
}) => {
  const { schedule } = await contextFixture(page);
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() !== 'GET' && /\/api\/(schedule|recipes)/.test(new URL(req.url()).pathname))
      writes.push(req.url());
  });
  for (const [index, amount, count] of [
    [2, 400, 4],
    [4, 600, 6],
  ]) {
    await page.getByTestId(`day-card-${index}`).getByTestId('edit-recipe-button').click();
    await expect(page.getByTestId('recipe-ingredient-projection')).toContainText(
      `${amount} g pasta`
    );
    await page.getByTestId('action-cooks-mode').click();
    await expect(page.getByTestId('ingredient-toggle')).toContainText(`${amount} g pasta`);
    await expect(page.getByTestId('cooking-portion-context')).toContainText(`${count} portions`);
    await expect(page.getByTestId('cooking-context-chip')).toHaveCount(0);
    await expect(page.getByTestId('cooking-instruction-limitation')).toHaveCount(0);
    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooking-instruction-limitation')).toContainText(
      'step amounts remain original'
    );
    await expect(
      page.getByTestId('cooks-mode-overlay').getByText('Add 200 g pasta.', { exact: true })
    ).toBeVisible();
    await page.getByTestId('close-cooks-mode').click();
    await page.getByTestId('action-close-sheet').click();
  }
  expect(writes).toEqual([]);
  expect(schedule.days[2].status).toBe(0);
  expect(schedule.days[4].status).toBe(0);
});

test('saved portions announce explicit cooking refresh while grocery work is held or failed', async ({
  page,
}) => {
  const { control } = await contextFixture(page);
  await page.getByTestId('day-card-2').getByTestId('edit-recipe-button').click();
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('ingredient-toggle')).toContainText('400 g pasta');
  await page.getByTestId('ingredient-toggle').click();
  await page.getByTestId('cooks-mode-step-next').click();
  const allSteps = page.getByTestId('cooking-view-all-steps');
  if ((await allSteps.getAttribute('aria-pressed')) === 'false') await allSteps.click();
  await page.getByTestId('single-page-edit-step-1').click();
  const draft = page.getByRole('textbox');
  await draft.fill('Keep my unsaved pasta instruction.');
  const reading = page.getByTestId('cooks-mode-instructions');
  await reading.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const retainedScroll = await reading.evaluate((el) => el.scrollTop);
  const saveDate = async (date: string, count: number) =>
    page.evaluate(
      async ({ date, count }) => {
        const baseline = await (
          await fetch('/api/schedule/servings?referenceWeekStartDate=2026-05-04&weekOffset=0')
        ).json();
        const result = await fetch('/api/schedule/servings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            referenceWeekStartDate: '2026-05-04',
            weekOffset: 0,
            expectedVersion: baseline.data.version,
            days: [{ date, servings: count }],
          }),
        });
        if (!result.ok) throw new Error('Remote portions were not saved');
      },
      { date, count }
    );
  await saveDate('2026-05-09', 8);
  await expect(page.getByTestId('cooking-quantities-available')).toHaveCount(0);
  await saveDate('2026-05-06', 6);
  const quantitiesNotice = page.getByTestId('cooking-quantities-available');
  await expect(quantitiesNotice).toHaveCount(1);
  expect(await reading.evaluate((el) => el.scrollTop)).toBeGreaterThanOrEqual(retainedScroll);
  await expect(page.getByTestId('cooking-portion-context')).toContainText('4 portions');
  await expect(draft).toHaveValue('Keep my unsaved pasta instruction.');
  await quantitiesNotice.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(quantitiesNotice).toBeInViewport();
  control.finishRefresh(true);
  await page.getByRole('button', { name: 'Refresh quantities', exact: true }).click();
  await expect(page.getByTestId('cooking-portion-context')).toContainText('6 portions');
  await expect(draft).toHaveValue('Keep my unsaved pasta instruction.');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByTestId('cooking-view-all-steps').click();
  await page.getByTestId('cooks-mode-ingredients-peek').click();
  const sheet = page.getByTestId('cooks-mode-ingredients-sheet');
  await expect(sheet.getByTestId('ingredient-toggle')).toContainText('600 g pasta');
  await expect(sheet.getByTestId('ingredient-toggle')).toHaveAttribute('aria-checked', 'true');
});
