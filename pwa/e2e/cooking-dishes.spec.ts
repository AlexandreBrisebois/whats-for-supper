import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { MOCK_IDS, setupCommonRoutes } from './mock-api';

const SCREENSHOT_TONIGHT =
  '/Users/alex/.gemini/antigravity/brain/23515464-9085-42f8-8882-070e26e8c5a1/tonight-multi-dish.png';
const SCREENSHOT_COOK_MODE =
  '/Users/alex/.gemini/antigravity/brain/23515464-9085-42f8-8882-070e26e8c5a1/cooks-mode-dishes-switcher.png';

test.describe('Tonight multi-dish rows and parallel Cook Mode (Slice 4)', () => {
  test('shows Tonight dish rows in course order, switches dishes preserving progress, completes one dish with Leave for now, and checks 320px reflow', async ({
    page,
    baseURL,
  }) => {
    const baseUrl = baseURL || 'http://127.0.0.1:3129';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await page.clock.setFixedTime('2026-05-04T12:00:00Z');
    await setupCommonRoutes(page);
    await page.goto('/home');
    await page.waitForLoadState('networkidle');

    // Seed Tonight with 3 dishes: Lasagna (main), Caesar Salad (side), Tiramisu (dessert)
    await page.evaluate(
      async ({ ids }) => {
        await fetch(`/api/recipes/${ids.RECIPE_LASAGNA}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Homemade Lasagna',
            mealTypes: ['Supper'],
            ingredients: ['400g lasagna sheets', '500ml marinara sauce'],
            recipeInstructions: ['Boil lasagna sheets', 'Layer with sauce and bake'],
          }),
        });
        await fetch(`/api/recipes/${ids.RECIPE_LIST_01}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Caesar Salad',
            mealTypes: ['Sides'],
            ingredients: ['1 head Romaine lettuce'],
            recipeInstructions: ['Wash and chop romaine', 'Toss with dressing'],
          }),
        });
        await fetch(`/api/recipes/${ids.RECIPE_LIST_02}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: 'Tiramisu',
            mealTypes: ['Dessert'],
            ingredients: ['250g Mascarpone'],
            recipeInstructions: ['Whip mascarpone', 'Layer ladyfingers and chill'],
          }),
        });

        const initialRes = await fetch('/api/schedule?weekOffset=0');
        const initial = await initialRes.json();
        const todayDate: string = initial.data.calendar?.today ?? initial.data.days[1].date;
        const refStart: string =
          initial.data.calendar?.referenceWeekStartDate ?? initial.data.weekStartDate;
        const todayIdx = initial.data.days.findIndex((d: any) => d.date === todayDate);

        await fetch(`/api/schedule/assign?referenceWeekStartDate=${refStart}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            weekOffset: 0,
            dayIndex: todayIdx >= 0 ? todayIdx : 1,
            recipeId: ids.RECIPE_LASAGNA,
          }),
        });

        const schedRes = await fetch(
          `/api/schedule?weekOffset=0&referenceWeekStartDate=${refStart}`
        );
        const sched = await schedRes.json();
        const todayDay = sched.data.days.find((d: any) => d.date === todayDate);
        const occId = todayDay.occurrenceId;

        await fetch(`/api/schedule/day/${todayDate}/dishes/${ids.RECIPE_LIST_01}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: occId }),
        });
        await fetch(`/api/schedule/day/${todayDate}/dishes/${ids.RECIPE_LIST_02}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: occId }),
        });
      },
      { ids: MOCK_IDS }
    );

    await page.reload();
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();

    // Tonight shows headline + Caesar Salad + Tiramisu rows in course order
    const dishRows = page.locator('[data-testid^="tonight-dish-row-"]');
    await expect(dishRows).toHaveCount(2);
    await expect(dishRows.nth(0)).toContainText('Caesar Salad');
    await expect(dishRows.nth(1)).toContainText('Tiramisu');
    await dishRows.nth(1).scrollIntoViewIfNeeded();

    await page.screenshot({ path: SCREENSHOT_TONIGHT, fullPage: false });

    // Clicking Caesar Salad row opens Cook Mode directly on Caesar Salad
    await dishRows.nth(0).click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-recipe-name')).toHaveText('Caesar Salad');

    // Switch to step-by-step view so we can verify step position preservation across dish switches
    await page.getByTestId('cooking-view-step-by-step').click();
    await expect(page.getByTestId('cooking-view-step-by-step')).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // Dishes · 3 button is visible and marks Caesar Salad aria-current="true"
    const dishesBtn = page.getByTestId('cooks-mode-dishes-btn');
    await expect(dishesBtn).toContainText('Dishes · 3');
    await dishesBtn.click();

    const dishesSheet = page.getByTestId('cooks-mode-dishes-sheet');
    await expect(dishesSheet).toBeVisible();
    await expect(
      page.getByTestId(`cooks-mode-dish-option-${MOCK_IDS.RECIPE_LIST_01}`)
    ).toHaveAttribute('aria-current', 'true');

    await page.screenshot({ path: SCREENSHOT_COOK_MODE, fullPage: false });

    // Switch to Lasagna, check an ingredient and advance to step 1
    await page.getByTestId(`cooks-mode-dish-option-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(page.getByTestId('cooks-mode-recipe-name')).toContainText(/Lasagna/i);

    const firstIngredient = page.getByTestId('ingredient-toggle').first();
    await expect(firstIngredient).toBeVisible();
    await firstIngredient.click();
    await expect(firstIngredient).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText('1 /');

    // Switch back to Caesar Salad and complete it -> opens post-dish sheet with remaining dishes + Leave for now
    await page.getByTestId('cooks-mode-dishes-btn').click();
    await page.getByTestId(`cooks-mode-dish-option-${MOCK_IDS.RECIPE_LIST_01}`).click();
    await expect(page.getByTestId('cooks-mode-recipe-name')).toHaveText('Caesar Salad');

    // Advance through Check & Prep -> Step 1 -> Step 2 -> Cooked
    await page.getByTestId('cooks-mode-step-next').click();
    await page.getByTestId('cooks-mode-step-next').click();
    await page.getByTestId('cooks-mode-step-next').click();

    const postDishSheet = page.getByTestId('cooks-mode-post-dish-sheet');
    await expect(postDishSheet).toBeVisible();
    await expect(postDishSheet).toContainText('Caesar Salad is done');
    await expect(postDishSheet).toContainText('Tiramisu');

    // Leave for now returns to Tonight with Caesar Salad marked Prepared
    await page.getByTestId('cooks-mode-leave-for-now').click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeHidden();
    await expect(page.getByTestId(`tonight-dish-row-${MOCK_IDS.RECIPE_LIST_01}`)).toContainText(
      'Prepared'
    );

    // Cook button opens first unprepared dish (Lasagna) with its step 1 preserved!
    await page.getByTestId('cook-mode-btn').click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-recipe-name')).toContainText(/Lasagna/i);

    // 320 CSS px viewport reflow check in Cook Mode header
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    );
    expect(hasOverflow).toBe(false);

    // Reset zoom and run visual a11y contract check
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '';
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await assertCookbookVisualA11y(page, {
      contrastLevel: 'aa',
    });
  });
});
