import { swipeCurrentStackCard } from './helpers/stack-swipe';
import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import { prepareNavigationMember } from './helpers/unified-recipes-helpers';

test('direct detail context takes focus before expanded Search input', async ({ page }) => {
  await prepareNavigationMember(page);
  await page.goto(`/recipes?focus=search&open=${MOCK_IDS.RECIPE_LASAGNA}`);
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByTestId('recipe-detail-sheet')
        .evaluate((node) => node.contains(document.activeElement))
    )
    .toBe(true);
  await expect(page.getByTestId('recipe-search-input')).not.toBeFocused();
});

test('visible result viewport keeps a pending Search through hide and resize', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  await page.getByTestId('browse-view-list').click();
  let startRequest!: () => void;
  let finishRequest!: () => void;
  const started = new Promise<void>((resolve) => {
    startRequest = resolve;
  });
  const held = new Promise<void>((resolve) => {
    finishRequest = resolve;
  });
  let posts = 0;
  await page.route('**/api/recipes/search', async (route) => {
    posts++;
    startRequest();
    await held;
    await route.fulfill({
      json: {
        data: {
          results: [
            {
              id: MOCK_IDS.RECIPE_CHICKEN,
              name: 'Chicken Soup',
              imageUrl: '/test-card.svg',
              totalTime: 'PT20M',
            },
          ],
          nextCursor: null,
          appliedFilters: {},
          searchMode: 'explicit',
          resultPath: 'lexical-only',
        },
      },
    });
  });
  await page.getByTestId('recipes-search-disclosure').click();
  await page.getByTestId('recipe-search-input').fill('chicken');
  await page.getByTestId('recipe-search-input').press('Enter');
  await started;
  await page.getByTestId('recipes-search-disclosure').click();
  await page.setViewportSize({ width: 393, height: 640 });
  finishRequest();
  await expect(page.getByTestId('browse-list-recipe-card').first()).toContainText('Chicken Soup');
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(page.getByTestId('recipe-search-input')).toHaveValue('chicken');
  expect(posts).toBe(1);
});

for (const mode of ['stack', 'list'] as const) {
  test(`Search disclosure and departure lifecycle in ${mode} view`, async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);
    await setupCommonRoutes(page);
    await page.route('**/api/family', (route) =>
      route.fulfill({
        json: {
          data: [
            builders.familyMember({
              id: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              browseViewMode: mode,
            }),
          ],
        },
      })
    );
    let searchCalls = 0;
    await page.route('**/api/recipes/search', (route) => {
      const body = route.request().postDataJSON() as {
        filters?: { readyToReviewOnly?: boolean };
      } | null;
      if (body?.filters?.readyToReviewOnly) {
        return route.fulfill({
          json: {
            data: {
              results: [],
              nextCursor: null,
              appliedFilters: { readyToReviewOnly: true },
              searchMode: 'explicit',
              resultPath: 'lexical-only',
            },
          },
        });
      }
      searchCalls++;
      return route.fulfill({
        json: {
          data: {
            results: [
              {
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Lasagna',
                imageUrl: '/lasagna.jpg',
                totalTime: 'PT45M',
              },
              {
                id: MOCK_IDS.RECIPE_STIR_FRY,
                name: 'Stir Fry',
                imageUrl: '/stir-fry.jpg',
                totalTime: 'PT20M',
              },
            ],
            nextCursor: null,
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        },
      });
    });
    await page.goto('/recipes');
    await expect(
      page.getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card').first()
    ).toBeVisible();
    await page.getByTestId('recipes-search-disclosure').click();
    const input = page.getByTestId('recipe-search-input');
    await input.fill('lasagna');
    await input.press('Enter');
    const expectStirFryFront = async () => {
      await expect
        .poll(() =>
          page
            .getByTestId('stack-card-front')
            .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-recipe-id')))
        )
        .toEqual([MOCK_IDS.RECIPE_STIR_FRY]);
      await expect(page.getByTestId('stack-card-front')).toContainText('Stir Fry');
    };
    await expect(
      page.getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card').first()
    ).toContainText('Lasagna');
    if (mode === 'stack') {
      await swipeCurrentStackCard(page, 'left');
      await expectStirFryFront();
    }
    await page
      .getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card')
      .first()
      .click();
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-close-sheet').click();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    if (mode === 'stack') await expectStirFryFront();
    expect(searchCalls).toBe(1);
    await page.getByTestId('nav-item-recipes').click();
    await expect(page.getByTestId('recipe-search-input')).toHaveValue('lasagna');
    if (mode === 'stack') await expectStirFryFront();
    expect(searchCalls).toBe(1);
    await page.getByTestId('recipes-search-disclosure').click();
    await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
    await expect(page.getByTestId('recipes-search-active-marker')).toBeVisible();
    await expect(page.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    await page.getByTestId('recipes-search-disclosure').click();
    await expect(input).toHaveValue('lasagna');
    await expect(input).toBeFocused();
    if (mode === 'stack') await expectStirFryFront();
    expect(searchCalls).toBe(1);
    await input.press('Escape');
    await expect(page.getByTestId('recipes-search-disclosure')).toBeFocused();
    await page.getByTestId('nav-item-home').click();
    await expect(page).toHaveURL(/\/home$/);
    await page.getByTestId('nav-item-recipes').click();
    await expect(page.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    await expect(page.getByTestId('recipes-search-active-marker')).toHaveCount(0);
    await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
    await expect(
      page.getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card').first()
    ).toBeVisible();
    expect(searchCalls).toBe(1);
    await page.getByTestId('recipes-search-disclosure').click();
    await page.getByTestId('recipe-search-input').fill('lasagna');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(page.getByTestId('recipes-search-active-marker')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    await expect(page.getByTestId('recipes-search-active-marker')).toHaveCount(0);
    await page.getByTestId('recipes-search-disclosure').click();
    await page.getByTestId('recipe-search-input').fill('lasagna');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(
      page.getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card').first()
    ).toContainText('Lasagna');
    await page.getByTestId('nav-item-home').click();
    await expect(page).toHaveURL(/\/home$/);
    await page.goBack();
    await expect(page.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
    await expect(page.getByTestId('recipes-search-active-marker')).toHaveCount(0);
  });
}
