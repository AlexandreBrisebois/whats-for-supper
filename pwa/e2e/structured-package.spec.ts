import { test, expect } from './fixtures';
import { setupCommonRoutes, MOCK_IDS } from './mock-api';
import { cookingStepRecipe } from './cooking-step-fixture';

test.use({ appLocale: 'en', dateOnlyClock: true });

test('ordinary editor adds declared package, projects fraction in detail and Cooks Mode, and clears package', async ({
  page,
  baseURL,
}) => {
  const recipe: any = cookingStepRecipe();
  await setupCommonRoutes(page, undefined, {
    structuredEditor: recipe,
    supperServings: {
      knownRecipe: { id: recipe.id, basis: 4, quantity: 200, ingredient: 'pasta', unit: 'g' },
    },
  });
  await page
    .context()
    .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! }]);
  await page.goto(`/recipes?open=${recipe.id}`);
  await expect(page.getByTestId('recipe-detail-name')).toHaveText(recipe.name);
  await page.evaluate(async (id) => {
    await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: id }),
    });
    const state = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
    await fetch('/api/schedule/servings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        weekOffset: 0,
        referenceWeekStartDate: '2026-05-04',
        expectedVersion: state.version,
        defaultServings: 1,
        days: [],
      }),
    });
  }, recipe.id);

  const edit = async () => {
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();
    await expect(page.getByTestId('recipe-edit-amount-0')).toBeVisible();
  };
  const save = async () => {
    const response = page.waitForResponse(
      (value) =>
        value.request().method() === 'PATCH' &&
        new URL(value.url()).pathname === `/api/recipes/${recipe.id}`
    );
    await page.getByTestId('recipe-save-edits').click();
    const result = await response;
    expect(result.status()).toBe(200);
    await expect(page.getByTestId('recipe-save-edits')).toHaveCount(0);
    return result.request().postDataJSON();
  };

  await edit();
  await page.getByTestId('recipe-add-ingredient').click();
  await page.getByTestId('recipe-edit-amount-1').fill('2');
  await page.getByTestId('recipe-edit-unit-1').selectOption('can');
  await page.getByTestId('recipe-edit-ingredient-1').fill('tomatoes');
  const options = page
    .locator('details')
    .filter({ has: page.getByTestId('recipe-edit-package-enabled-1') });
  await options.locator('summary').click();
  await options.getByRole('textbox', { name: 'Shopping name', exact: true }).fill('tomato');
  await page.getByTestId('recipe-edit-package-enabled-1').check();
  await expect(page.getByTestId('recipe-edit-package-count-unit-1')).toHaveValue('can');
  await page.getByTestId('recipe-edit-package-capacity-1').fill('400');
  await page.getByTestId('recipe-edit-package-unit-1').selectOption('g');
  await page.getByTestId('recipe-edit-package-basis-1').selectOption('net');
  const sent = await save();
  expect(sent.ingredientLines[1].package).toEqual({
    countUnit: { text: 'can', definitionId: null },
    capacity: {
      amount: { kind: 'scalar', value: { n: '400', d: '1' } },
      unit: { text: 'g', definitionId: null },
    },
    basis: 'net',
  });
  expect(sent.ingredientLines[1].packageEscaped).toBeUndefined();

  await page.goto('/planner');
  await page.getByTestId('day-card-0').getByTestId('edit-recipe-button').click();
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText(
    '1/2 can tomatoes (400 g / can; net)'
  );
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooks-mode-overlay')).toHaveCSS('opacity', '1');
  const packageIngredient = page.getByTestId('ingredient-toggle').filter({ hasText: 'tomatoes' });
  await expect(packageIngredient).toContainText('1/2 can tomatoes (400 g / can; net)');

  await page.goto(`/recipes?open=${recipe.id}`);
  await expect(page.getByTestId('recipe-detail-name')).toHaveText(recipe.name);
  await edit();
  const savedOptions = page
    .locator('details')
    .filter({ has: page.getByTestId('recipe-edit-package-enabled-1') });
  await savedOptions.locator('summary').click();
  await page.getByTestId('recipe-edit-package-enabled-1').uncheck();
  expect((await save()).ingredientLines[1].package).toBeNull();
  await edit();
  await page.getByTestId('recipe-edit-amount-1').fill('3');
  expect((await save()).ingredientLines[1].package).toBeNull();
});
