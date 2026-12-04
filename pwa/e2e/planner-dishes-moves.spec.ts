import { test, expect } from './fixtures';
import { MOCK_IDS, currentMonday, setupCommonRoutes, toDateStr } from './mock-api';

function dateAtOffset(dayOffset: number): string {
  const monday = currentMonday();
  const d = new Date(monday);
  d.setUTCDate(monday.getUTCDate() + dayOffset);
  return toDateStr(d);
}

test.describe('Planner multi-dish whole-meal moves, swaps and partly prepared defer (Slice 3)', () => {
  test('swaps a 3-dish supper onto empty, onto Tacos, and onto Order In, and carries all dishes on Tomorrow leaving Order In behind', async ({
    page,
    baseURL,
  }) => {
    const baseUrl = baseURL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);
    await page.goto('/planner');
    await expect(page.getByTestId('day-card-3')).toBeVisible();

    const monDate = toDateStr(currentMonday());
    const thuDate = dateAtOffset(3);
    const sunDate = dateAtOffset(6);

    await page.evaluate(
      async ({ monDate, thuDate, sunDate, ids }) => {
        await fetch(`/api/recipes/${ids.RECIPE_LASAGNA}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Lasagna', mealTypes: ['Supper'] }),
        });
        await fetch(`/api/recipes/${ids.RECIPE_LIST_01}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Caesar Salad', mealTypes: ['Sides'] }),
        });
        await fetch(`/api/recipes/${ids.RECIPE_LIST_02}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Tiramisu', mealTypes: ['Dessert'] }),
        });
        await fetch(`/api/recipes/${ids.RECIPE_TACOS}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Tacos', mealTypes: ['Supper'] }),
        });

        // Thursday: Lasagna + Caesar Salad + Tiramisu
        await fetch(`/api/schedule/assign?referenceWeekStartDate=${monDate}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 3, recipeId: ids.RECIPE_LASAGNA }),
        });
        // Saturday: Tacos
        await fetch(`/api/schedule/assign?referenceWeekStartDate=${monDate}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 5, recipeId: ids.RECIPE_TACOS }),
        });
        // Sunday: Order In
        await fetch(`/api/schedule/day/${sunDate}/validate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 3, nonCooking: { kind: 'order_in' } }),
        });

        const schedRes = await fetch(
          `/api/schedule?weekOffset=0&referenceWeekStartDate=${monDate}`
        );
        const schedJson = await schedRes.json();
        const thuOcc = schedJson.data.days[3].occurrenceId;

        await fetch(`/api/schedule/day/${thuDate}/dishes/${ids.RECIPE_LIST_01}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: thuOcc }),
        });
        await fetch(`/api/schedule/day/${thuDate}/dishes/${ids.RECIPE_LIST_02}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: thuOcc }),
        });
      },
      { monDate, thuDate, sunDate, ids: MOCK_IDS }
    );

    await page.reload();

    // Verify Thursday starts with Lasagna + Caesar Salad, Tiramisu
    await expect(page.getByTestId('day-card-3').getByTestId('recipe-name')).toHaveText('Lasagna');
    await expect(page.getByTestId('day-card-3').getByTestId('dish-line-toggle')).toHaveText(
      'with Caesar Salad, Tiramisu'
    );

    // Move Thursday -> Friday (empty) via keyboard ArrowDown on drag handle
    const thuHandle = page.getByTestId('day-card-3').getByTestId('planner-drag-handle');
    await thuHandle.focus();
    await page.keyboard.press('ArrowDown');

    await expect(page.getByTestId('day-card-4').getByTestId('recipe-name')).toHaveText('Lasagna');
    await expect(page.getByTestId('day-card-4').getByTestId('dish-line-toggle')).toHaveText(
      'with Caesar Salad, Tiramisu'
    );
    await expect(page.getByTestId('day-card-3').getByTestId('plan-meal-button')).toBeVisible();

    // Move Friday -> Saturday (swap with Tacos)
    await page.getByTestId('day-card-4').getByTestId('planner-drag-handle').focus();
    await page.keyboard.press('ArrowDown');

    await expect(page.getByTestId('day-card-5').getByTestId('recipe-name')).toHaveText('Lasagna');
    await expect(page.getByTestId('day-card-5').getByTestId('dish-line-toggle')).toHaveText(
      'with Caesar Salad, Tiramisu'
    );
    await expect(page.getByTestId('day-card-4').getByTestId('recipe-name')).toHaveText('Tacos');

    // Move Saturday -> Sunday (swap with Order In)
    await page.getByTestId('day-card-5').getByTestId('planner-drag-handle').focus();
    await page.keyboard.press('ArrowDown');

    await expect(page.getByTestId('day-card-6').getByTestId('recipe-name')).toHaveText('Lasagna');
    await expect(page.getByTestId('day-card-6').getByTestId('dish-line-toggle')).toHaveText(
      'with Caesar Salad, Tiramisu'
    );
    await expect(page.getByTestId('day-card-5').getByTestId('non-cooking-indicator')).toBeVisible();
    await expect(page.getByTestId('day-card-5').getByTestId('dish-line-toggle')).toHaveCount(0);

    // Verify Tomorrow leaving Order In behind carries all 3 dishes via mock API
    const tomorrowResult = await page.evaluate(
      async ({ monDate, ids }) => {
        // Move Sunday's 3-dish supper to next Monday leaving Order In on Sunday
        await fetch(`/api/schedule/move?referenceWeekStartDate=${monDate}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            recipeId: ids.RECIPE_LASAGNA,
            weekOffset: 0,
            fromIndex: 6,
            toIndex: 0,
            targetWeekOffset: 1,
            intent: 'tomorrow',
            sourceNonCooking: { kind: 'order_in' },
          }),
        });
        const nextWeek = await fetch(
          `/api/schedule?weekOffset=1&referenceWeekStartDate=${monDate}`
        ).then((r) => r.json());
        const thisWeek = await fetch(
          `/api/schedule?weekOffset=0&referenceWeekStartDate=${monDate}`
        ).then((r) => r.json());
        return {
          sunPlan: thisWeek.data.days[6].plan,
          nextMonDishes: nextWeek.data.days[0].plan.dishes.map(
            (d: { recipe: { name: string } }) => d.recipe.name
          ),
        };
      },
      { monDate, ids: MOCK_IDS }
    );
    expect(tomorrowResult.sunPlan.kind).toBe('notCooking');
    expect(tomorrowResult.nextMonDishes).toEqual(['Lasagna', 'Caesar Salad', 'Tiramisu']);
  });

  test('Save for Next Week on partly prepared Saturday opens CookedDeferConfirmSheet with Lasagna + 1 dish and supports preserve and reset', async ({
    page,
    baseURL,
  }) => {
    const baseUrl = baseURL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    const monDate = toDateStr(currentMonday());
    const satDate = dateAtOffset(5);

    await setupCommonRoutes(page);

    const deferPayloads: Array<{ cookedDisposition?: string }> = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/api/schedule/move')) {
        const body = req.postDataJSON();
        if (body?.intent === 'defer') {
          deferPayloads.push({ cookedDisposition: body.cookedDisposition });
        }
      }
    });

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-5')).toBeVisible();

    await page.evaluate(
      async ({ monDate, satDate, ids }) => {
        await fetch(`/api/recipes/${ids.RECIPE_LASAGNA}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Lasagna', mealTypes: ['Supper'] }),
        });
        await fetch(`/api/recipes/${ids.RECIPE_LIST_02}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Tiramisu', mealTypes: ['Dessert'] }),
        });

        await fetch(`/api/schedule/assign?referenceWeekStartDate=${monDate}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 5, recipeId: ids.RECIPE_LASAGNA }),
        });

        const schedRes = await fetch(
          `/api/schedule?weekOffset=0&referenceWeekStartDate=${monDate}`
        );
        const schedJson = await schedRes.json();
        const satOcc = schedJson.data.days[5].occurrenceId;

        await fetch(`/api/schedule/day/${satDate}/dishes/${ids.RECIPE_LIST_02}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ occurrenceId: satOcc }),
        });

        const projRes = await fetch(
          `/api/recipes/${ids.RECIPE_LIST_02}/ingredient-projection?context=assigned&supperDate=${satDate}&occurrenceId=${satOcc}`
        );
        const projJson = await projRes.json();
        const proj = projJson.data ?? projJson;

        await fetch(`/api/schedule/day/${satDate}/prepare`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedOccurrenceId: satOcc,
            recipeId: ids.RECIPE_LIST_02,
            expectedPlanToken: proj.preparationPlanToken,
            expectedServingVersion: proj.preparationServingVersion,
          }),
        });
      },
      { monDate, satDate, ids: MOCK_IDS }
    );

    await page.reload();
    const saturday = page.getByTestId('day-card-5');
    await expect(saturday.getByTestId('recipe-name')).toHaveText('Lasagna');
    await expect(saturday.getByTestId('dish-line-toggle')).toHaveText('with Tiramisu');

    // Open Pivot Sheet -> Save for Next Week -> CookedDeferConfirmSheet opens
    await saturday.getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-plan-later').click();

    const deferSheet = page.getByTestId('cooked-defer-sheet');
    await expect(deferSheet).toBeVisible();
    await expect(deferSheet.getByTestId('cooked-defer-meal-context')).toContainText(
      'Lasagna + 1 dish'
    );

    // Choose preserve -> moves to next week Monday keeping Tiramisu prepared
    await deferSheet.getByTestId('cooked-defer-preserve').click();
    await expect(deferSheet).toBeHidden();
    expect(deferPayloads[0]?.cookedDisposition).toBe('preserve');

    const preservedWeek = await page.evaluate(async (monDate) => {
      const res = await fetch(`/api/schedule?weekOffset=1&referenceWeekStartDate=${monDate}`);
      return (await res.json()).data;
    }, monDate);
    expect(preservedWeek.days[0].plan.dishes[1].preparation).not.toBeNull();

    // Navigate to next week and Save for Next Week with reset -> clears Tiramisu preparation
    await page.getByTestId('next-week').click();
    const nextMonday = page.getByTestId('day-card-0');
    await expect(nextMonday.getByTestId('recipe-name')).toHaveText('Lasagna');
    await nextMonday.getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-plan-later').click();

    await expect(deferSheet).toBeVisible();
    await deferSheet.getByTestId('cooked-defer-reset').click();
    await expect(deferSheet).toBeHidden();
    expect(deferPayloads[1]?.cookedDisposition).toBe('reset');

    const resetWeek = await page.evaluate(async (monDate) => {
      const res = await fetch(`/api/schedule?weekOffset=2&referenceWeekStartDate=${monDate}`);
      return (await res.json()).data;
    }, monDate);
    expect(resetWeek.days[0].plan.dishes[1].preparation).toBeNull();
  });
});
