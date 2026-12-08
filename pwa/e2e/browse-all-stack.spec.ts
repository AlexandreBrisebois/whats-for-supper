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

  // Wait for transition to settle: exactly one front card visible
  await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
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

test.describe('Browse All Stack — View Modes', () => {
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
test.describe('Browse All Stack — Card Navigation', () => {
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

test.describe('Browse All Stack — Discoverable Toggle', () => {
  test.beforeEach(async ({ page }) => {
    await setupBrowseAllStack(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('stack-card-front')).toBeVisible({ timeout: 10_000 });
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

    // Toggle is initially visible and pressed (RECIPE_1 has isDiscoverable: true)
    const toggle = page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}`);
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await toggle.click();

    // After error, loading state should clear
    await expect(
      page.getByTestId(`card-toggle-discovery-${MOCK_IDS.RECIPE_LASAGNA}-loading`)
    ).not.toBeVisible({ timeout: 5_000 });

    // Toggle should still be visible and reverted to original pressed state
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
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
