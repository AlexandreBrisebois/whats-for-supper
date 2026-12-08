import { test, expect } from './fixtures';
import { MOCK_IDS } from './mock-api';
import { prepareNavigationMember } from './helpers/unified-recipes-helpers';

test('legacy Browse URL redirects with supported context and retires management intent', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  const context = new URLSearchParams({
    gotoOnly: 'true',
    discoverableOnly: 'true',
    focus: 'search',
    similarTo: MOCK_IDS.RECIPE_LASAGNA,
    open: MOCK_IDS.RECIPE_CHICKEN,
    addToDay: '2',
    weekOffset: '1',
    referenceWeekStartDate: '2026-05-04',
    manageGoto: 'true',
    arbitrary: 'discard',
  });
  await page.goto(`/browse-all-stack?${context}`);
  await expect(page).toHaveURL(/\/recipes\?/);
  const redirected = new URL(page.url());
  for (const [key, value] of context) {
    expect(redirected.searchParams.get(key)).toBe(
      ['manageGoto', 'arbitrary', 'similarTo'].includes(key) ? null : value
    );
  }
  await expect(page.getByTestId('browse-all-exit')).toHaveCount(0);
});

test('installed Search shortcut opens expanded Recipes through the existing member gate', async ({
  page,
}) => {
  const response = await page.request.get('/manifest.json');
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  const searchShortcut = manifest.shortcuts.find(
    (shortcut: { name: string }) => shortcut.name === 'Search'
  );
  expect(searchShortcut?.url).toBe('/recipes?focus=search');
  expect(
    manifest.shortcuts.find((shortcut: { name: string }) => shortcut.name === 'Capture Meal')?.url
  ).toBe('/capture');
  await page.goto(searchShortcut.url);
  await expect(page).toHaveURL(/\/onboarding/);
  await prepareNavigationMember(page);
  let searchCalls = 0;
  await page.route('**/api/recipes/search', (route) => {
    searchCalls++;
    return route.fallback();
  });
  await page.goto(searchShortcut.url);
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  expect(searchCalls).toBe(0);
});

test('keyboard disclosure and sheets return focus to their connected Recipes triggers', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  const search = page.getByTestId('recipes-search-disclosure');
  await search.focus();
  await search.press('Tab');
  await expect(page.getByTestId('mobile-filters-button')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('recipes-sort-toggle')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(search).toBeFocused();
  await search.press('Space');
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(search).toBeFocused();
  await search.press('Space');
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  const filters = page.getByTestId('mobile-filters-button');
  await filters.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(filters).toBeFocused();
  const bin = page.getByTestId('recycle-bin-entry');
  await bin.click();
  await expect(page.getByRole('dialog', { name: 'Recycle Bin' })).toBeVisible();
  await expect(
    page.getByRole('dialog', { name: 'Recycle Bin' }).getByRole('button', { name: 'Close' })
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Recycle Bin' })).toHaveCount(0);
  await expect(bin).toBeFocused();
  const card = page.getByTestId('stack-card-front');
  await card.focus();
  await card.press('Enter');
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByTestId('recipe-detail-sheet')
        .evaluate((node) => node.contains(document.activeElement))
    )
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await expect(card).toBeFocused();
});
