import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  MOCK_IDS,
  builders,
  mockNonCookingSchedule,
  mockSupperServings,
  setupCommonRoutes,
} from './mock-api';
import { asCurrentRecipe } from './current-recipe';
import { applyStructuredEditorPatch } from './mock-api/recipes/structured-editor';
import type { RecipeDto } from '../src/lib/api/generated/models';

const FILTER_MAIN_IDS = {
  BEEF: 'beef',
  POULTRY: 'poultry',
  PORK: 'pork',
  FISH: 'fish',
  PASTA: 'pasta',
  VEGETARIAN: 'vegetarian',
  TACO_NIGHT: 'taco-night',
} as const;

const MOCK_SEARCH_RESULTS = {
  first: {
    id: MOCK_IDS.RECIPE_LASAGNA,
    name: 'Homemade Lasagna',
    imageUrl: 'https://images.unsplash.com/photo-1574894709920-11b28e7367e3',
    totalTime: 'PT45M',
    rating: 3,
    isDiscoverable: true,
    notes: null,
    reasons: [{ source: 'name-match', label: 'Name matches your search' }],
    isPromotionEligible: true,
  },
  secondary: [
    {
      id: MOCK_IDS.RECIPE_STIR_FRY,
      name: 'Chicken Stir Fry',
      imageUrl: 'https://images.unsplash.com/photo-1559847844-5315695dadae',
      totalTime: 'PT20M',
      rating: 2,
      isDiscoverable: true,
      notes: null,
      reasons: [{ source: 'name-match', label: 'Name matches your search' }],
      isPromotionEligible: true,
    },
    {
      id: MOCK_IDS.RECIPE_TACOS,
      name: 'Beef Tacos',
      imageUrl: 'https://images.unsplash.com/photo-1565299585323-38d6b0865b47',
      totalTime: 'PT25M',
      rating: 2,
      isDiscoverable: true,
      notes: null,
      reasons: [{ source: 'name-match', label: 'Name matches your search' }],
      isPromotionEligible: true,
    },
  ],
};

const MOCK_DETAIL_RECIPE = builders.recipe({
  id: MOCK_IDS.RECIPE_LASAGNA,
  name: 'Homemade Lasagna',
  description: 'Layered comfort food for the whole family.',
  imageUrl: 'https://images.unsplash.com/photo-1574894709920-11b28e7367e3',
  totalTime: 'PT45M',
  rating: 3,
  notes: 'Family favorite on rainy nights.',
  ingredients: ['Pasta', 'Tomato', 'Cheese'],
});

async function setupRecipesBase(page: Page, structuredEditor?: RecipeDto) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  return setupCommonRoutes(page, undefined, { structuredEditor });
}

async function setupDefaultSearchAndListRoutes(page: Page) {
  await page.route('**/api/recipes/search', async (route) => {
    const body = route.request().postDataJSON() as { query?: string };
    const query = body?.query ?? '';
    const response =
      query === 'chicken'
        ? {
            results: [MOCK_SEARCH_RESULTS.first, ...MOCK_SEARCH_RESULTS.secondary],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          }
        : {
            results: [],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          };

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: response }),
    });
  });

  await page.route('**/api/recipes?**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        recipes: [
          builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Homemade Lasagna' }),
          builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Chicken Stir Fry' }),
          builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Beef Tacos' }),
        ],
        pagination: { page: 1, limit: 20, total: 3 },
      }),
    });
  });
}

test.describe('Recipes Search Page', () => {
  test('servings editing en 4 to 3: validation cancel retry save reopen', async ({ page }) => {
    const id = MOCK_IDS.RECIPE_LASAGNA;
    const initial = 4;
    const next = 3;
    await setupRecipesBase(page, asCurrentRecipe({ id, servings: initial }));
    await page.addInitScript(() => localStorage.setItem('locale', 'en'));
    await page.goto(`/recipes?open=${id}&reviewAmounts=true`);
    const edit = async () => {
      await page.getByTestId('action-gear-menu').click();
      await page.getByTestId('action-edit-recipe').click();
      return page.getByTestId('recipe-edit-servings-input');
    };
    let input = await edit();
    await expect(input).toHaveAccessibleName('Servings');
    await expect(input).toHaveValue(String(initial));
    await input.fill(String(next));
    await page.getByTestId('recipe-cancel-edits').click();
    input = await edit();
    await expect(input).toHaveValue(String(initial));
    await input.fill(String(next));
    let patchAttempts = 0;
    await page.route(`**/api/recipes/${id}`, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      patchAttempts++;
      if (patchAttempts === 1) {
        await route.fulfill({ status: 500, json: { message: 'Save failed' } });
        return;
      }
      await route.fallback();
    });
    await page.getByTestId('recipe-save-edits').click();
    await expect(page.getByText('Could not save changes. Try again.')).toBeVisible();
    await expect(input).toHaveValue(String(next));
    await expect(page.getByTestId('recipe-servings')).toHaveCount(1);
    await expect(
      page.getByRole('button', {
        name: 'Check saved recipe',
        exact: true,
      })
    ).toHaveCount(0);
    await expect(page.getByTestId('recipe-save-edits')).toBeEnabled();
    await page.getByTestId('recipe-save-edits').click();
    await expect(input).toHaveCount(0);
    const count = `${next} servings`;
    await expect(page.getByTestId('recipe-servings')).toHaveText(count);
    await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
    await page.goto(`/recipes?open=${id}&reviewAmounts=true`);
    await expect(page.getByTestId('recipe-servings')).toHaveText(count);
    await expect(page.getByTestId('recipe-original-yield')).toHaveCount(0);
  });

  test('groups filter discovery choices and applies Vegetarian as a hard filter', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupRecipesBase(page);
    await setupDefaultSearchAndListRoutes(page);

    let lastSearch: Record<string, unknown> | null = null;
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

  test('edits recipe card fields from a single edit mode', async ({ page }) => {
    const commonRoutes = await setupRecipesBase(page);
    await setupDefaultSearchAndListRoutes(page);

    let lastPatchBody: Record<string, unknown> | null = null;
    const recipe: any = asCurrentRecipe(MOCK_DETAIL_RECIPE);

    const schedule = builders.scheduleDays() as any;
    await mockNonCookingSchedule(page, schedule);
    await mockSupperServings(page, () => schedule, {
      readFamilyCount: commonRoutes.readFamilyCount,
      readRecipe: (id) => (id === recipe.id ? recipe : builders.recipe({ id })),
    });
    await page.route('**/api/recipes/*', async (route) => {
      const method = route.request().method();
      if (new URL(route.request().url()).pathname !== `/api/recipes/${recipe.id}`)
        return route.fallback();

      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe }),
        });
        return;
      }

      if (method === 'PATCH') {
        lastPatchBody = route.request().postDataJSON() as Record<string, unknown>;
        const saved = applyStructuredEditorPatch(recipe, lastPatchBody);
        if (saved.status !== 200) return route.fulfill(saved);
        Object.assign(recipe, saved.body.recipe);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe }),
        });
        return;
      }

      await route.fallback();
    });

    await page.goto('/recipes?focus=search&reviewAmounts=true');

    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('recipe-ingredient-projection').getByRole('listitem')).toHaveText(
      ['Pasta', 'Tomato', 'Cheese']
    );

    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();
    await page.getByTestId('recipe-edit-name-input').fill('Rainy Night Lasagna');
    await page
      .getByTestId('recipe-edit-description-input')
      .fill('Layered comfort food with extra sauce.');
    await page.getByTestId('recipe-edit-ingredient-1').fill('San Marzano tomato');
    await page.getByTestId('recipe-save-edits').click();

    await expect
      .poll(() => lastPatchBody)
      .toMatchObject({
        name: 'Rainy Night Lasagna',
        description: 'Layered comfort food with extra sauce.',
        ingredientLines: [
          { description: 'Pasta' },
          { description: 'San Marzano tomato' },
          { description: 'Cheese' },
        ],
      });
    await expect(page.getByTestId('recipe-detail-name')).toContainText('Rainy Night Lasagna');
    await expect(page.getByText('San Marzano tomato')).toBeVisible();
    await expect(page.getByTestId('recipe-ingredient-projection').getByRole('listitem')).toHaveText(
      ['Pasta', 'San Marzano tomato', 'Cheese']
    );
  });

  test('seamlessly auto-restarts expired 409 search continuation once and falls back to retry', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await setupRecipesBase(page);
    await setupDefaultSearchAndListRoutes(page);

    const searchCalls: Array<string | undefined> = [];
    await page.route('**/api/recipes/search', async (route) => {
      const body = route.request().postDataJSON() as { continuationToken?: string };
      searchCalls.push(body?.continuationToken);
      const callNumber = searchCalls.length;

      if (callNumber === 1) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              results: [MOCK_SEARCH_RESULTS.first, ...MOCK_SEARCH_RESULTS.secondary],
              nextCursor: 'cursor-expired-1',
              appliedFilters: {},
              searchMode: 'explicit',
              resultPath: 'lexical-only',
            },
          }),
        });
        return;
      }

      if (callNumber === 2 || callNumber === 4) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'expired' }),
        });
        return;
      }

      if (callNumber === 3) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              results: [
                MOCK_SEARCH_RESULTS.first,
                ...MOCK_SEARCH_RESULTS.secondary,
                {
                  id: MOCK_IDS.RECIPE_SPAGHETTI,
                  name: 'Spaghetti Bolognese',
                  imageUrl: 'https://images.unsplash.com/photo-1574894709920-11b28e7367e3',
                  totalTime: 'PT30M',
                  rating: 3,
                  isDiscoverable: true,
                  notes: null,
                  reasons: [{ source: 'name-match', label: 'Name matches your search' }],
                  isPromotionEligible: true,
                },
              ],
              nextCursor: 'cursor-expired-2',
              appliedFilters: {},
              searchMode: 'explicit',
              resultPath: 'lexical-only',
            },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [MOCK_SEARCH_RESULTS.first, ...MOCK_SEARCH_RESULTS.secondary],
            nextCursor: null,
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.goto('/recipes?addToDay=2&weekOffset=0');

    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(page.getByTestId('stack-card-front')).toBeVisible();

    await page.evaluate(() => {
      window.dispatchEvent(new Event('browse-list-load-more'));
    });

    await expect.poll(() => searchCalls.length).toBe(3);
    expect(searchCalls[1]).toBe('cursor-expired-1');
    expect(searchCalls[2]).toBeUndefined();
    await expect(page.getByTestId('stack-card-front')).toBeVisible();
    await expect(page.getByTestId('search-restart-expired')).toHaveCount(0);
    await expect(page.getByTestId('search-load-more-error')).toHaveCount(0);

    await page.evaluate(() => {
      window.dispatchEvent(new Event('browse-list-load-more'));
    });

    await expect.poll(() => searchCalls.length).toBe(4);
    await expect(page.getByTestId('search-restart-expired')).toHaveCount(0);
    const loadMoreError = page.getByTestId('search-load-more-error');
    await expect(loadMoreError).toBeVisible();
    const retryBtn = page.getByTestId('search-load-more-retry');
    await expect(retryBtn).toBeVisible();

    await retryBtn.click();
    await expect.poll(() => searchCalls.length).toBe(5);
    expect(searchCalls[4]).toBeUndefined();
    await expect(page.getByTestId('search-load-more-error')).toHaveCount(0);
  });
});

test.describe('Recipe Hero Actions', () => {
  async function setupHeroRoutes(page: Page) {
    await setupRecipesBase(page);

    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipe: builders.recipe({
            id: MOCK_IDS.RECIPE_LASAGNA,
            name: 'Hero Test Recipe',
            imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
            sourceType: 'url',
            canReimport: true,
            imageCount: 1,
          }),
          updatedAt: new Date().toISOString(),
        }),
      });
    });

    await page.route('**/api/recipes/search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [
              builders.recipe({
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Hero Test Recipe',
              }),
            ],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.route('**/api/family', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, name: 'Alex' })],
        }),
      });
    });
  }

  async function openHeroRecipeDetail(page: Page) {
    await page.goto('/recipes?focus=search');
    await page.getByTestId('recipe-search-input').fill('Hero Test Recipe');
    await page.getByTestId('recipe-search-input').press('Enter');

    const recipeCard = page.getByTestId('stack-card-front');
    await expect(recipeCard).toBeVisible();
    await expect(recipeCard).toHaveAttribute('data-recipe-id', MOCK_IDS.RECIPE_LASAGNA);
    await recipeCard.click();

    await expect(page.getByTestId('recipe-detail-name')).toContainText('Hero Test Recipe');
  }

  test('regenerate hero triggers API and shows toast', async ({ page }) => {
    await setupHeroRoutes(page);
    let regenerateCalled = false;
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero/regenerate`, async (route) => {
      regenerateCalled = true;
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'queued' }),
      });
    });

    await openHeroRecipeDetail(page);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();
    await page.getByTestId('hero-action-regenerate').click();

    await expect(page.getByText('Regenerating hero image...')).toBeVisible();
    expect(regenerateCalled).toBe(true);
  });

  test('camera action triggers file upload and shows toast', async ({ page }) => {
    await setupHeroRoutes(page);
    let uploadCalled = false;
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/originals`, async (route) => {
      uploadCalled = true;
      await route.fallback();
    });

    await openHeroRecipeDetail(page);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-edit-recipe').click();

    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.getByTestId('hero-action-camera').click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles({
      name: 'test-photo.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from('fake-image-data'),
    });

    await expect(page.getByText('Uploading photo...')).toHaveCount(0);
    await expect(page.getByText('Regenerating hero image...')).toBeVisible();
    expect(uploadCalled).toBe(true);
  });
});

test.describe('RecipeDetailSheet — Swipe-Back & History Dismissal', () => {
  test('browser back dismisses detail back to mounted /recipes then returns to /home on second back', async ({
    page,
  }) => {
    await setupRecipesBase(page);
    await setupDefaultSearchAndListRoutes(page);

    await page.goto('/home');
    await page.getByTestId('nav-item-recipes').click();
    await expect(page).toHaveURL(/\/recipes/);

    await page.getByTestId('recipes-search-disclosure').click();
    const searchInput = page.getByTestId('recipe-search-input');
    await searchInput.fill('chicken');
    await searchInput.press('Enter');

    const card = page.getByTestId('stack-card-front');
    await expect(card).toBeVisible();
    await card.click();

    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    await expect(page).toHaveURL(/\/recipes/);
    await expect(page.getByTestId('recipe-search-input')).toHaveValue('chicken');
    await expect(page.getByTestId('stack-card-front')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/home/);
  });

  test('closing via X leaves history clean so one back gesture returns to /home', async ({
    page,
  }) => {
    await setupRecipesBase(page);
    await setupDefaultSearchAndListRoutes(page);

    await page.goto('/home');
    await page.getByTestId('nav-item-recipes').click();
    await expect(page).toHaveURL(/\/recipes/);

    await page.getByTestId('recipes-search-disclosure').click();
    const searchInput = page.getByTestId('recipe-search-input');
    await searchInput.fill('chicken');
    await searchInput.press('Enter');

    const card = page.getByTestId('stack-card-front');
    await expect(card).toBeVisible();
    await card.click();

    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-close-sheet').click();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/home/);
  });

  test('forward navigation via Planned lands on /planner without bouncing back', async ({
    page,
  }) => {
    await setupRecipesBase(page);
    await page.goto('/planner');
    await page.evaluate(async (recipeId) => {
      await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekOffset: 1,
          dayIndex: 4,
          recipeId,
        }),
      });
    }, MOCK_IDS.RECIPE_LASAGNA);

    await page.goto(
      `/recipes?addToDay=4&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
    );
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await expect(page.getByTestId('action-planned')).toBeVisible();

    await page.getByTestId('action-planned').click();
    await expect(page).toHaveURL(/\/planner/);
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/planner/);
  });

  test('sequential browser back peels off CooksMode, then RecipeDetailSheet, then returns to /home', async ({
    page,
  }) => {
    await setupRecipesBase(page);
    await setupDefaultSearchAndListRoutes(page);

    await page.goto('/home');
    await page.getByTestId('nav-item-recipes').click();
    await expect(page).toHaveURL(/\/recipes/);

    await page.getByTestId('recipes-search-disclosure').click();
    const searchInput = page.getByTestId('recipe-search-input');
    await searchInput.fill('chicken');
    await searchInput.press('Enter');

    const card = page.getByTestId('stack-card-front');
    await expect(card).toBeVisible();
    await card.click();

    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-cooks-mode').click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId('cooks-mode-overlay')).toHaveCount(0);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();

    await page.goBack();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    await expect(page).toHaveURL(/\/recipes/);

    await page.goBack();
    await expect(page).toHaveURL(/\/home/);
  });
});
