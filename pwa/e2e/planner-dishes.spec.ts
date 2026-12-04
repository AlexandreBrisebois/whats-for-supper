import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { MOCK_IDS, currentMonday, setupCommonRoutes, toDateStr } from './mock-api';

const CONVERSATION_SCREENSHOT_PATH =
  '/Users/alex/.gemini/antigravity/brain/a971b1e3-7faa-443c-b8c8-d04ec21be6ad/planner-dishes-expanded.png';

function saturdayDateStr(): string {
  const monday = currentMonday();
  const sat = new Date(monday);
  sat.setUTCDate(monday.getUTCDate() + 5);
  return toDateStr(sat);
}

test.describe('Planner multi-dish inline management (Slice 1)', () => {
  test('expands Saturday, removes a side, promotes a second main with Show first, collapses at 1 dish with focus return, and checks pivot copy', async ({
    page,
    baseURL,
  }) => {
    const baseUrl = baseURL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);

    const satDate = saturdayDateStr();

    // Seed recipes with meal types and distinct grocery ingredients through the mock API.
    await page.goto('/planner');
    await expect(page.getByTestId('day-card-5')).toBeVisible();

    await page.evaluate(
      async ({ satDate, ids }) => {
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

        // Assign Monday (1 dish) and Saturday (Lasagna + Roast Chicken + Caesar Salad + Tiramisu)
        await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: ids.RECIPE_CARBONARA }),
        });
        await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 5, recipeId: ids.RECIPE_LASAGNA }),
        });
        const schedRes = await fetch(
          '/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04'
        );
        const schedJson = await schedRes.json();
        const satOccurrence = schedJson.data.days[5].occurrenceId;

        await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_LIST_02}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: satOccurrence }),
        });
        await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_LIST_01}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: satOccurrence }),
        });
        await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_CHICKEN}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: satOccurrence }),
        });
      },
      {
        satDate,
        ids: MOCK_IDS,
      }
    );

    await page.reload();

    const monday = page.getByTestId('day-card-0');
    const saturday = page.getByTestId('day-card-5');
    await expect(monday.getByTestId('recipe-name')).toBeVisible();
    await expect(monday.getByTestId('dish-line-toggle')).toHaveCount(0);

    // Saturday collapsed shows headline and course-ordered "with ..." disclosure line
    await expect(saturday.getByTestId('recipe-name')).toContainText('Mock Recipe');
    const toggle = saturday.getByTestId('dish-line-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toHaveText('with Roast Chicken, Caesar Salad, Tiramisu');

    // Open PlanningPivotSheet on multi-dish Saturday and verify meal-level copy
    await saturday.getByTestId('change-recipe-button').click();
    const pivotSheet = page.getByTestId('pivot-sheet');
    await expect(pivotSheet).toBeVisible();
    await expect(pivotSheet).toContainText('Change supper plans');
    await expect(pivotSheet).toContainText('Choose how to replace or clear this meal');
    await expect(pivotSheet.getByTestId('pivot-remove-recipe')).toContainText(
      "Clear Saturday's meal (4 dishes)"
    );
    await pivotSheet.getByRole('button', { name: 'Close' }).click();
    await expect(pivotSheet).toBeHidden();

    // Expand Saturday inline dish list
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const dishList = saturday.getByTestId('planner-dish-list');
    await expect(dishList).toBeVisible();
    await expect(dishList).toContainText('Shown first');
    await expect(dishList.getByText(/^(main|side|dessert)$/i)).toHaveCount(0);

    // Save a visual screenshot of the expanded multi-dish Planner UI
    await saturday.scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await saturday.screenshot({ path: CONVERSATION_SCREENSHOT_PATH, animations: 'disabled' });

    // Remove Caesar Salad (side) -> stays expanded, updates dish line & groceries
    const deleteSide = page.waitForResponse(
      (res) =>
        res.request().method() === 'DELETE' &&
        res.url().includes(`/api/schedule/day/${satDate}/dishes/${MOCK_IDS.RECIPE_LIST_01}`)
    );
    await dishList.getByRole('button', { name: 'Remove Caesar Salad' }).click();
    await deleteSide;
    await expect(dishList).toBeVisible();
    await expect(toggle).toHaveText('with Roast Chicken, Tiramisu');
    await expect(dishList.getByRole('button', { name: 'Remove Caesar Salad' })).toHaveCount(0);

    // Verify groceries no longer include Romaine lettuce
    const groceryAfterRemove = await page.evaluate(async () => {
      const res = await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04');
      const json = await res.json();
      return (json.data.groceryItems ?? []).map((i: any) => i.displayName);
    });
    expect(groceryAfterRemove).not.toContain('1 head Romaine lettuce');
    expect(groceryAfterRemove).toContain('1 whole Chicken');

    // Promote Roast Chicken with Show first
    const promoteChicken = page.waitForResponse(
      (res) =>
        res.request().method() === 'PUT' &&
        res.url().includes(`/api/schedule/day/${satDate}/dishes/${MOCK_IDS.RECIPE_CHICKEN}`)
    );
    await dishList.getByRole('button', { name: 'Show Roast Chicken first' }).click();
    await promoteChicken;
    await expect(saturday.getByTestId('recipe-name')).toHaveText('Roast Chicken');
    await expect(toggle).toHaveText('with Mock Recipe, Tiramisu');

    // Remove Tiramisu, then remove Mock Recipe (2nd dish of 2-dish day) -> collapses and focuses edit-recipe-button
    await dishList.getByRole('button', { name: 'Remove Tiramisu' }).click();
    await expect(toggle).toHaveText('with Mock Recipe');
    await dishList.getByRole('button', { name: 'Remove Mock Recipe' }).click();

    await expect(saturday.getByTestId('dish-line-toggle')).toHaveCount(0);
    await expect(saturday.getByTestId('planner-dish-list')).toHaveCount(0);
    await expect(saturday.getByTestId('edit-recipe-button')).toBeFocused();
  });

  for (const locale of ['en', 'fr'] as const) {
    test.describe(`accessibility (${locale})`, () => {
      test.use({ appLocale: locale });

      test(`passes AA and AAA accessibility at 320 CSS px and 200% text (${locale})`, async ({
        page,
        baseURL,
      }) => {
        const baseUrl = baseURL || 'http://127.0.0.1:3000';
        await page.setViewportSize({ width: 320, height: 740 });
        await page
          .context()
          .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

        await setupCommonRoutes(page);
        const satDate = saturdayDateStr();

        await page.goto('/planner');
        await expect(page.getByTestId('day-card-5')).toBeVisible();

        await page.evaluate(
          async ({ satDate, ids, locale }) => {
            await fetch(`/api/family/${ids.MEMBER_ALEX}/preferences`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ preferredLanguage: locale }),
            });
            await fetch(`/api/recipes/${ids.RECIPE_LIST_01}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: locale === 'fr' ? 'Salade César' : 'Caesar Salad',
                mealTypes: ['Sides'],
              }),
            });
            await fetch(`/api/recipes/${ids.RECIPE_CHICKEN}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: locale === 'fr' ? 'Poulet rôti' : 'Roast Chicken',
                mealTypes: ['Supper'],
              }),
            });
            await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ weekOffset: 0, dayIndex: 5, recipeId: ids.RECIPE_LASAGNA }),
            });
            const schedRes = await fetch(
              '/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04'
            );
            const schedJson = await schedRes.json();
            const occ = schedJson.data.days[5].occurrenceId;
            await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_CHICKEN}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ occurrenceId: occ }),
            });
            await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_LIST_01}`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ occurrenceId: occ }),
            });
          },
          { satDate, ids: MOCK_IDS, locale }
        );

        await page.reload();
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });

        const saturday = page.getByTestId('day-card-5');
        const toggle = saturday.getByTestId('dish-line-toggle');
        await expect(toggle).toBeVisible();
        await expect(toggle).toContainText(locale === 'fr' ? 'avec ' : 'with ');

        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="day-card-5"] [data-testid="dish-line-toggle"]',
          contrastLevel: 'aa',
        });

        await toggle.click();
        await expect(saturday.getByTestId('planner-dish-list')).toBeVisible();

        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="day-card-5"] [data-testid="planner-dish-list"]',
          contrastLevel: 'aa',
        });
        await assertCookbookVisualA11y(page, {
          rootSelector: 'body',
          contrastLevel: 'aa',
          checkTargetSize: false,
        });

        await page.evaluate(() => {
          document.documentElement.dataset.contrast = 'high';
        });
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="day-card-5"] [data-testid="dish-line-toggle"]',
          contrastLevel: 'aaa',
        });
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="day-card-5"] [data-testid="planner-dish-list"]',
          contrastLevel: 'aaa',
        });

        await page.evaluate(() => {
          delete document.documentElement.dataset.contrast;
        });
      });
    });
  }
});
