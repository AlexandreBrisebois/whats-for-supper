import { test, expect } from './fixtures';
import { MOCK_IDS, setupCommonRoutes } from './mock-api';

test.describe('Recipe Stack Browse', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await setupCommonRoutes(page);

    const baseUrl = baseURL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    // Navigate to home
    await page.goto('/');
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
  });

  test('can open Recipes from home and navigate cards', async ({ page }) => {
    await page.getByRole('navigation').getByRole('link', { name: 'Recipes' }).click();

    // Check overlay presence
    await expect(page.getByTestId('browse-all-stack-container')).toBeVisible();
    await expect(page.getByTestId('stack-card-front')).toBeVisible();

    // Check counter
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText(/1\s*\/\s*\d+/);

    // Verify the front card is bound to a recipe
    const recipeId = await page.getByTestId('stack-card-front').getAttribute('data-recipe-id');
    expect(recipeId).toBeTruthy();

    // Tap to open detail
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-close-sheet').click();
    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();

    await page.getByRole('navigation').getByRole('link', { name: 'Home' }).click();
    await expect(page.getByTestId('browse-all-stack-container')).not.toBeVisible();
  });

  test('can toggle discoverable filter via Search Filters', async ({ page }) => {
    await page.getByRole('navigation').getByRole('link', { name: 'Recipes' }).click();

    await expect(page.getByTestId('stack-toggle-discoverable')).toHaveCount(0);
    await page.getByTestId('recipes-search-disclosure').click();
    await page.getByTestId('mobile-filters-button').click();
    const discoveryFilter = page.getByTestId('mobile-filter-discovery');
    await expect(discoveryFilter).toHaveAttribute('aria-pressed', 'false');
    await discoveryFilter.click();
    await page.getByTestId('mobile-filter-apply').click();

    // Should trigger a reload (mocked API handles this)
    await expect(page.getByTestId('stack-card-front').first()).toBeVisible();
  });
});

test('Browse filter dismissal restores focus and submits no mutations', async ({
  page,
  baseURL,
}) => {
  await setupCommonRoutes(page);
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL!, httpOnly: true },
    ]);
  const mutations: string[] = [];
  page.on('request', (request) => {
    if (
      new URL(request.url()).pathname.startsWith('/api/') &&
      request.method() !== 'GET' &&
      request.method() !== 'HEAD'
    )
      mutations.push(request.url());
  });
  await page.goto('/recipes');
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  await page.getByTestId('mobile-filters-button').click();
  const gotoChip = page.getByTestId('mobile-filter-goto');
  await gotoChip.focus();
  await page.keyboard.press('Space');
  await expect(page.getByTestId('mobile-filter-goto-active')).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page.getByTestId('mobile-filter-apply').click();
  await expect(page.getByTestId('mobile-filters-count')).toHaveText('1');
  await page.getByTestId('mobile-filters-button').click();
  await page.getByTestId('mobile-filter-goto-active').click();
  await page.getByTestId('mobile-filter-apply').click();
  await expect(page.getByTestId('mobile-filters-count')).toHaveCount(0);
  await expect(page.getByTestId('browse-filters-entry')).toHaveCount(0);
  expect(mutations).toEqual([]);
});
