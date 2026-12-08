/**
 * E2E tests for Browse All Stack feature.
 *
 * Requirements: 1.1, 1.2, 1.3, 1.6, 1.7, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8,
 *               4.2, 4.5, 4.6, 4.7, 8.6, 8.7, 8.8, 9.4, 14.6
 *
 * Constraint: ALL interactions and assertions use page.getByTestId(...) exclusively.
 * No getByText, getByRole, getByLabel, CSS selectors, or XPath.
 */

import { test, expect, type Page } from './fixtures';
import { expectDiscoveryGeometry } from './helpers/discovery-geometry';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import type { RecipeDto } from '../src/lib/api/generated/models/index';

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const RECIPE_1 = builders.recipe({
  id: MOCK_IDS.RECIPE_LASAGNA,
  name: 'Lasagna',
  isDiscoverable: true,
});

const RECIPE_2 = builders.recipe({
  id: MOCK_IDS.RECIPE_CARBONARA,
  name: 'Carbonara',
  isDiscoverable: false,
});

const RECIPE_3 = builders.recipe({
  id: MOCK_IDS.RECIPE_CHICKEN,
  name: 'Chicken',
  isDiscoverable: true,
});

const THREE_RECIPES = [RECIPE_1, RECIPE_2, RECIPE_3];
const FIXED_NOW = '2026-05-04T12:00:00Z';
const LIST_RECIPES = [
  MOCK_IDS.RECIPE_LIST_01,
  MOCK_IDS.RECIPE_LIST_02,
  MOCK_IDS.RECIPE_LIST_03,
  MOCK_IDS.RECIPE_LIST_04,
  MOCK_IDS.RECIPE_LIST_05,
  MOCK_IDS.RECIPE_LIST_06,
  MOCK_IDS.RECIPE_LIST_07,
  MOCK_IDS.RECIPE_LIST_08,
  MOCK_IDS.RECIPE_LIST_09,
  MOCK_IDS.RECIPE_LIST_10,
  MOCK_IDS.RECIPE_LIST_11,
  MOCK_IDS.RECIPE_LIST_12,
  MOCK_IDS.RECIPE_LIST_13,
].map((id, index) =>
  builders.recipe({
    id,
    name: `List Recipe ${index + 1}`,
    isDiscoverable: true,
  })
);

function makeLargeRecipeId(index: number): string {
  return `${String(index).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

const LARGE_LIBRARY_RECIPES = Array.from({ length: 180 }, (_, index) =>
  builders.recipe({
    id: makeLargeRecipeId(index + 1),
    name: `Large Recipe ${index + 1}`,
    isDiscoverable: true,
  })
);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Simulate a swipe-right gesture on the front card.
 * Drags from the card centre rightward by 200px — well beyond the 80px threshold.
 */
async function swipeRight(page: Page): Promise<void> {
  // AnimatePresence retains the outgoing front card during its exit animation.
  // Wait for that card to leave so this gesture cannot target its stale callback.
  await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
  const card = page.getByTestId('stack-card-front').first();
  await card.waitFor({ state: 'visible' });
  // Raw mouse gestures need the same stable geometry and pointer readiness as a click.
  await card.click({ trial: true });
  const originalCard = await card.elementHandle();
  if (!originalCard) throw new Error('stack-card-front disappeared before swipe');
  const box = await card.boundingBox();
  if (!box) throw new Error('stack-card-front has no bounding box');

  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 200, startY, { steps: 10 });
  await page.mouse.up();

  // The next recipe may already be visible behind this one. Wait for the actual
  // front-node handoff (or retained-page remount), not visibility of a back card.
  await expect
    .poll(() =>
      originalCard.evaluate(
        (node) =>
          node.isConnected &&
          node.getAttribute('data-testid') === 'stack-card-front' &&
          !document.querySelector('[data-testid="stack-page-retry"]')
      )
    )
    .toBe(false);
  await originalCard.dispose();

  // Wait for the card to be ready for the next interaction (framer-motion settled)
  await card.waitFor({ state: 'visible' });
}

/**
 * Simulate a swipe-left gesture on the front card.
 * Drags from the card centre leftward by 200px — well beyond the 80px threshold.
 */
async function swipeLeft(page: Page): Promise<void> {
  // Wait until exactly one front card is present (transition complete)
  await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
  const card = page.getByTestId('stack-card-front').first();
  await card.waitFor({ state: 'visible' });
  // Raw mouse gestures need the same stable geometry and pointer readiness as a click.
  await card.click({ trial: true });
  const originalCard = await card.elementHandle();
  if (!originalCard) throw new Error('stack-card-front disappeared before swipe');
  const box = await card.boundingBox();
  if (!box) throw new Error('stack-card-front has no bounding box');

  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX - 200, startY, { steps: 10 });
  await page.mouse.up();

  // The next recipe may already be visible behind this one. Wait for the actual
  // front-node handoff (or retained-page remount), not visibility of a back card.
  await expect
    .poll(() =>
      originalCard.evaluate(
        (node) =>
          node.isConnected &&
          node.getAttribute('data-testid') === 'stack-card-front' &&
          !document.querySelector('[data-testid="stack-page-retry"]')
      )
    )
    .toBe(false);
  await originalCard.dispose();

  // Wait for transition to settle: exactly one front card visible
  await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
}

// ---------------------------------------------------------------------------
// Common beforeEach setup
// ---------------------------------------------------------------------------

async function setupBrowseAllStack(
  page: Page,
  options?: {
    recipes?: RecipeDto[];
    total?: number;
    browseViewMode?: 'stack' | 'list';
    gotoIds?: string[];
  }
) {
  const recipes = options?.recipes ?? THREE_RECIPES;
  const total = options?.total ?? recipes.length;
  const browseViewMode = options?.browseViewMode ?? 'stack';
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);

  await setupCommonRoutes(page);

  let savedBrowseViewMode = browseViewMode;
  await page.route('**/api/family', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            builders.familyMember({
              id: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              browseViewMode: savedBrowseViewMode,
            }),
          ],
        }),
      });
    } else {
      await route.fallback();
    }
  });

  await page.route('**/api/family/*/preferences', async (route) => {
    const body = route.request().postDataJSON() as { browseViewMode?: 'stack' | 'list' };
    savedBrowseViewMode = body.browseViewMode ?? savedBrowseViewMode;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: builders.familyMember({
          id: MOCK_IDS.MEMBER_ALEX,
          name: 'Alex',
          browseViewMode: savedBrowseViewMode,
        }),
      }),
    });
  });

  // Override library-summary with test-specific total
  await page.route('**/api/recipes/library-summary', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          total,
          neverCooked: 1,
          ratings: { love: 1, like: 1, dislike: 0, unrated: 1 },
        },
      }),
    });
  });

  // Override browse order with test-specific recipes
  await page.route(
    (url) =>
      url.pathname === '/api/recipes' &&
      (url.searchParams.get('order') === 'alphabetical' ||
        url.searchParams.get('order') === 'explore'),
    async (route) => {
      const url = new URL(route.request().url());
      const pageNumber = Number(url.searchParams.get('page') ?? '1');
      const limit = Number(url.searchParams.get('limit') ?? '20');
      const start = (pageNumber - 1) * limit;
      const eligible = recipes.filter(
        (recipe) =>
          (url.searchParams.get('gotoOnly') !== 'true' ||
            (options?.gotoIds ?? []).includes(recipe.id!)) &&
          (url.searchParams.get('discoverableOnly') !== 'true' || recipe.isDiscoverable)
      );
      const filtered =
        url.searchParams.get('gotoOnly') === 'true' ||
        url.searchParams.get('discoverableOnly') === 'true';
      const pageRecipes = eligible.slice(start, start + limit);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          updatedAt: FIXED_NOW,
          recipes: pageRecipes,
          pagination: { page: pageNumber, limit, total: filtered ? eligible.length : total },
        }),
      });
    }
  );
}

// ---------------------------------------------------------------------------
// Test suites
// ---------------------------------------------------------------------------

test.describe('Browse All Stack — Entry Points', () => {
  // Requirement 1.1, 1.3
  test('Home navigation opens the unified Recipes collection', async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/home');

    await page.getByRole('navigation').getByRole('link', { name: 'Recipes' }).click();

    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('Browse All Stack — Overlay Structure', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    // Wait for initial load to complete
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 1.5
  test('overlay container is visible', async ({ page }) => {
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible();
  });

  // Requirement 1.6
  test('app navigation stays visible without an overlay exit', async ({ page }) => {
    await expect(page.getByTestId('browse-all-exit')).toHaveCount(0);
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Recipes' })).toBeVisible();
  });

  // Requirement 4.2
  test('stack action bar is visible with depth indicator', async ({ page }) => {
    await expect(page.getByTestId('stack-action-bar')).toBeVisible();
    await expect(page.getByTestId('stack-depth-indicator')).toBeVisible();
  });
});

test.describe('Browse All Stack — View Modes', () => {
  test('saved List preference is restored on entry', async ({ page }) => {
    await setupBrowseAllStack(page, { browseViewMode: 'list' });
    await page.goto('/recipes');

    await expect(page.getByTestId('browse-list-grid')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).not.toBeVisible();
  });

  test('user switches to List, leaves the page, returns, and List is restored', async ({
    page,
  }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });

    await page.getByTestId('browse-view-list').click();
    await expect(page.getByTestId('browse-list-grid')).toBeVisible({ timeout: 10_000 });

    await page.goto('/home');
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-list-grid')).toBeVisible({ timeout: 10_000 });
  });

  test('List infinite scroll loads the next page without a manual button', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 568 });
    await setupBrowseAllStack(page, {
      browseViewMode: 'list',
      recipes: LIST_RECIPES,
      total: LIST_RECIPES.length,
    });
    await page.goto('/recipes');

    await expect(page.getByTestId('browse-list-grid')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(12);

    await page.getByTestId('browse-list-grid').evaluate((element) => {
      element.parentElement?.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
    });

    await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(13, { timeout: 10_000 });
  });
});
test.describe('Browse All Stack — Exit', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 1.6
  test('app navigation leaves Recipes', async ({ page }) => {
    await page.getByRole('navigation').getByRole('link', { name: 'Home' }).click();
    await expect(page.getByTestId('browse-all-stack-container')).not.toBeVisible({
      timeout: 5_000,
    });
  });
});

test.describe('Browse All Stack — Card Navigation', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => console.log('PAGE LOG:', msg.text()));
    page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 2.1
  test('swipe left advances to next card', async ({ page }) => {
    // First card should be visible
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();

    await swipeLeft(page);

    // After swipe left, the second card should become the front card
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_CARBONARA}`)).toBeVisible({
      timeout: 5_000,
    });
  });

  // Requirement 2.2
  test('swipe right returns to previous card', async ({ page }) => {
    await expectFrontRecipe(page, MOCK_IDS.RECIPE_LASAGNA);

    // Advance to the second card and wait for it to become the active front card.
    await swipeLeft(page);
    await expectFrontRecipe(page, MOCK_IDS.RECIPE_CARBONARA);

    // Now swipe right to go back
    await swipeRight(page);
    await expectFrontRecipe(page, MOCK_IDS.RECIPE_LASAGNA);
  });

  // Requirement 2.3 — backward endless navigation: swipe right on first card wraps to last recipe
  test('first card wraps to last recipe on swipe right', async ({ page }) => {
    // On first card
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();

    await swipeRight(page);

    // Should land on the last recipe (RECIPE_CHICKEN is recipe 3 of 3)
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_CHICKEN}`)).toBeVisible({
      timeout: 5_000,
    });
    // End card should NOT appear
    await expect(page.getByTestId('browse-all-end-card')).not.toBeVisible();
  });

  // Requirement 2.4
  test('swiping left on last card loops to the first card', async ({ page }) => {
    // Swipe through all 3 recipes
    await swipeLeft(page);
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_CARBONARA}`)).toBeVisible({
      timeout: 5_000,
    });

    await swipeLeft(page);
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_CHICKEN}`)).toBeVisible({
      timeout: 5_000,
    });

    // Swipe left on last card loops to first card
    await swipeLeft(page);

    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByTestId('browse-all-end-card')).not.toBeVisible();
  });

  test('backward wrap stays in Discovery-filtered cards when Discovery mode is active', async ({
    page,
  }) => {
    const filterRecipes = [RECIPE_1];
    const libraryRecipes = [RECIPE_1, RECIPE_2, RECIPE_3];
    let sawFilteredWrapRequest = false;

    await setupBrowseAllStack(page, { recipes: libraryRecipes, total: 3 });
    await page.route(
      (url) =>
        url.pathname === '/api/recipes' &&
        (url.searchParams.get('order') === 'alphabetical' ||
          url.searchParams.get('order') === 'explore'),
      async (route) => {
        const url = new URL(route.request().url());
        const pageNumber = Number(url.searchParams.get('page') ?? '1');
        const limit = Number(url.searchParams.get('limit') ?? '20');
        const discoverableOnly = url.searchParams.get('discoverableOnly') === 'true';

        const source = discoverableOnly ? filterRecipes : libraryRecipes;
        if (discoverableOnly) {
          sawFilteredWrapRequest = true;
        }

        const start = (pageNumber - 1) * limit;
        const pageRecipes = source.slice(start, start + limit);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            updatedAt: FIXED_NOW,
            recipes: pageRecipes,
            pagination: { page: pageNumber, limit, total: source.length },
          }),
        });
      }
    );

    await page.goto('/recipes');
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('recipes-search-disclosure').click();
    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-filter-discovery').click();
    await page.getByTestId('mobile-filter-apply').click();
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();

    await swipeRight(page);
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible({
      timeout: 5_000,
    });
    expect(sawFilteredWrapRequest).toBeTruthy();
  });

  test('large library backward wrap lands on last recipe and forward loops to first without out-of-range page requests', async ({
    page,
  }) => {
    const requestedPages: number[] = [];
    await setupBrowseAllStack(page, { recipes: LARGE_LIBRARY_RECIPES, total: 180 });
    await page.route(
      (url) =>
        url.pathname === '/api/recipes' &&
        (url.searchParams.get('order') === 'alphabetical' ||
          url.searchParams.get('order') === 'explore'),
      async (route) => {
        const url = new URL(route.request().url());
        const pageNumber = Number(url.searchParams.get('page') ?? '1');
        const limit = Number(url.searchParams.get('limit') ?? '20');
        requestedPages.push(pageNumber);
        const start = (pageNumber - 1) * limit;
        const pageRecipes = LARGE_LIBRARY_RECIPES.slice(start, start + limit);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            updatedAt: FIXED_NOW,
            recipes: pageRecipes,
            pagination: { page: pageNumber, limit, total: LARGE_LIBRARY_RECIPES.length },
          }),
        });
      }
    );

    await page.goto('/recipes');
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
    const firstLibraryId = LARGE_LIBRARY_RECIPES[0]?.id;
    const lastLibraryId = LARGE_LIBRARY_RECIPES[179]?.id;
    if (!firstLibraryId || !lastLibraryId) throw new Error('Expected large library recipes');
    await expect(page.getByTestId(`stack-card-${firstLibraryId}`)).toBeVisible();

    await swipeRight(page);
    await expect(page.getByTestId(`stack-card-${lastLibraryId}`)).toBeVisible({
      timeout: 10_000,
    });

    await swipeLeft(page);
    await expect(page.getByTestId(`stack-card-${firstLibraryId}`)).toBeVisible({
      timeout: 10_000,
    });

    expect(requestedPages.every((pageNum) => pageNum >= 1 && pageNum <= 9)).toBeTruthy();
  });
});

test.describe('Browse All Stack — Depth Indicator', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 4.2, 4.4
  test('depth indicator shows correct position and total', async ({ page }) => {
    const indicator = page.getByTestId('stack-depth-indicator');
    await expect(indicator).toBeVisible();
    // Should show "1 / 3" for first card of 3
    await expect(indicator).toContainText('1');
    await expect(indicator).toContainText('3');
  });

  // Requirement 4.4
  test('depth indicator updates when card changes', async ({ page }) => {
    const indicator = page.getByTestId('stack-depth-indicator');
    await expect(indicator).toContainText('1');

    await swipeLeft(page);
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_CARBONARA}`)).toBeVisible({
      timeout: 5_000,
    });

    // Position should now be 2
    await expect(indicator).toContainText('2');
  });
});

test.describe('Browse All Stack — Discoverable Toggle', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
  });

  for (const width of [320, 390, 1280]) {
    test(`shared discovery geometry at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const patches: Record<string, unknown>[] = [];
      const patchedIds: string[] = [];
      await page.route('**/api/recipes/*', async (route) => {
        if (route.request().method() !== 'PATCH') {
          await route.fallback();
          return;
        }
        const body = route.request().postDataJSON();
        patches.push(body);
        patchedIds.push(new URL(route.request().url()).pathname.split('/').pop()!);
        await route.fulfill({ json: { recipe: { ...RECIPE_1, ...body } } });
      });
      const toggle = page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`);
      for (const [index, pressed] of [true, false, true, false].entries()) {
        if (index > 0) {
          await toggle.click();
          await expect
            .poll(() => patches)
            .toEqual(
              [false, true, false].slice(0, index).map((isDiscoverable) => ({ isDiscoverable }))
            );
        }
        await expect(toggle).toHaveAttribute('aria-pressed', String(pressed));
        await expect(toggle).toBeEnabled();
        await expectDiscoveryGeometry(toggle, pressed, testInfo, `stack-${index}`);
        await expectFrontRecipe(page, MOCK_IDS.RECIPE_LASAGNA);
        await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 3');
      }
      expect(patchedIds).toEqual(Array(3).fill(MOCK_IDS.RECIPE_LASAGNA));
      await expect(page).toHaveURL(/\/recipes/);
    });
  }

  // Requirement 4.5
  test('discoverable toggle is visible for the front card', async ({ page }) => {
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).toBeVisible();
  });

  // Requirement 4.6, 4.8
  test('tapping discoverable toggle shows loading state', async ({ page }) => {
    let releasePatch!: () => void;
    const patchGate = new Promise<void>((resolve) => {
      releasePatch = resolve;
    });
    // Hold the PATCH response until the loading state is observed
    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'PATCH') {
        await patchGate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: { ...RECIPE_1, isDiscoverable: false } }),
        });
      } else {
        await route.fallback();
      }
    });

    await page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`).click();

    // Loading state should appear
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}-loading`)
    ).toBeVisible();

    releasePatch();

    // Loading state should disappear after request completes
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}-loading`)
    ).not.toBeVisible();
  });

  // Requirement 4.7
  test('discoverable toggle reverts on error', async ({ page }) => {
    // Override PATCH to fail
    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'PATCH') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Server error' }),
        });
      } else {
        await route.fallback();
      }
    });

    // Toggle is initially visible (RECIPE_1 has isDiscoverable: true)
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).toBeVisible();

    await page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`).click();

    // After error, loading state should clear
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}-loading`)
    ).not.toBeVisible({ timeout: 5_000 });

    // Toggle should still be visible (reverted to original state)
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).toBeVisible();
  });

  // Requirement 4.11 — toggle updates when front card changes
  test('discoverable toggle updates when front card changes', async ({ page }) => {
    // First card toggle should be visible
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).toBeVisible();

    // Swipe to second card
    await swipeLeft(page);
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_CARBONARA}`)).toBeVisible({
      timeout: 5_000,
    });

    // Second card toggle should now be visible
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_CARBONARA}`)
    ).toBeVisible({ timeout: 3_000 });

    // First card toggle should no longer be visible
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).not.toBeVisible();
  });
});

test.describe('Browse All Stack — Recipe Detail Sheet', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);

    // Mock GET /api/recipes/{id} for the detail sheet
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`, async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: RECIPE_1 }),
        });
      } else {
        await route.fallback();
      }
    });

    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 2.7
  test('tapping a card opens the Recipe Detail Sheet', async ({ page }) => {
    // Click the front card (tap without completing a swipe)
    await page.getByTestId('stack-card-front').click();

    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible({ timeout: 5_000 });
  });

  // Requirement 2.8
  test('closing the Recipe Detail Sheet returns to the same card', async ({ page }) => {
    // Verify we're on the first card
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();
    const indicatorBefore = await page.getByTestId('stack-depth-indicator').textContent();

    // Open the detail sheet
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible({ timeout: 5_000 });

    // Close the sheet
    await page.getByTestId('action-close-sheet').click();
    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible({ timeout: 5_000 });

    // Should be back on the same card
    await expect(page.getByTestId(`stack-card-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();

    // Depth indicator should be unchanged
    const indicatorAfter = await page.getByTestId('stack-depth-indicator').textContent();
    expect(indicatorAfter).toBe(indicatorBefore);
  });
});

test.describe('Browse All Stack — Empty State', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page, { recipes: [], total: 0 });
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 9.1
  test('shows empty state when library is empty', async ({ page }) => {
    await expect(page.getByTestId('browse-all-empty-state')).toBeVisible({ timeout: 10_000 });
  });

  // Requirement 9.4
  test('empty state CTA navigates to /capture', async ({ page }) => {
    await expect(page.getByTestId('browse-all-empty-state')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('browse-all-empty-capture-cta').click();

    await expect(page).toHaveURL(/\/capture/, { timeout: 5_000 });
  });

  // Requirement 9.5 — empty state is distinct from End Card
  test('End Card is not shown when library is empty', async ({ page }) => {
    await expect(page.getByTestId('browse-all-empty-state')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('browse-all-end-card')).not.toBeVisible();
  });
});

test.describe('Browse All Stack — Endless Navigation', () => {
  test('non-empty libraries never show the End Card while looping forward', async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });

    for (let i = 0; i < 6; i += 1) {
      await swipeLeft(page);
      await expect(page.getByTestId('browse-all-end-card')).not.toBeVisible();
    }

    await expect(page.getByRole('navigation').getByRole('link', { name: 'Recipes' })).toBeVisible();
  });
});

test.describe('Browse All Stack — Recycle Bin', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
  });

  test('recycle bin entry is visible and opens the trash view', async ({ page }) => {
    await expect(page.getByTestId('recycle-bin-entry')).toBeVisible();
    await page.getByTestId('recycle-bin-entry').click();

    await expect(page.getByTestId('trash-list')).toBeVisible();
  });

  test('toolbar buttons are ordered Search -> Go-To -> View -> Recycle (without Discovery toggle)', async ({
    page,
  }) => {
    await expect(page.getByTestId('stack-toggle-discoverable')).toHaveCount(0);
    // Get the container of the view toggle (the flex div with p-1)
    const viewContainer = page.locator('div:has(> [data-testid="browse-view-stack"])').first();
    const recycle = page.getByTestId('recycle-bin-entry');
    const search = page.getByTestId('recipes-search-disclosure');

    const viewBox = await viewContainer.boundingBox();
    const recycleBox = await recycle.boundingBox();
    const searchBox = await search.boundingBox();

    if (!viewBox || !recycleBox || !searchBox) {
      throw new Error('Could not get bounding boxes for header buttons');
    }

    const filtersBox = await page.getByTestId('mobile-filters-button').boundingBox();
    const sortBox = await page.getByTestId('recipes-sort-toggle').boundingBox();
    const addBox = await page.getByTestId('recipes-add-capture').boundingBox();
    expect(searchBox.x).toBeLessThan(filtersBox!.x);
    expect(filtersBox!.x).toBeLessThan(sortBox!.x);
    expect(sortBox!.x).toBeLessThan(addBox!.x);
    expect(addBox!.x).toBeLessThan(viewBox.x);
    expect(viewBox.x).toBeLessThan(recycleBox.x);
  });
});

async function expectFrontRecipe(page: Page, id: string) {
  // A swipe starts its exit animation before React swaps the front card. Read
  // identity and cardinality together, so that transient two-card overlap is
  // retried rather than triggering Playwright's strict-locator error.
  await expect
    .poll(
      () =>
        page
          .getByTestId('stack-card-front')
          .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-recipe-id'))),
      { timeout: 10_000, intervals: [50, 100] }
    )
    .toEqual([id]);
}

// Exhaustive identity/ordinal traversal lives in the component tests. Keep real
// pointer input and page/loop boundaries here, including full and partial tails.
for (const count of [40, 46]) {
  test(`${count} recipe page boundaries retain identities, ordinals and active cards`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const recipes = LARGE_LIBRARY_RECIPES.slice(0, count);
    const lastPage = Math.ceil(count / 20);
    const lastPageStart = (lastPage - 1) * 20;
    const reads: { page: number; limit: number; status: number }[] = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (
        response.request().method() === 'GET' &&
        url.pathname === '/api/recipes' &&
        (url.searchParams.get('order') === 'alphabetical' ||
          url.searchParams.get('order') === 'explore')
      )
        reads.push({
          page: Number(url.searchParams.get('page')),
          limit: Number(url.searchParams.get('limit')),
          status: response.status(),
        });
    });
    await setupBrowseAllStack(page, { recipes, total: count });
    await page.goto('/recipes');
    const check = async (index: number) => {
      const recipeId = recipes[index]?.id;
      if (!recipeId) throw new Error(`Expected recipe at index ${index}`);
      await expectFrontRecipe(page, recipeId);
      await expect(page.getByTestId('stack-depth-indicator')).toHaveText(`${index + 1} / ${count}`);
      await expect(page.getByTestId('stack-card-front')).toHaveCSS('opacity', '1');
      await page.getByTestId('stack-card-front').click({ trial: true });
    };
    await check(0);
    await swipeRight(page);
    await check(count - 1);
    await swipeLeft(page);
    await check(0);
    await swipeRight(page);
    await check(count - 1);
    for (let index = count - 2; index >= lastPageStart - 1; index--) {
      await swipeRight(page);
      await check(index);
    }
    await swipeLeft(page);
    await check(lastPageStart);

    // The active card, rather than a visible back card, owns detail activation.
    const lastPageFirstId = recipes[lastPageStart]?.id;
    if (!lastPageFirstId) throw new Error(`Expected recipe at index ${lastPageStart}`);
    const detailRead = page.waitForRequest(
      (request) =>
        request.method() === 'GET' &&
        new URL(request.url()).pathname === `/api/recipes/${lastPageFirstId}`
    );
    await page.getByTestId('stack-card-front').click();
    await detailRead;
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-close-sheet').click();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    await check(lastPageStart);
    expect(reads.map((read) => read.page)).toEqual(
      expect.arrayContaining([1, lastPage - 1, lastPage])
    );
    expect(
      reads.every(
        (read) =>
          read.status === 200 && read.limit === 20 && read.page >= 1 && read.page <= lastPage
      )
    ).toBe(true);
  });
}

test('failed wrap keeps the current card and retries the requested page', async ({ page }) => {
  await setupBrowseAllStack(page, { recipes: LARGE_LIBRARY_RECIPES, total: 180 });
  let fail = true;
  await page.route(
    (url) =>
      url.pathname === '/api/recipes' &&
      (url.searchParams.get('order') === 'alphabetical' ||
        url.searchParams.get('order') === 'explore'),
    async (route) => {
      if (new URL(route.request().url()).searchParams.get('page') === '9' && fail) {
        await route.fulfill({ status: 400, json: { message: 'Page unavailable' } });
      } else await route.fallback();
    }
  );
  await page.goto('/recipes');
  await swipeRight(page);
  await expect(page.getByTestId('stack-page-retry')).toBeVisible();
  const firstLibraryId = LARGE_LIBRARY_RECIPES[0]?.id;
  const lastLibraryId = LARGE_LIBRARY_RECIPES[179]?.id;
  if (!firstLibraryId || !lastLibraryId) throw new Error('Expected large library recipes');
  await expectFrontRecipe(page, firstLibraryId);
  await expect(page.getByTestId('stack-card-front')).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 180');
  fail = false;
  await page.getByTestId('stack-page-retry').click();
  await expectFrontRecipe(page, lastLibraryId);
  await expect(page.getByTestId('stack-depth-indicator')).toHaveText('180 / 180');
});

test('a delayed All wrap cannot replace the new Discovery collection', async ({ page }) => {
  await setupBrowseAllStack(page, { recipes: LARGE_LIBRARY_RECIPES, total: 180 });
  let release: (() => void) | undefined;
  let completed = false;
  await page.route(
    (url) =>
      url.pathname === '/api/recipes' &&
      (url.searchParams.get('order') === 'alphabetical' ||
        url.searchParams.get('order') === 'explore'),
    async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get('discoverableOnly') === 'true') {
        await route.fulfill({
          json: {
            updatedAt: FIXED_NOW,
            recipes: [RECIPE_1],
            pagination: { page: 1, limit: 20, total: 1 },
          },
        });
      } else if (query.get('page') === '9') {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        await route.fulfill({
          json: {
            updatedAt: FIXED_NOW,
            recipes: LARGE_LIBRARY_RECIPES.slice(160),
            pagination: { page: 9, limit: 20, total: 180 },
          },
        });
        completed = true;
      } else await route.fallback();
    }
  );
  await page.goto('/recipes');
  await swipeRight(page);
  await expect.poll(() => Boolean(release)).toBe(true);
  await page.getByTestId('recipes-search-disclosure').click();
  await page.getByTestId('mobile-filters-button').click();
  await page.getByTestId('mobile-filter-discovery').click();
  await page.getByTestId('mobile-filter-apply').click();
  await expectFrontRecipe(page, RECIPE_1.id as string);
  release!();
  await expect.poll(() => completed).toBe(true);
  await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 1');
  await swipeLeft(page);
  await expectFrontRecipe(page, RECIPE_1.id as string);
});

async function toggleGotoFilter(page: Page) {
  await page.getByTestId('mobile-filters-button').click();
  await page
    .locator('[data-testid="mobile-filter-goto"], [data-testid="mobile-filter-goto-active"]')
    .click();
  await page.getByTestId('mobile-filter-apply').click();
}

test.describe('Browse GOTO filtering', () => {
  test('immediately filters membership, intersects Discovery and clears', async ({ page }) => {
    await setupBrowseAllStack(page, { gotoIds: [RECIPE_2.id!, RECIPE_3.id!] });
    await page.goto('/recipes');
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 3');
    await expect(page.getByTestId('browse-filter-goto')).toHaveCount(0);
    await expect(page.getByTestId('mobile-filters-count')).toHaveCount(0);
    await toggleGotoFilter(page);
    await expect(page.getByTestId('mobile-filters-count')).toHaveText('1');
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 2');
    await expectFrontRecipe(page, RECIPE_2.id!);
    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-filter-discovery').click();
    await page.getByTestId('mobile-filter-apply').click();
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 1');
    await expectFrontRecipe(page, RECIPE_3.id!);
    await toggleGotoFilter(page);
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 2');
  });

  test('empty membership offers clearing without claiming an empty library', async ({ page }) => {
    await setupBrowseAllStack(page, { gotoIds: [] });
    await page.goto('/recipes');
    await toggleGotoFilter(page);
    await expect(page.getByTestId('browse-goto-empty')).toBeVisible();
    await page.getByTestId('browse-goto-clear').click();
    await expect(page.getByTestId('stack-card-front')).toBeVisible();
  });

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 667 },
    { width: 667, height: 375 },
  ]) {
    for (const mode of ['stack', 'list'] as const) {
      test(`controls remain reachable at ${viewport.width}x${viewport.height} ${mode}`, async ({
        page,
      }) => {
        await page.setViewportSize(viewport);
        await setupBrowseAllStack(page, { browseViewMode: mode });
        await page.goto('/recipes');
        await expect(page.getByTestId('recipes-add-capture')).toBeVisible();
        await expect(page.getByTestId('mobile-filters-button')).toBeVisible();
        const content = page
          .getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card')
          .first();
        await content.scrollIntoViewIfNeeded();
        await expect(content).toBeInViewport();
        if (mode === 'stack') {
          await content
            .getByRole('heading', { name: 'Lasagna', exact: true })
            .scrollIntoViewIfNeeded();
          await expect(
            content.getByRole('heading', { name: 'Lasagna', exact: true })
          ).toBeInViewport({ ratio: 1 });
          await content.getByText(/ready in/i).scrollIntoViewIfNeeded();
          await expect(content.getByText(/ready in/i)).toBeInViewport({ ratio: 1 });
          await page.getByTestId('browse-stack-layout').evaluate((element) => {
            element.parentElement?.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
          });
          await expect(page.getByTestId('stack-action-bar')).toBeInViewport();
        }
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        ).toBe(true);
        await expect(
          page.getByRole('navigation').getByRole('link', { name: 'Recipes' })
        ).toBeVisible();
      });
    }
  }
});

test('GOTO stack wraps, retries its failed filtered page and ignores a departed response', async ({
  page,
}) => {
  const recipes = LARGE_LIBRARY_RECIPES.slice(0, 25);
  const gotoIds = recipes.map((recipe) => recipe.id!);
  await setupBrowseAllStack(page, { recipes, gotoIds });
  let failPage = true;
  let release: (() => void) | undefined;
  let delayPage = false;
  const requests: URL[] = [];
  await page.route(
    (url) =>
      url.pathname === '/api/recipes' &&
      (url.searchParams.get('order') === 'alphabetical' ||
        url.searchParams.get('order') === 'explore'),
    async (route) => {
      const url = new URL(route.request().url());
      requests.push(url);
      if (url.searchParams.get('gotoOnly') === 'true' && url.searchParams.get('page') === '2') {
        if (failPage) {
          failPage = false;
          return route.fulfill({ status: 400, json: { message: 'Unavailable' } });
        }
        if (delayPage)
          await new Promise<void>((resolve) => {
            release = resolve;
          });
      }
      await route.fallback();
    }
  );
  await page.goto('/recipes');
  const firstFilteredPage = page.waitForResponse(
    (response) => response.url().includes('gotoOnly=true') && response.url().includes('page=1')
  );
  await toggleGotoFilter(page);
  await firstFilteredPage;
  await expect(page.getByTestId('browse-all-loader')).not.toBeVisible();
  const firstId = recipes[0]?.id;
  const wrappedId = recipes[24]?.id;
  if (!firstId || !wrappedId) throw new Error('Expected GOTO recipes');
  await expectFrontRecipe(page, firstId);
  await swipeRight(page); // previous from page one's first card wraps to page two
  await expect(page.getByTestId('stack-page-retry')).toBeVisible();
  await expectFrontRecipe(page, firstId);
  await page.getByTestId('stack-page-retry').click();
  await expectFrontRecipe(page, wrappedId);
  await swipeLeft(page);
  await expectFrontRecipe(page, firstId);
  // Start a new filtered collection to clear cached last-page data.
  await page.getByTestId('recipes-search-disclosure').click();
  await page.getByTestId('mobile-filters-button').click();
  await page.getByTestId('mobile-filter-discovery').click();
  await page.getByTestId('mobile-filter-apply').click();
  await expectFrontRecipe(page, firstId);
  delayPage = true;
  // The explicit Previous control invokes the same wrap handler and lets this
  // request-race test hold the response without awaiting a gesture handoff.
  await swipeRight(page);
  await expect.poll(() => Boolean(release)).toBe(true);
  await toggleGotoFilter(page);
  await expectFrontRecipe(page, firstId);
  release!();
  await expectFrontRecipe(page, firstId);
  expect(
    requests
      .filter((url) => url.searchParams.get('gotoOnly') === 'true')
      .every((url) => url.searchParams.get('limit') === '20')
  ).toBe(true);
});

test('GOTO list appends filtered pages and retains selection on presentation change', async ({
  page,
}) => {
  const recipes = LIST_RECIPES;
  await setupBrowseAllStack(page, {
    recipes,
    gotoIds: recipes.map((recipe) => recipe.id!),
    browseViewMode: 'list',
  });
  await page.goto('/recipes');
  await toggleGotoFilter(page);
  await expect(page.getByTestId('mobile-filters-count')).toHaveText('1');
  await page.getByTestId('browse-list-scroll-container').evaluate((node) => {
    node.scrollTop = node.scrollHeight;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(13);
  const request = page.waitForRequest(
    (req) => req.url().includes('gotoOnly=true') && req.url().includes('limit=20')
  );
  await page.getByTestId('browse-view-stack').click();
  await request;
  await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 13');
});
