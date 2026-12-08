import { swipeCurrentStackCard } from './helpers/stack-swipe';
import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import {
  FILTER_MAIN_IDS,
  MOCK_DETAIL_RECIPE,
  setupRecipesSearchBeforeEach,
} from './helpers/recipes-spec-helpers';

test.describe('Recipes Search Page', () => {
  test.beforeEach(async ({ page }) => {
    await setupRecipesSearchBeforeEach(page);
  });

  for (const locale of ['en', 'fr'] as const) {
    for (const width of [320, 390, 1280]) {
      for (const [id, initial] of [
        [MOCK_IDS.RECIPE_LASAGNA, 4],
        [MOCK_IDS.RECIPE_CARBONARA, null],
      ] as const) {
        test(`servings editor layout ${locale} ${width} ${initial}`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await setupCommonRoutes(page);
          await page.addInitScript((language) => localStorage.setItem('locale', language), locale);
          await page.goto(`/recipes?open=${id}`);
          await page.getByTestId('action-gear-menu').click();
          await page.getByTestId('action-edit-recipe').click();
          const input = page.getByTestId('recipe-edit-servings-input');
          const label = page.locator('label[for="recipe-edit-servings"]');
          const error = page.locator('#recipe-servings-error');
          const sheet = page.getByTestId('recipe-detail-sheet');
          await expect(input).toHaveAccessibleName(locale === 'en' ? 'Servings' : 'Portions');
          await expect(input).toHaveValue(initial == null ? '' : String(initial));
          await input.focus();
          await expect(input).toBeFocused();

          const expectHorizontalField = async () => {
            await expect(label).toBeVisible();
            await expect(input).toBeVisible();
            await expect(async () => {
              const labelBox = (await label.boundingBox())!;
              const inputBox = (await input.boundingBox())!;
              const sheetBox = (await sheet.boundingBox())!;
              expect(labelBox.x + labelBox.width).toBeLessThanOrEqual(inputBox.x);
              expect(
                Math.abs(labelBox.y + labelBox.height / 2 - inputBox.y - inputBox.height / 2)
              ).toBeLessThanOrEqual(2);
              expect(labelBox.x).toBeGreaterThanOrEqual(Math.max(0, sheetBox.x));
              expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(
                Math.min(width, sheetBox.x + sheetBox.width)
              );
              expect(
                await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)
              ).toBeLessThanOrEqual(1);
            }).toPass({ timeout: 5000 });
          };

          await expectHorizontalField();
          if (initial === 4 && width !== 390) {
            await input
              .locator('..')
              .locator('..')
              .screenshot({
                path: `../.task/servings-label/${locale}-${width}-valid.png`,
              });
          }
          await input.fill('0');
          await expect(input).toHaveAttribute('aria-invalid', 'true');
          await expect(input).toHaveAccessibleDescription(
            locale === 'en'
              ? 'Enter a whole number from 1 to 2147483647.'
              : 'Saisissez un nombre entier de 1 à 2147483647.'
          );
          await expect(page.getByTestId('recipe-save-edits')).toBeDisabled();
          await expect(error).toBeVisible();
          await expectHorizontalField();
          const inputBox = (await input.boundingBox())!;
          expect((await error.boundingBox())!.y).toBeGreaterThanOrEqual(
            inputBox.y + inputBox.height
          );
          if (initial === 4 && width !== 390) {
            await input
              .locator('..')
              .locator('..')
              .screenshot({
                path: `../.task/servings-label/${locale}-${width}-invalid.png`,
              });
          }
          await input.fill('4');
          await expect(input).toHaveAttribute('aria-invalid', 'false');
          await expect(error).toHaveCount(0);
          await expectHorizontalField();
        });
      }
    }
  }

  for (const locale of ['en', 'fr'] as const) {
    for (const [id, initial, next] of [
      [MOCK_IDS.RECIPE_LASAGNA, 4, 3],
      [MOCK_IDS.RECIPE_CARBONARA, null, 2],
    ] as const) {
      test(`servings editing ${locale} ${initial} to ${next}: validation cancel retry save reopen`, async ({
        page,
      }) => {
        await setupCommonRoutes(page);
        await page.addInitScript((language) => localStorage.setItem('locale', language), locale);
        await page.goto(`/recipes?open=${id}&reviewAmounts=true`);
        const edit = async () => {
          await page.getByTestId('action-gear-menu').click();
          await page.getByTestId('action-edit-recipe').click();
          return page.getByTestId('recipe-edit-servings-input');
        };
        let input = await edit();
        await expect(input).toHaveAccessibleName(locale === 'en' ? 'Servings' : 'Portions');
        await expect(input).toHaveValue(initial == null ? '' : String(initial));
        // Untouched unknown omits the field; known blank is invalid.
        if (initial == null) {
          const omitted = page.waitForRequest(
            (r) => r.method() === 'PATCH' && r.url().endsWith(`/recipes/${id}`)
          );
          await page.getByTestId('recipe-save-edits').click();
          expect((await omitted).postDataJSON()).not.toHaveProperty('servings');
          input = await edit();
        }
        for (const value of [
          '0',
          '-1',
          '1.5',
          '2147483648',
          'abc',
          ...(initial == null ? [] : ['']),
        ]) {
          await input.fill(value);
          await expect(input).toHaveAttribute('aria-invalid', 'true');
          await expect(input).toHaveAccessibleDescription(
            locale === 'en'
              ? 'Enter a whole number from 1 to 2147483647.'
              : 'Saisissez un nombre entier de 1 à 2147483647.'
          );
          await expect(page.getByTestId('recipe-save-edits')).toBeDisabled();
        }
        await input.fill(String(next));
        await page.getByTestId('recipe-cancel-edits').click();
        input = await edit();
        await expect(input).toHaveValue(initial == null ? '' : String(initial));
        await input.fill(String(next));
        await page.route(`**/api/recipes/${id}`, async (route) => {
          if (route.request().method() !== 'PATCH') return route.fallback();
          await page.unroute(`**/api/recipes/${id}`);
          await route.fulfill({ status: 500, json: { message: 'Save failed' } });
        });
        await page.getByTestId('recipe-save-edits').click();
        await expect(
          page.getByText(
            locale === 'en'
              ? 'Could not save changes. Try again.'
              : "Impossible d'enregistrer les changements. Réessayez."
          )
        ).toBeVisible();
        await expect(input).toHaveValue(String(next));
        await expect(page.getByTestId('recipe-servings')).toHaveCount(initial == null ? 0 : 1);
        await expect(
          page.getByRole('button', {
            name: locale === 'en' ? 'Check saved recipe' : 'Vérifier la recette enregistrée',
            exact: true,
          })
        ).toHaveCount(0);
        await expect(page.getByTestId('recipe-save-edits')).toBeEnabled();
        await page.getByTestId('recipe-save-edits').click();
        await expect(input).toHaveCount(0);
        const count = `${next} ${locale === 'en' ? 'servings' : 'portions'}`;
        await expect(page.getByTestId('recipe-servings')).toHaveText(count);
        await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
        await page.goto(`/recipes?open=${id}&reviewAmounts=true`);
        await expect(page.getByTestId('recipe-servings')).toHaveText(count);
        await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
        const read = await page.evaluate(
          async (id) => (await (await fetch(`/api/recipes/${id}`)).json()).recipe,
          id
        );
        expect(read.servings).toBe(next);
      });
    }
  }

  test('servings editing resets draft and validation on recipe identity changes', async ({
    page,
  }) => {
    await setupCommonRoutes(page);
    await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LASAGNA}&reviewAmounts=true`);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();
    await page.getByTestId('recipe-edit-servings-input').fill('0');
    await expect(page.getByTestId('recipe-edit-servings-input')).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    await page.evaluate(
      (id) => history.pushState(null, '', `/recipes?open=${id}&reviewAmounts=true`),
      MOCK_IDS.RECIPE_CARBONARA
    );
    await expect(page.getByTestId('recipe-edit-servings-input')).toHaveCount(0);
    await expect(page.getByTestId('recipe-servings')).toHaveCount(0);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();
    await expect(page.getByTestId('recipe-edit-servings-input')).toHaveValue('');
    await expect(page.getByTestId('recipe-edit-servings-input')).toHaveAttribute(
      'aria-invalid',
      'false'
    );
  });

  for (const locale of ['en', 'fr'] as const) {
    for (const servings of [4, 1, null]) {
      test(`servings heading ${locale} ${servings} remains read-only and preserves quantities`, async ({
        page,
      }) => {
        await page.addInitScript((language) => localStorage.setItem('locale', language), locale);
        await page.route('**/api/recipes/*', async (route) => {
          if (route.request().method() !== 'GET') return route.fallback();
          await route.fulfill({
            json: {
              recipe: {
                ...MOCK_DETAIL_RECIPE,
                servings,
                ingredients: ['510 g beef', '340 g pasta'],
              },
              updatedAt: '2026-05-04T12:00:00Z',
            },
          });
        });
        await page.goto(`/recipes?open=${MOCK_DETAIL_RECIPE.id}&reviewAmounts=true`);
        const title = locale === 'en' ? 'Ingredients' : 'Ingrédients';
        const label =
          servings === null
            ? ''
            : `${servings} ${locale === 'en' ? (servings === 1 ? 'serving' : 'servings') : servings === 1 ? 'portion' : 'portions'}`;
        const heading = page.getByRole('heading', {
          name: label ? `${title} ${label}` : title,
          exact: true,
        });
        await expect(heading).toBeVisible();
        await expect(heading.locator('button,input,[tabindex]')).toHaveCount(0);
        if (label) await expect(page.getByTestId('recipe-servings')).toHaveText(label);
        await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
        await expect(page.getByText('510 g beef', { exact: true })).toBeVisible();
        await expect(page.getByText('340 g pasta', { exact: true })).toBeVisible();
        await expect(page.getByTestId('recipe-servings')).toHaveCount(servings === null ? 0 : 1);
        await page.getByTestId('action-gear-menu').click();
        await page.getByTestId('action-edit-recipe').click();
        const editHeading = page.getByRole('heading', {
          name: label ? `${title} ${label}` : title,
          exact: true,
        });
        await expect(editHeading).toBeVisible();
        await expect(page.getByTestId('recipe-edit-ingredient-0')).toHaveValue('510 g beef');
        await expect(page.getByTestId('recipe-edit-ingredient-1')).toHaveValue('340 g pasta');
        await expect(editHeading.locator('button,input,[tabindex]')).toHaveCount(0);
      });
    }
  }

  test('known-to-unknown detail identity drops the prior serving badge', async ({ page }) => {
    // Keep detail and dated-projection reads on the same stateful fixture owner.
    await setupCommonRoutes(page, undefined, {
      supperServings: {
        knownRecipe: {
          id: MOCK_IDS.RECIPE_LASAGNA,
          basis: 4,
          quantity: 200,
          unit: 'g',
          ingredient: 'pasta',
        },
      },
    });
    await page.goto(`/recipes?open=${MOCK_IDS.RECIPE_LASAGNA}&reviewAmounts=true`);
    await expect(page.getByTestId('recipe-servings')).toHaveText('4 servings');
    const unknownRead = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`
    );
    await page.evaluate(
      (id) => history.pushState(null, '', `/recipes?open=${id}&reviewAmounts=true`),
      MOCK_IDS.RECIPE_CARBONARA
    );
    const unknown = (await (await unknownRead).json()).recipe;
    expect(unknown.id).toBe(MOCK_IDS.RECIPE_CARBONARA);
    expect(unknown.servings ?? null).toBeNull();
    await expect(page.getByTestId('recipe-detail-name')).toHaveText(unknown.name);
    await expect(page.getByRole('heading', { name: 'Ingredients', exact: true })).toBeVisible();
    await expect(page.getByTestId('recipe-servings')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Set recipe portions', exact: true })
    ).toBeVisible();
  });

  test('removes a recipe from Browse after moving it to the bin without navigation', async ({
    page,
  }) => {
    let deleted = false;
    await page.route('**/api/recipes?**', async (route) => {
      const recipes = deleted
        ? [builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Chicken Stir Fry' })]
        : [
            builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Homemade Lasagna' }),
            builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Chicken Stir Fry' }),
          ];
      await route.fulfill({
        json: { recipes, pagination: { page: 1, limit: 20, total: recipes.length } },
      });
    });
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`, async (route) => {
      if (route.request().method() !== 'DELETE') {
        await route.fallback();
        return;
      }
      deleted = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: MOCK_DETAIL_RECIPE }),
      });
    });

    await page.goto('/recipes?focus=search');
    const recipeCard = page.getByTestId('stack-card-front');
    await recipeCard.click();
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-move-to-bin').click();

    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
    await expect
      .poll(() =>
        recipeCard.evaluateAll((cards) => cards.map((card) => card.getAttribute('data-recipe-id')))
      )
      .toEqual([MOCK_IDS.RECIPE_STIR_FRY]);
    await expect(recipeCard).toContainText('Chicken Stir Fry');
    await expect(recipeCard).not.toContainText('Homemade Lasagna');
    expect(deleted).toBe(true);
    await expect(page).toHaveURL(/\/recipes\?focus=search$/);
  });

  test('searches on Enter and shows the top pick result', async ({ page }) => {
    await page.goto('/recipes?focus=search');

    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('recipe-search-input')).toBeVisible();

    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');

    await expect(page.getByTestId('stack-card-front')).toBeVisible();
    await expect(page.getByTestId('stack-card-front')).toContainText(/Homemade Lasagna/i);
    await expect(page.getByTestId('stack-card-front')).toContainText(/READY IN 45 MINS/i);

    await swipeCurrentStackCard(page, 'left');
    await expect(page.getByTestId('stack-card-front')).toBeVisible();
    await expect(page.getByTestId('stack-card-front')).toContainText(/READY IN 20 MINS/i);
  });

  test('keeps the former Top Pick first without promotional controls or random reordering', async ({
    page,
  }) => {
    await page.goto('/recipes?focus=search');
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');

    await expect(page.getByTestId('stack-card-front')).toContainText('Homemade Lasagna');
    await expect(
      page.getByRole('button', { name: 'Surprise me — show a different pick' })
    ).toHaveCount(0);
    await expect(page.getByText('Name matches your search')).toHaveCount(0);
    await swipeCurrentStackCard(page, 'left');
    await expect(page.getByTestId('stack-card-front').last()).toContainText('Chicken Stir Fry');
  });

  test('planning mode can be cancelled back to the planner', async ({ page }) => {
    await page.goto('/recipes?addToDay=2&weekOffset=0');

    await expect(page.getByTestId('planning-mode-banner')).toBeVisible();
    await page.getByTestId('planning-mode-cancel').click();

    await expect(page).toHaveURL(/\/planner/);
  });

  test('shows the empty state when search returns no matches', async ({ page }) => {
    await page.goto('/recipes?focus=search');

    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await page.getByTestId('recipe-search-input').fill('unfindable');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(page.getByTestId('search-empty-state')).toBeVisible();
  });

  test('groups filter discovery choices and applies Vegetarian as a hard filter', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let lastSearch: Record<string, unknown> | null = null;
    await page.unroute('**/api/recipes/search/filters');
    await page.route('**/api/recipes/search/filters', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          generatedAt: '2026-09-20T00:00:00Z',
          main: [
            { id: FILTER_MAIN_IDS.BEEF, concept: 'beef', label: null },
            { id: FILTER_MAIN_IDS.POULTRY, concept: 'poultry', label: null },
            { id: FILTER_MAIN_IDS.PORK, concept: 'pork', label: null },
            { id: FILTER_MAIN_IDS.FISH, concept: 'fish', label: null },
            { id: FILTER_MAIN_IDS.PASTA, concept: 'pasta', label: null },
            { id: FILTER_MAIN_IDS.VEGETARIAN, concept: 'vegetarian', label: null },
            { id: FILTER_MAIN_IDS.TACO_NIGHT, concept: 'tacos', label: 'Taco night' },
          ],
          mealTypes: ['Supper', 'Lunch', 'Breakfast', 'Dessert'],
          cuisines: { promoted: ['Japanese'], all: ['French', 'Japanese'] },
        }),
      });
    });
    await page.unroute('**/api/recipes/search');
    await page.route('**/api/recipes/search', async (route) => {
      lastSearch = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.goto('/recipes?focus=search');
    await page.getByTestId('mobile-filters-button').click();
    await expect(page.getByTestId('mobile-filter-quick')).toBeVisible();
    await expect(page.getByTestId('mobile-filter-reported')).not.toBeVisible();
    await page.getByTestId('mobile-more-filters').click();
    await expect(page.getByTestId('mobile-filter-reported')).toBeVisible();
    await page.getByTestId('mobile-all-main-filters').click();
    await expect(page.getByTestId('mobile-filter-main-taco-night')).toBeVisible();
    await page.getByTestId('mobile-all-cuisines').click();
    await page.getByTestId('mobile-filter-main-taco-night').click();
    await page.getByTestId('mobile-filter-main-vegetarian').click();
    await page.getByTestId('mobile-filter-meal-Supper').click();
    await page.getByTestId('mobile-filter-cuisine-French').click();
    await page.getByTestId('mobile-filter-apply').click();

    await expect
      .poll(() => lastSearch)
      .toMatchObject({
        filters: { mealTypes: ['Supper'], cuisines: ['French'], vegetarianOnly: true },
        preferences: { concepts: ['tacos'] },
      });
  });
});
