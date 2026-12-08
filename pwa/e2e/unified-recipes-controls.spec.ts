import { test, expect } from './fixtures';
import { MOCK_IDS } from './mock-api';
import { prepareNavigationMember } from './helpers/unified-recipes-helpers';

test.describe('French compact planning context', () => {
  test.use({ appLocale: 'fr' });
  test('compact planning context wraps safely at enlarged text', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await prepareNavigationMember(page);
    await page.goto('/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04');
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    const context = page.getByTestId('planning-mode-banner');
    await expect(context).toContainText(/Choisir pour/i);
    await context.scrollIntoViewIfNeeded();
    await expect(page.getByTestId('planning-mode-cancel')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.getByTestId('recipes-search-disclosure').click();
    await expect(context).toBeVisible();
  });
});

for (const viewport of [
  { width: 820, height: 1180, gutterMin: 24, gutterMax: 32 },
  { width: 1180, height: 820, gutterMin: 24, gutterMax: 32 },
])
  test(`Recipes canvas and grid use the ${viewport.width}px width before toolbar wrapping`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await prepareNavigationMember(page);
    await page.goto('/recipes?discoverableOnly=true');
    await page.getByTestId('browse-view-list').click();
    await expect(page.getByTestId('browse-list-grid')).toBeVisible();

    const geometry = await page.evaluate(() => {
      const bounds = (selector: string) =>
        document.querySelector(selector)!.getBoundingClientRect();
      const canvas = bounds('[data-testid="browse-all-stack-container"]');
      const grid = bounds('[data-testid="browse-list-grid"]');
      const toolbar = document.querySelector(
        '[data-testid="recipes-search-disclosure"]'
      )!.parentElement!;
      const toolbarButtons = Array.from(toolbar.querySelectorAll('button'));
      return {
        canvasLeft: canvas.left,
        canvasWidth: canvas.width,
        gridLeft: grid.left,
        gridRight: grid.right,
        toolbarRows: new Set(
          toolbarButtons.map((button) => Math.round(button.getBoundingClientRect().top))
        ).size,
        toolbarTargets: toolbarButtons.map((button) => ({
          width: button.getBoundingClientRect().width,
          height: button.getBoundingClientRect().height,
        })),
      };
    });

    expect(geometry.canvasLeft).toBe(0);
    expect(geometry.canvasWidth).toBe(viewport.width);
    expect(geometry.gridLeft).toBeGreaterThanOrEqual(viewport.gutterMin);
    expect(geometry.gridLeft).toBeLessThanOrEqual(viewport.gutterMax);
    expect(viewport.width - geometry.gridRight).toBeGreaterThanOrEqual(viewport.gutterMin);
    expect(viewport.width - geometry.gridRight).toBeLessThanOrEqual(viewport.gutterMax);
    expect(geometry.toolbarRows).toBe(1);
    for (const target of geometry.toolbarTargets) {
      expect(target.width).toBeGreaterThanOrEqual(48);
      expect(target.height).toBeGreaterThanOrEqual(48);
    }
    await page.getByTestId('browse-view-stack').click();
    const stack = await page.getByTestId('stack-card-front').boundingBox();
    expect(stack).not.toBeNull();
    expect(stack!.width).toBeLessThanOrEqual(576);
    expect(Math.abs(stack!.x + stack!.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(24);
  });

test('empty scoped Explore retains the viewport-wide Recipes surface on phone and iPad', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  for (const viewport of [
    { width: 393, height: 852 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/recipes?gotoOnly=true');
    await expect(page.getByTestId('browse-goto-empty')).toBeVisible();
    const geometry = await page.getByTestId('browse-all-stack-container').boundingBox();
    expect(geometry?.x).toBe(0);
    expect(geometry?.width).toBe(viewport.width);
  }
});

test('synthetic phone safe-area insets keep Recipes controls above the dock', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  await page.addStyleTag({
    content: `
    .safe-top { padding-top: 24px !important; }
    nav { padding-bottom: calc(0.5rem + 24px) !important; }
    [data-testid="browse-all-stack-container"] {
      height: calc(100dvh - 7.25rem - 48px) !important;
      padding-bottom: 24px !important;
    }
  `,
  });
  const geometry = await page.evaluate(() => {
    const canvas = document
      .querySelector('[data-testid="browse-all-stack-container"]')!
      .getBoundingClientRect();
    const nav = document.querySelector('nav')!.getBoundingClientRect();
    const toolbar = document
      .querySelector('[data-testid="recipes-search-disclosure"]')!
      .getBoundingClientRect();
    return {
      canvasBottom: canvas.bottom,
      navTop: nav.top,
      toolbarBottom: toolbar.bottom,
      scrollWidth: document.documentElement.scrollWidth,
      viewportWidth: innerWidth,
    };
  });
  expect(geometry.canvasBottom).toBeLessThanOrEqual(geometry.navTop + 1);
  expect(geometry.toolbarBottom).toBeLessThan(geometry.navTop);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.viewportWidth);
});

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

test('legacy combined scope activates both Explore predicates without a Search POST', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  let searchCalls = 0;
  await page.route('**/api/recipes/search', (route) => {
    searchCalls++;
    return route.fallback();
  });
  const browseRequest = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return url.pathname === '/api/recipes' && url.searchParams.get('order') === 'alphabetical';
  });
  await page.goto('/browse-all-stack?gotoOnly=true&discoverableOnly=true&manageGoto=true');
  const url = new URL((await browseRequest).url());
  expect(url.searchParams.get('gotoOnly')).toBe('true');
  expect(url.searchParams.get('discoverableOnly')).toBe('true');
  expect(searchCalls).toBe(0);
  await expect(page).toHaveURL(/\/recipes\?gotoOnly=true&discoverableOnly=true$/);
});

test('mounted Recipes applies a new supported scope and ignores retired similarTo URL context', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  const searchBodies: unknown[] = [];
  await page.route('**/api/recipes/search', (route) => {
    searchBodies.push(route.request().postDataJSON());
    return route.fallback();
  });
  await page.goto('/recipes');
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  const scopedGet = page.waitForRequest(
    (request) => {
      const url = new URL(request.url());
      return (
        url.pathname === '/api/recipes' &&
        url.searchParams.get('gotoOnly') === 'true' &&
        url.searchParams.get('discoverableOnly') === 'true'
      );
    },
    { timeout: 5_000 }
  );
  await page.evaluate(() =>
    history.pushState(null, '', '/recipes?gotoOnly=true&discoverableOnly=true&focus=search')
  );
  await scopedGet;
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  expect(searchBodies).toHaveLength(0);
  await page.evaluate(
    (id) =>
      history.pushState(
        null,
        '',
        `/recipes?gotoOnly=true&discoverableOnly=true&focus=search&similarTo=${id}`
      ),
    MOCK_IDS.RECIPE_LASAGNA
  );
  await expect(page.getByTestId('search-similar-chip-remove')).toHaveCount(0);
  expect(searchBodies).toHaveLength(0);
});

test('app navigation identifies Recipes and Home has no duplicate Browse tile', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  await page.goto('/home');
  await expect(page.getByTestId('home-browse-all-trigger')).toHaveCount(0);
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Recipes' })).toHaveAttribute(
    'href',
    '/recipes'
  );
  await page.getByRole('navigation').getByRole('link', { name: 'Recipes' }).click();
  await expect(page).toHaveURL(/\/recipes$/);
  await expect(page.getByTestId('browse-all-stack-container')).toBeVisible();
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

test.describe('French Recipes controls', () => {
  test.use({ appLocale: 'fr' });
  test('localizes scope and view controls with explicit selected state', async ({ page }) => {
    await prepareNavigationMember(page);
    await page.goto('/recipes');
    await expect(page.getByTestId('stack-toggle-discoverable')).toHaveCount(0);
    await expect(page.getByTestId('browse-view-stack')).toHaveAccessibleName(
      'Afficher les fiches de recettes'
    );
    await expect(page.getByTestId('browse-view-stack')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('recycle-bin-entry')).toHaveAccessibleName('Corbeille');
    await page.getByTestId('recipes-search-disclosure').click();
    await expect(page.getByTestId('recipe-search-input')).toHaveAttribute(
      'placeholder',
      "Ex. 'Poulet' ou 'Rapide'…"
    );
    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-filter-goto').click();
    await page.getByTestId('mobile-filter-apply').click();
    await expect(page.getByTestId('mobile-filters-button')).toHaveAccessibleName(
      'Filtres actifs : 1'
    );
  });
});

test('expanded Search restores field cues, applied count and ordinary list heading', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  await page.route('**/api/recipes/search', (route) =>
    route.fulfill({
      json: {
        data: {
          results: [
            {
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'Lasagna',
              imageUrl: '/test-card.svg',
              totalTime: 'PT30M',
            },
            {
              id: MOCK_IDS.RECIPE_STIR_FRY,
              name: 'Stir Fry',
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
    })
  );
  await page.goto('/recipes');
  await page.getByTestId('browse-view-list').click();
  await expect(page.getByRole('heading', { name: 'Results' })).toHaveCount(0);
  await page.getByTestId('recipes-search-disclosure').click();
  const input = page.getByTestId('recipe-search-input');
  await expect(input).toHaveAttribute('placeholder', "Try 'Chicken' or 'Quick'…");
  await expect(input.locator('..').locator('.lucide-search')).toBeVisible();
  await page.getByTestId('mobile-filters-button').click();
  await page.getByTestId('mobile-filter-goto').click();
  await page.getByTestId('mobile-filter-apply').click();
  await expect(page.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
  await input.fill('lasagna');
  await input.press('Enter');
  await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(2);
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(page.getByTestId('recipes-search-active-marker')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Results' })).toBeVisible();
});

test('short-screen Recipes toolbar and content stay above app navigation', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  const geometry = await page.evaluate(() => {
    const box = (testId: string) =>
      document.querySelector(`[data-testid="${testId}"]`)!.getBoundingClientRect();
    const nav = document.querySelector('nav')!.getBoundingClientRect();
    return {
      contentBottom: box('browse-all-stack-container').bottom,
      navTop: nav.top,
      targets: [
        'recipes-search-disclosure',
        'mobile-filters-button',
        'recipes-sort-toggle',
        'recipes-add-capture',
        'browse-view-stack',
        'browse-view-list',
        'recycle-bin-entry',
      ].map((id) => ({
        id,
        width: box(id).width,
        height: box(id).height,
        top: box(id).top,
      })),
      noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
    };
  });
  expect(geometry.noOverflow).toBe(true);
  expect(geometry.contentBottom).toBeLessThanOrEqual(geometry.navTop);
  const row1Top = geometry.targets[0]!.top;
  const row2Top = geometry.targets[3]!.top;
  for (const [index, target] of geometry.targets.entries()) {
    expect(target.width, target.id).toBeGreaterThanOrEqual(48);
    expect(target.height, target.id).toBeGreaterThanOrEqual(48);
    const expectedTop = index < 3 ? row1Top : row2Top;
    expect(Math.abs(target.top - expectedTop), `${target.id} cluster-row top`).toBeLessThanOrEqual(
      2
    );
  }
});

const renderedSamples = [
  { width: 320, height: 568, textScale: 1 },
  { width: 360, height: 780, textScale: 1 },
  { width: 390, height: 667, textScale: 1 },
  { width: 430, height: 932, textScale: 1 },
  { width: 667, height: 375, textScale: 1 },
  { width: 820, height: 1180, textScale: 1 },
  { width: 1180, height: 820, textScale: 1 },
  { width: 390, height: 667, textScale: 2 },
  { width: 820, height: 1180, textScale: 2 },
];

for (const locale of ['en', 'fr'] as const) {
  test.describe(`rendered Recipes ${locale}`, () => {
    test.use({ appLocale: locale });
    for (const sample of renderedSamples) {
      test(`${sample.width}x${sample.height} at ${sample.textScale * 100}% text keeps toolbar, Search and list reachable`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width: sample.width, height: sample.height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await prepareNavigationMember(page);
        await page.goto('/recipes');
        await expect(page.getByTestId('stack-card-front')).toBeVisible();
        if (sample.textScale === 2) {
          await page.evaluate(() => {
            document.documentElement.style.fontSize = '200%';
          });
        }
        await page.evaluate(() => document.fonts.ready);
        await expect
          .poll(async () =>
            page.evaluate(() => {
              const shell = document
                .querySelector('[data-testid="browse-all-stack-container"]')!
                .getBoundingClientRect();
              const dock = document
                .querySelector('[data-testid="app-bottom-navigation"]')!
                .getBoundingClientRect();
              return Math.abs(shell.bottom - dock.top);
            })
          )
          .toBeLessThanOrEqual(1);
        const geometry = await page.evaluate(() => {
          const rect = (id: string) =>
            document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect();
          const nav = document.querySelector('nav')!.getBoundingClientRect();
          return {
            shellBottom: rect('browse-all-stack-container').bottom,
            navTop: nav.top,
            scrollWidth: document.documentElement.scrollWidth,
            viewportWidth: innerWidth,
            targets: [
              'recipes-search-disclosure',
              'mobile-filters-button',
              'recipes-sort-toggle',
              'recipes-add-capture',
              'browse-view-stack',
              'browse-view-list',
              'recycle-bin-entry',
            ].map((id) => ({ id, width: rect(id).width, height: rect(id).height })),
          };
        });
        await testInfo.attach('geometry', {
          body: JSON.stringify(geometry, null, 2),
          contentType: 'application/json',
        });
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.viewportWidth);
        await expect
          .poll(async () =>
            page.evaluate(() => {
              const shell = document
                .querySelector('[data-testid="browse-all-stack-container"]')!
                .getBoundingClientRect();
              const dock = document
                .querySelector('[data-testid="app-bottom-navigation"]')!
                .getBoundingClientRect();
              return shell.bottom - dock.top;
            })
          )
          .toBeLessThanOrEqual(1);
        for (const target of geometry.targets) {
          expect(target.width, target.id).toBeGreaterThanOrEqual(48);
          expect(target.height, target.id).toBeGreaterThanOrEqual(48);
        }
        await page.screenshot({ path: testInfo.outputPath('stack-collapsed.png') });
        await page.getByTestId('recipes-search-disclosure').click();
        await expect(page.getByTestId('recipe-search-input')).toBeFocused();
        await page.getByTestId('browse-view-list').click();
        await expect(page.getByTestId('browse-list-recipe-card').first()).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          sample.width
        );
        await page.screenshot({ path: testInfo.outputPath('list-expanded.png') });
      });
    }
  });
}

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
