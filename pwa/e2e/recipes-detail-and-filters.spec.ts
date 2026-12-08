import { test, expect } from './fixtures';
import type { Locator } from '@playwright/test';
import { expectDiscoveryGeometry } from './helpers/discovery-geometry';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import {
  MOCK_IDS,
  builders,
  mockNonCookingSchedule,
  mockSupperServings,
  type setupCommonRoutes,
} from './mock-api';
import {
  MOCK_SEARCH_RESULTS,
  MOCK_DETAIL_RECIPE,
  setupRecipesSearchBeforeEach,
} from './helpers/recipes-spec-helpers';

test.describe('Recipes Search Page — Detail & Filters', () => {
  let commonRoutes: Awaited<ReturnType<typeof setupCommonRoutes>>;
  test.beforeEach(async ({ page }) => {
    commonRoutes = await setupRecipesSearchBeforeEach(page);
  });
  test('opens and closes the recipe detail sheet without losing the search results', async ({
    page,
  }) => {
    await page.goto('/recipes?focus=search');

    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');

    await page.getByTestId('stack-card-front').click();

    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await expect(page.getByTestId('recipe-detail-name')).toContainText(/Homemade Lasagna/i);
    await expect(page.getByTestId('recipe-detail-sheet')).toContainText(/READY IN 45 MINS/i);

    // Verify the new COOK entry point is visible
    await expect(page.getByTestId('action-cooks-mode')).toBeVisible();
    await expect(page.getByTestId('action-cooks-mode')).toContainText(/Cook/i);

    await page.getByTestId('action-close-sheet').click();

    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
    await expect(page.getByTestId('stack-card-front')).toBeVisible();
  });

  test('edits notes from the detail sheet and keeps the sheet open', async ({ page }) => {
    let lastPatchBody: Record<string, unknown> | null = null;

    await page.unroute('**/api/recipes/*');
    await page.route('**/api/recipes/*', async (route) => {
      const method = route.request().method();

      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: MOCK_DETAIL_RECIPE }),
        });
        return;
      }

      if (method === 'PATCH') {
        lastPatchBody = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: { ...MOCK_DETAIL_RECIPE, ...lastPatchBody } }),
        });
        return;
      }

      await route.fallback();
    });

    await page.goto('/recipes?focus=search');

    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');
    await page.getByTestId('stack-card-front').click();

    await expect(page.getByTestId('recipe-notes-input')).toBeVisible();
    await page.getByTestId('recipe-notes-input').fill('kids loved it');

    await expect.poll(() => lastPatchBody).toMatchObject({ notes: 'kids loved it' });
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  });

  test('edits recipe card fields from a single edit mode', async ({ page }) => {
    let lastPatchBody: Record<string, unknown> | null = null;
    const recipe = structuredClone(MOCK_DETAIL_RECIPE);

    await page.unroute('**/api/recipes/*');
    // Detail GET/PATCH and proposed projection must read the same recipe.
    // Keep the real normal-target/dated-edit path after Search -> card activation.
    // Route fixtures keep ISO wire dates; this helper is typed with parsed SDK dates.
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
        Object.assign(recipe, lastPatchBody);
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
        ingredients: ['Pasta', 'San Marzano tomato', 'Cheese'],
      });
    await expect(page.getByTestId('recipe-detail-name')).toContainText('Rainy Night Lasagna');
    await expect(page.getByText('San Marzano tomato')).toBeVisible();
    await expect(page.getByTestId('recipe-ingredient-projection').getByRole('listitem')).toHaveText(
      ['Pasta', 'San Marzano tomato', 'Cheese']
    );
    const reread = await page.evaluate(
      async (id) => (await (await fetch(`/api/recipes/${id}`)).json()).recipe,
      recipe.id
    );
    expect(reread).toMatchObject({
      name: 'Rainy Night Lasagna',
      description: 'Layered comfort food with extra sauce.',
      ingredients: ['Pasta', 'San Marzano tomato', 'Cheese'],
    });
  });

  test('uses planner mode CTA from the detail sheet and returns to the planner success state', async ({
    page,
  }) => {
    let assignRequestBody: Record<string, unknown> | null = null;

    await page.route(
      (url) => url.pathname === '/api/schedule/assign',
      async (route) => {
        assignRequestBody = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/recipes?addToDay=2&weekOffset=0');

    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');
    await page.getByTestId('stack-card-front').click();

    await expect(page.getByTestId('action-add-to-day')).toBeVisible();
    await page.getByTestId('action-add-to-day').click();

    await expect
      .poll(() => assignRequestBody)
      .toMatchObject({
        weekOffset: 0,
        dayIndex: 2,
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
      });
    await expect(page).toHaveURL(/\/planner\?(?:success=1&)?dayIndex=2/);
  });

  test('applying a filter from the chooser includes it in the next search request', async ({
    page,
  }) => {
    let lastSearchBody: Record<string, unknown> | null = null;

    await page.unroute('**/api/recipes/search');
    await page.route('**/api/recipes/search', async (route) => {
      lastSearchBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [],
            appliedFilters: { neverCooked: true },
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.goto('/recipes?focus=search');
    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('mobile-filters-button')).toBeVisible();
    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-filter-never-tried').click();
    await page.getByTestId('mobile-filter-apply').click();
    await expect.poll(() => (lastSearchBody as any)?.filters).toMatchObject({ neverCooked: true });

    await expect(page.getByTestId('search-empty-state')).toBeVisible();
  });

  test('combining two chooser filters sends both filters in the request', async ({ page }) => {
    let lastSearchBody: Record<string, unknown> | null = null;

    await page.unroute('**/api/recipes/search');
    await page.route('**/api/recipes/search', async (route) => {
      lastSearchBody = route.request().postDataJSON() as Record<string, unknown>;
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
    await expect(page.getByRole('main').getByTestId('browse-all-loader')).not.toBeVisible();

    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-filter-never-tried').click();
    await page.getByTestId('mobile-filter-quick').click();
    await page.getByTestId('mobile-filter-apply').click();

    await expect
      .poll(() => (lastSearchBody as any)?.filters)
      .toMatchObject({ neverCooked: true, quickOnly: true });
  });

  test('RecipeDetailSheet omits Find Similar from reading body and gear menu', async ({ page }) => {
    await page.goto('/recipes?focus=search');
    await expect(page.getByRole('main').getByTestId('browse-all-loader')).not.toBeVisible();
    await page.getByRole('main').getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');

    await expect(page.getByTestId('stack-card-front')).toBeVisible();
    await page.getByTestId('stack-card-front').click();

    await expect(page.getByTestId('action-find-similar')).toHaveCount(0);
    await page.getByTestId('action-gear-menu').click();
    await expect(page.getByTestId('action-find-similar')).toHaveCount(0);
  });

  // ── Discovery toggle ───────────────────────────────────────────────────────

  for (const width of [360, 390, 430]) {
    test(`compact ordinary search cards at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      const names = [
        'Roasted vegetables with lemon and herb couscous for the whole family',
        'Slow cooked tomato and white bean supper with fresh garden herbs',
      ];
      const results = MOCK_SEARCH_RESULTS.secondary.map((recipe, index) => ({
        ...recipe,
        name: names[index],
        imageUrl: '/test-card.svg',
        importIssueStatus: index === 0 ? 'reported' : 'readyToReview',
        isPromotionEligible: false,
      }));
      const firstResult = { ...MOCK_SEARCH_RESULTS.first, imageUrl: '/test-card.svg' };
      let searchCount = 0;
      await page.route('**/test-card.svg', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#bcc9a8"/><circle cx="200" cy="150" r="100" fill="#f4e5c5"/><circle cx="200" cy="150" r="70" fill="#c07b46"/></svg>',
        })
      );
      await page.route('**/api/recipes/search', (route) => {
        searchCount++;
        return route.fulfill({
          json: {
            data: {
              results: [firstResult, ...results],
              appliedFilters: {},
              searchMode: 'explicit',
              resultPath: 'lexical-only',
            },
          },
        });
      });
      await page.route('**/api/family', (route) =>
        route.fulfill({
          json: {
            data: [
              builders.familyMember({
                id: MOCK_IDS.MEMBER_ALEX,
                name: 'Alex',
                browseViewMode: 'list',
              }),
            ],
          },
        })
      );
      await page.goto('/recipes?focus=search');
      await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
      await page.getByTestId('recipe-search-input').fill('chicken');
      await page.getByTestId('recipe-search-input').press('Enter');
      const cards = results.map((recipe) =>
        page.getByTestId('browse-list-recipe-card').filter({ hasText: recipe.name })
      );
      const [firstCard, secondCard] = cards;
      const [firstName, secondName] = names;
      if (!firstCard || !secondCard || !firstName || !secondName) {
        throw new Error('Expected two recipe cards and names');
      }
      await expect(firstCard).toBeVisible();
      await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(3);
      await expect(page.getByTestId('browse-list-recipe-card').first()).toContainText(
        'Homemade Lasagna'
      );
      await expect(page.getByText('Name matches your search')).toHaveCount(0);
      await expect(page.getByTestId('top-pick-feeling-lucky')).toHaveCount(0);
      await expect(firstCard.getByTestId('recipe-import-issue-status-reported')).toBeVisible();
      await expect(
        secondCard.getByTestId('recipe-import-issue-status-readyToReview')
      ).toBeVisible();
      const measure = (card: Locator) =>
        card.evaluate((element) => {
          const image = element.querySelector('img')!.parentElement!;
          const content = image.nextElementSibling!;
          const title = content.querySelector('h4, p')!;
          const time = Array.from(content.children).find((child) =>
            child.textContent?.includes('READY IN')
          )!;
          const badge = image.querySelector('[data-testid^="recipe-import-issue-status"]')!;
          const c = element.getBoundingClientRect(),
            i = image.getBoundingClientRect();
          const n = title.getBoundingClientRect(),
            b = badge.getBoundingClientRect();
          const round = (v: number) => Math.round(v * 100) / 100;
          return {
            imageRatio: round(i.width / i.height),
            imageInset: round(i.left - c.left),
            imageToTitle: round(n.top - i.bottom),
            textInset: round(n.left - i.left),
            radius: parseFloat(getComputedStyle(element).borderTopLeftRadius),
            titleLines: round(n.height / parseFloat(getComputedStyle(title).lineHeight)),
            timeSize: parseFloat(getComputedStyle(time).fontSize),
            gridGap: parseFloat(getComputedStyle(element.parentElement!).columnGap),
            badgeContained:
              b.left >= i.left && b.right <= i.right && b.top >= i.top && b.bottom <= i.bottom,
            noOverflow: element.scrollWidth <= element.clientWidth,
          };
        });
      // Geometry can be correct while entrance animations are still transparent.
      // Wait for the actual cards and their ancestors before capturing review proof.
      for (const card of cards) {
        await expect
          .poll(() =>
            card.evaluate((element) => {
              let current: Element | null = element;
              while (current) {
                if (getComputedStyle(current).opacity !== '1') return false;
                current = current.parentElement;
              }
              return true;
            })
          )
          .toBe(true);
      }
      const expected = {
        imageRatio: 1.33,
        imageInset: 1,
        imageToTitle: 12,
        textInset: 12,
        radius: 8,
        titleLines: 2,
        timeSize: 12,
        gridGap: 12,
        badgeContained: true,
        noOverflow: true,
      };
      try {
        for (const card of cards) await expect.poll(() => measure(card)).toEqual(expected);
      } finally {
        await testInfo.attach('search-card-geometry', {
          body: JSON.stringify(await measure(firstCard)),
          contentType: 'application/json',
        });
        await testInfo.attach('search-synthetic', {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
      }
      const before = searchCount;
      const url = page.url();
      await firstCard.click();
      await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
      await page.getByTestId('action-close-sheet').click();
      await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
      await expect(page).toHaveURL(url);
      await expect.poll(() => measure(firstCard)).toEqual(expected);
      expect(searchCount).toBe(before);
      await expect(firstCard).toContainText(firstName);
      await expect(secondCard).toContainText(secondName);

      // Compare the unchanged Browse list's actual geometry with the same long-name fixtures.
      const recipes = results.map((recipe) =>
        builders.recipe({
          ...recipe,
          importIssue: {
            status: recipe.importIssueStatus as 'reported' | 'readyToReview',
            reasons: [],
            note: null,
          },
        })
      );
      await page.route(
        (url) =>
          url.pathname === '/api/recipes' &&
          (url.searchParams.get('order') === 'alphabetical' ||
            url.searchParams.get('order') === 'explore'),
        (route) =>
          route.fulfill({
            json: {
              updatedAt: '2026-05-04T12:00:00Z',
              recipes,
              pagination: { page: 1, limit: 20, total: 2 },
            },
          })
      );
      await page.route('**/api/family', (route) =>
        route.fulfill({
          json: {
            data: [
              builders.familyMember({
                id: MOCK_IDS.MEMBER_ALEX,
                name: 'Alex',
                browseViewMode: 'list',
              }),
            ],
          },
        })
      );
      await page.goto('/browse-all-stack');
      await expect(page.getByTestId('browse-list-grid')).toBeVisible();
      const browseCard = page.getByTestId('browse-list-recipe-card').first();
      await expect.poll(() => measure(browseCard)).toEqual(expected);
      await testInfo.attach('browse-card-geometry', {
        body: JSON.stringify(await measure(browseCard)),
        contentType: 'application/json',
      });
    });
  }

  for (const width of [320, 390, 1280]) {
    test(`discovery geometry and exact PATCH states at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      let recipe = { ...MOCK_DETAIL_RECIPE, isDiscoverable: true };
      const patches: Record<string, unknown>[] = [];
      await page.unroute('**/api/recipes/*');
      await page.route('**/api/recipes/*', async (route) => {
        const method = route.request().method();
        if (method === 'PATCH') {
          const body = route.request().postDataJSON() as { isDiscoverable: boolean };
          patches.push(body);
          recipe = { ...recipe, ...body };
        } else if (method !== 'GET') {
          await route.fallback();
          return;
        }
        await route.fulfill({ json: { recipe } });
      });
      await page.goto('/recipes?focus=search');
      await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
      await page.getByTestId('recipe-search-input').fill('chicken');
      await page.getByTestId('recipe-search-input').press('Enter');
      await page.getByTestId('stack-card-front').click();
      const toggle = page.getByTestId('action-toggle-discovery');
      const url = page.url();
      for (const [index, pressed] of [true, false, true, false].entries()) {
        if (index > 0) {
          await toggle.click();
          await expect
            .poll(() => patches)
            .toEqual(
              [false, true, false].slice(0, index).map((isDiscoverable) => ({ isDiscoverable }))
            );
        }
        await expect(toggle).toBeEnabled();
        await expect(toggle).toHaveAttribute('aria-pressed', String(pressed));
        await expectDiscoveryGeometry(toggle, pressed, testInfo, `detail-${index}`);
        await expect(toggle).toContainText('Shows in Discovery voting');
        // Stress a longer translation in the real layout without changing application logic.
        const subtitle = toggle.locator('span').nth(2);
        const original = await subtitle.textContent();
        await subtitle.evaluate((element) => {
          element.textContent =
            'Apparaît dans les votes de découverte pour toute la famille et les prochaines semaines';
        });
        await expectDiscoveryGeometry(toggle, pressed, testInfo, `detail-long-${index}`);
        await subtitle.evaluate((element, text) => {
          element.textContent = text;
        }, original);
        await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
        await expect(page).toHaveURL(url);
      }
      // The route's state is used by subsequent GETs, not just the PATCH response.
      await page.reload();
      await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
      await page.getByTestId('recipe-search-input').fill('chicken');
      await page.getByTestId('recipe-search-input').press('Enter');
      await page.getByTestId('stack-card-front').click();
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    });
  }

  test('seamlessly auto-restarts expired 409 search continuation once and styles fallback retry and planning banner with Era 3', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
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
    const planningBanner = page.getByTestId('planning-mode-banner');
    await expect(planningBanner).toBeVisible();
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="planning-mode-banner"]',
      contrastLevel: 'aa',
    });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="planning-mode-banner"]',
      contrastLevel: 'aaa',
    });
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
      document.documentElement.style.fontSize = '32px';
    });
    expect(await planningBanner.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '16px';
    });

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

    await loadMoreError.scrollIntoViewIfNeeded();
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="search-load-more-error"]',
      contrastLevel: 'aa',
    });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="search-load-more-error"]',
      contrastLevel: 'aaa',
    });
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
      document.documentElement.style.fontSize = '32px';
    });
    expect(await loadMoreError.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '16px';
    });

    await retryBtn.click();
    await expect.poll(() => searchCalls.length).toBe(5);
    expect(searchCalls[4]).toBeUndefined();
    await expect(page.getByTestId('search-load-more-error')).toHaveCount(0);
  });
});
