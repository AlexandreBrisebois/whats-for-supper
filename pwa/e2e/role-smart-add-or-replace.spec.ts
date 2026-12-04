import { test, expect, type Page } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { MOCK_IDS, builders, currentMonday, setupCommonRoutes, toDateStr } from './mock-api';

const SCREENSHOT_SHEET =
  '/Users/alex/.gemini/antigravity/brain/e673839c-0afc-44f9-ab96-1ec58a95d27f/add-or-replace-sheet.png';

function dateOffset(daysFromMonday: number): string {
  const monday = currentMonday();
  const target = new Date(monday);
  target.setUTCDate(monday.getUTCDate() + daysFromMonday);
  return toDateStr(target);
}

async function seedDishesCatalog(page: Page, referenceMonday: string) {
  await page.evaluate(
    async ({ ids, referenceMonday }) => {
      await fetch(`/api/recipes/${ids.RECIPE_LASAGNA}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Lasagna',
          mealTypes: ['Supper'],
          ingredients: ['500g Pasta sheets'],
        }),
      });
      await fetch(`/api/recipes/${ids.RECIPE_LIST_01}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Caesar Salad',
          mealTypes: ['Sides'],
          ingredients: ['1 head Romaine lettuce'],
        }),
      });
      await fetch(`/api/recipes/${ids.RECIPE_LIST_02}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Tiramisu',
          mealTypes: ['Dessert'],
          ingredients: ['250g Mascarpone'],
        }),
      });
      await fetch(`/api/recipes/${ids.RECIPE_CHICKEN}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Roast Chicken',
          mealTypes: ['Supper'],
          ingredients: ['1 whole Chicken'],
        }),
      });
      // Seed Saturday (dayIndex 5) with Lasagna
      await fetch(`/api/schedule/assign?referenceWeekStartDate=${referenceMonday}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 5, recipeId: ids.RECIPE_LASAGNA }),
      });
    },
    { ids: MOCK_IDS, referenceMonday }
  );
}

test.describe('Role-smart Add vs. Replace (Slice 2)', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    const baseUrl = baseURL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);
  });

  test('Recipe Detail and PlanningDayChooser offer role-smart Add/Replace, show multi-dish lines, guard past/prepared days, and handle already-in-meal', async ({
    page,
  }) => {
    const referenceMonday = toDateStr(currentMonday());
    // Anchor today to Wednesday so Monday/Tuesday are past and Saturday is upcoming
    const wednesday = dateOffset(2);
    const saturday = dateOffset(5);
    await setupCommonRoutes(page, {
      timeZone: 'UTC',
      today: wednesday,
      capturedAtUtc: `${wednesday}T12:00:00Z`,
      currentWeekStartDate: referenceMonday,
      referenceWeekStartDate: referenceMonday,
      nextDayAtUtc: `${dateOffset(3)}T00:00:00Z`,
    });

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-5')).toBeVisible();
    await seedDishesCatalog(page, referenceMonday);

    // Seed Monday (past) with Carbonara so we can verify PlanningDayChooser omits Add on past days
    await page.evaluate(
      async ({ ids, referenceMonday }) => {
        await fetch(`/api/schedule/assign?referenceWeekStartDate=${referenceMonday}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: ids.RECIPE_CARBONARA }),
        });
      },
      { ids: MOCK_IDS, referenceMonday }
    );

    // 1. Open Tiramisu (Dessert) in Recipe Detail -> Change day -> Saturday (Lasagna)
    await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LIST_02}`);
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Tiramisu');
    await page.getByTestId('action-change-day').click();
    await expect(page.getByTestId('planning-day-chooser')).toBeVisible();
    // Past day (Monday) does NOT offer Add
    await expect(page.getByTestId('planning-day-0')).not.toContainText('Add or replace');
    // Saturday offers Add or replace
    await expect(page.getByTestId('planning-day-5')).toContainText('Lasagna');
    await expect(page.getByTestId('planning-day-5')).toContainText('Add or replace');

    await page.getByTestId('planning-day-5').click();
    await page.getByTestId('action-add-to-day').click();

    // Tiramisu (Dessert) shows Add primary / Replace secondary
    const sheet = page.getByTestId('add-or-replace-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId('add-or-replace-add')).toHaveText("Add to Saturday's supper");
    await expect(page.getByTestId('add-or-replace-add')).toHaveAttribute(
      'data-emphasis',
      'primary'
    );
    await expect(page.getByTestId('add-or-replace-replace')).toHaveText(
      "Replace Saturday's supper"
    );
    await expect(page.getByTestId('add-or-replace-replace')).toHaveAttribute(
      'data-emphasis',
      'secondary'
    );

    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="add-or-replace-sheet"]',
      contrastLevel: 'aa',
    });
    await page.screenshot({ path: SCREENSHOT_SHEET });

    // Activate Add -> adds Tiramisu without recovery, Lasagna stays headline
    await page.getByTestId('add-or-replace-add').click();
    await expect(page).toHaveURL(/\/planner/);
    await expect(page.getByTestId('recovery-dialog-panel')).toHaveCount(0);
    await expect(page.getByTestId('day-card-5').getByTestId('recipe-name')).toHaveText('Lasagna');
    await expect(page.getByTestId('day-card-5').getByTestId('dish-line-toggle')).toContainText(
      'with Tiramisu'
    );

    // Add Caesar Salad to Saturday as well so chooser shows Lasagna · with Caesar Salad, Tiramisu
    await page.evaluate(
      async ({ satDate, ids, referenceMonday }) => {
        const res = await fetch(
          `/api/schedule?weekOffset=0&referenceWeekStartDate=${referenceMonday}`
        );
        const json = await res.json();
        const occ = json.data.days[5].occurrenceId;
        await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_LIST_01}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: occ }),
        });
      },
      { satDate: saturday, ids: MOCK_IDS, referenceMonday }
    );

    // 2. Open Roast Chicken (Supper -> main) -> Change day -> Saturday
    await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_CHICKEN}`);
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Roast Chicken');
    await page.getByTestId('action-change-day').click();
    await expect(page.getByTestId('planning-day-5')).toContainText('Lasagna · with Caesar Salad');
    await page.getByTestId('planning-day-5').click();
    await page.getByTestId('action-add-to-day').click();

    await expect(page.getByTestId('add-or-replace-replace')).toHaveText(
      "Replace Saturday's supper"
    );
    await expect(page.getByTestId('add-or-replace-replace')).toHaveAttribute(
      'data-emphasis',
      'primary'
    );
    await expect(page.getByTestId('add-or-replace-add')).toHaveText("Add to Saturday's supper");
    await expect(page.getByTestId('add-or-replace-add')).toHaveAttribute(
      'data-emphasis',
      'secondary'
    );

    // Choosing Replace opens recovery dialog
    await page.getByTestId('add-or-replace-replace').click();
    await expect(page.getByTestId('recovery-dialog-panel')).toBeVisible();
    await page.getByTestId('recovery-dialog-panel').getByRole('button', { name: 'Close' }).click();

    // 3. Planning Caesar Salad onto Saturday where it is already a dish -> informs, offers Open Saturday in Planner, saves nothing
    let dishPutCount = 0;
    let assignPostCount = 0;
    page.on('request', (req) => {
      const path = new URL(req.url()).pathname;
      if (req.method() === 'PUT' && path.includes('/dishes/')) dishPutCount++;
      if (req.method() === 'POST' && path === '/api/schedule/assign') assignPostCount++;
    });

    await page.goto(
      `/recipes?addToDay=5&weekOffset=0&referenceWeekStartDate=${referenceMonday}&open=${MOCK_IDS.RECIPE_LIST_01}`
    );
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Caesar Salad');
    await expect(page.getByTestId('action-planned')).toBeVisible();
    await page.getByTestId('action-planned').click();
    await expect(page).toHaveURL(/\/planner\?dayIndex=5/);
    expect(dishPutCount).toBe(0);
    expect(assignPostCount).toBe(0);

    // Also verify Quick Find picking a recipe already on Saturday shows already-in-meal sheet and saves nothing
    await page.route('**/api/schedule/fill-the-gap**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        json: {
          data: [builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_LIST_01, name: 'Caesar Salad' })],
        },
      });
    });
    await page.getByTestId('day-card-5').getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-quick-find').click();
    await page.getByTestId('quick-find-select').click();
    await expect(page.getByTestId('add-or-replace-sheet')).toContainText(
      "Caesar Salad is already in Saturday's supper."
    );
    await expect(page.getByTestId('add-or-replace-add')).toHaveCount(0);
    await page.getByTestId('add-or-replace-open-day').click();
    await expect(page).toHaveURL(/\/planner\?dayIndex=5/);
    expect(dishPutCount).toBe(0);
    expect(assignPostCount).toBe(0);
  });

  test('Planner Options -> Search and Suggestions route main directly to recovery and side to Add-primary sheet', async ({
    page,
  }) => {
    const referenceMonday = toDateStr(currentMonday());
    await setupCommonRoutes(page);

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-5')).toBeVisible();
    await seedDishesCatalog(page, referenceMonday);

    // 1. Planner Options -> Search -> Roast Chicken (main) goes straight to replacement recovery with zero extra sheet
    await page.reload();
    await page.getByTestId('day-card-5').getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-search-library').click();
    await expect(page).toHaveURL(/\/recipes\?addToDay=5/);

    await page.goto(
      `/recipes?addToDay=5&weekOffset=0&referenceWeekStartDate=${referenceMonday}&open=${MOCK_IDS.RECIPE_CHICKEN}`
    );
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Roast Chicken');
    await page.getByTestId('action-add-to-day').click();
    await expect(page.getByTestId('add-or-replace-sheet')).toHaveCount(0);
    await expect(page.getByTestId('recovery-dialog-panel')).toBeVisible();

    // 2. Planner Options -> Search -> Caesar Salad (Sides) opens Add-primary sheet
    await page.goto(
      `/recipes?addToDay=5&weekOffset=0&referenceWeekStartDate=${referenceMonday}&open=${MOCK_IDS.RECIPE_LIST_01}`
    );
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Caesar Salad');
    await page.getByTestId('action-add-to-day').click();
    await expect(page.getByTestId('add-or-replace-sheet')).toBeVisible();
    await expect(page.getByTestId('add-or-replace-add')).toHaveAttribute(
      'data-emphasis',
      'primary'
    );
    await page.getByTestId('add-or-replace-close').click();

    // 3. Planner Options -> Suggestions (Quick Find): main -> direct recovery, side -> Add-primary
    let currentSuggestion = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Roast Chicken',
    });
    await page.route('**/api/schedule/fill-the-gap**', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ status: 200, json: { data: [currentSuggestion] } });
    });

    await page.goto('/planner');
    await page.getByTestId('day-card-5').getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-quick-find').click();
    await page.getByTestId('quick-find-select').click();
    await expect(page.getByTestId('add-or-replace-sheet')).toHaveCount(0);
    await expect(page.getByTestId('recovery-dialog-panel')).toBeVisible();
    await page.getByTestId('recovery-dialog-panel').getByRole('button', { name: 'Close' }).click();
    await page.getByTestId('recipe-detail-sheet').getByRole('button', { name: 'Close' }).click();

    currentSuggestion = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LIST_01,
      name: 'Caesar Salad',
    });
    await page.getByTestId('day-card-5').getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-quick-find').click();
    await page.getByTestId('quick-find-select').click();
    await expect(page.getByTestId('add-or-replace-sheet')).toBeVisible();
    await expect(page.getByTestId('add-or-replace-add')).toHaveText("Add to Saturday's supper");
    await expect(page.getByTestId('add-or-replace-add')).toHaveAttribute(
      'data-emphasis',
      'primary'
    );
  });

  test('French add-or-replace sheet wraps cleanly at 320 CSS px and 200% text scaling', async ({
    page,
  }) => {
    const referenceMonday = toDateStr(currentMonday());
    await setupCommonRoutes(page);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => {
      localStorage.setItem('locale', 'fr');
    });

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-2')).toBeVisible();
    await seedDishesCatalog(page, referenceMonday);

    // Seed Wednesday (dayIndex 2) with Lasagna
    await page.evaluate(
      async ({ ids, referenceMonday }) => {
        await fetch(`/api/schedule/assign?referenceWeekStartDate=${referenceMonday}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 2, recipeId: ids.RECIPE_LASAGNA }),
        });
      },
      { ids: MOCK_IDS, referenceMonday }
    );

    await page.goto(
      `/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=${referenceMonday}&open=${MOCK_IDS.RECIPE_LIST_02}`
    );
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Tiramisu');
    await page.getByTestId('action-add-to-day').click();

    const sheet = page.getByTestId('add-or-replace-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.getByTestId('add-or-replace-add')).toHaveText(
      'Ajouter au souper de mercredi'
    );
    await expect(page.getByTestId('add-or-replace-replace')).toHaveText(
      'Remplacer le souper de mercredi'
    );

    // 200% text scaling at 320 CSS px without horizontal overflow
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="add-or-replace-sheet"]');
      if (!el) return { doc: 999, sheet: 999 };
      return {
        doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        sheet: el.scrollWidth - el.clientWidth,
      };
    });
    expect(overflow.doc).toBeLessThanOrEqual(1);
    expect(overflow.sheet).toBeLessThanOrEqual(1);

    await page.addStyleTag({ content: 'html { font-size: 100% !important; }' });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="add-or-replace-sheet"]',
      contrastLevel: 'aa',
    });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="add-or-replace-sheet"]',
      contrastLevel: 'aaa',
    });
  });
});
