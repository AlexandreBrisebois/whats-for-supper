import { test, expect } from './fixtures';
import { MOCK_IDS } from './mock-api';
import {
  prepareNavigationMember,
  settledListGeometry,
  setupViewportRecipes,
  expectLastRecipeReachable,
} from './helpers/unified-recipes-helpers';

test.describe('constrained French stack placement', () => {
  test.use({ appLocale: 'fr' });
  test('card and family action stay scroll-reachable without a dock overlap', async ({
    page,
  }, info) => {
    await prepareNavigationMember(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Resize one loaded recipe: repeated navigations under the fixed test clock
    // create mismatched performance and document-animation timeline origins.
    await page.goto('/recipes');
    for (const scenario of [
      { width: 320, height: 568, scale: 1 },
      { width: 390, height: 667, scale: 1 },
      { width: 667, height: 375, scale: 1 },
      { width: 1180, height: 820, scale: 1 },
      { width: 390, height: 844, scale: 2 },
    ]) {
      await page.setViewportSize({ width: scenario.width, height: scenario.height });
      await page.evaluate((scale) => {
        document.documentElement.style.fontSize = `${16 * scale}px`;
      }, scenario.scale);
      const front = page.getByTestId('stack-card-front');
      const panel = page.getByTestId('stack-action-bar');
      await expect(front).toBeVisible();
      await expect(page.getByTestId('app-bottom-navigation')).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const viewport = document
              .querySelector('[data-testid="browse-all-stack-container"]')!
              .getBoundingClientRect();
            const dock = document
              .querySelector('[data-testid="app-bottom-navigation"]')!
              .getBoundingClientRect();
            return Math.abs(viewport.bottom - dock.top);
          })
        )
        .toBeLessThanOrEqual(1);
      // Scroll against settled fonts, finite transitions and the measured dock. A passing
      // intermediate bottom bound alone can precede another resize/scroll-extent change.
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const samples: unknown[] = [];
      let previous = '';
      let stable = 0;
      try {
        await expect
          .poll(
            async () => {
              const geometry = await panel.evaluate((node) => {
                const results = node.closest(
                  '[data-testid="browse-results-region"]'
                ) as HTMLElement;
                const viewport = document.querySelector(
                  '[data-testid="browse-all-stack-container"]'
                ) as HTMLElement;
                const dock = document.querySelector('[data-testid="app-bottom-navigation"]')!;
                results.scrollTop = results.scrollHeight;
                viewport.scrollTop = viewport.scrollHeight;
                const targetBox = node.getBoundingClientRect();
                const viewportBox = viewport.getBoundingClientRect();
                const dockBox = dock.getBoundingClientRect();
                const active = [
                  ...viewport.getAnimations({ subtree: true }),
                  ...dock.getAnimations({ subtree: true }),
                ].some(
                  (animation) =>
                    animation.playState !== 'finished' &&
                    animation.playState !== 'idle' &&
                    Number.isFinite(animation.effect?.getComputedTiming().endTime)
                );
                return {
                  top: targetBox.top,
                  bottom: targetBox.bottom,
                  height: targetBox.height,
                  viewportTop: viewportBox.top,
                  viewportBottom: viewportBox.bottom,
                  dockTop: dockBox.top,
                  resultScrollTop: results.scrollTop,
                  resultMaxScroll: results.scrollHeight - results.clientHeight,
                  viewportScrollTop: viewport.scrollTop,
                  viewportMaxScroll: viewport.scrollHeight - viewport.clientHeight,
                  transform: getComputedStyle(node).transform,
                  active,
                  ready:
                    !active &&
                    Math.abs(viewportBox.bottom - dockBox.top) <= 1 &&
                    targetBox.top >= Math.max(0, viewportBox.top) - 1 &&
                    targetBox.bottom <= Math.min(viewportBox.bottom, dockBox.top) + 1,
                };
              });
              samples.push(geometry);
              const signature = JSON.stringify(geometry);
              stable = geometry.ready && signature === previous ? stable + 1 : 0;
              previous = signature;
              return stable;
            },
            { intervals: [16, 32, 64, 128] }
          )
          .toBeGreaterThanOrEqual(4);
      } finally {
        const animationState = await panel.evaluate((node) => {
          const root = document.querySelector('[data-testid="browse-all-stack-container"]')!;
          const dock = document.querySelector('[data-testid="app-bottom-navigation"]')!;
          return {
            now: performance.now(),
            date: Date.now(),
            panelOpacity: getComputedStyle(node).opacity,
            animations: [
              ...root.getAnimations({ subtree: true }),
              ...dock.getAnimations({ subtree: true }),
            ].map((animation) => ({
              currentTime: animation.currentTime,
              startTime: animation.startTime,
              state: animation.playState,
              rate: animation.playbackRate,
              timing: animation.effect?.getComputedTiming(),
              target: (animation.effect as KeyframeEffect | null)?.target?.getAttribute(
                'data-testid'
              ),
            })),
          };
        });
        console.log(
          'STACK_SETTLED_GEOMETRY',
          JSON.stringify({ scenario, samples, animationState })
        );
        await info.attach(
          `stack-placement-${scenario.width}-${scenario.height}-${scenario.scale}`,
          {
            body: JSON.stringify({ scenario, samples }),
            contentType: 'application/json',
          }
        );
      }
      await expect(panel, JSON.stringify(scenario)).toBeInViewport({
        ratio: 0.98,
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
      await front.locator('h2').scrollIntoViewIfNeeded();
      await expect(front.locator('h2')).toBeInViewport({ ratio: 0.98 });
    }
  });
});

test('stack reflows on visual-viewport shrink without losing its current recipe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  const front = page.getByTestId('stack-card-front');
  await expect(front).toBeVisible();
  const originalId = await front.getAttribute('data-recipe-id');
  const originalHeight = await page.evaluate(() => window.visualViewport!.height);
  const reducedHeight = originalHeight - 240;
  await page.evaluate((height) => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: height });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, reducedHeight);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .querySelector('[data-testid="browse-all-stack-container"]')!
            .getBoundingClientRect().bottom
      )
    )
    .toBeLessThanOrEqual(reducedHeight + 1);
  await expect(front).toHaveAttribute('data-recipe-id', originalId!);
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, 'height');
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const root = document
          .querySelector('[data-testid="browse-all-stack-container"]')!
          .getBoundingClientRect();
        const dock = document
          .querySelector('[data-testid="app-bottom-navigation"]')!
          .getBoundingClientRect();
        return Math.abs(root.bottom - dock.top);
      })
    )
    .toBeLessThanOrEqual(1);
  await expect(front).toHaveAttribute('data-recipe-id', originalId!);
});

test('stable Search anchor across scope and disclosure', async ({ page }) => {
  await prepareNavigationMember(page);
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 393, height: 852 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/recipes');
    const search = page.getByTestId('recipes-search-disclosure');
    const left = async () => (await search.boundingBox())!.x;
    const initial = await left();
    await page.getByTestId('recipes-sort-toggle').click();
    expect(Math.abs((await left()) - initial)).toBeLessThanOrEqual(1);
    await search.click();
    expect(Math.abs((await left()) - initial)).toBeLessThanOrEqual(1);
    await page.getByTestId('browse-view-list').click();
    expect(Math.abs((await left()) - initial)).toBeLessThanOrEqual(1);
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');
    await search.click();
    await expect(page.getByTestId('recipes-search-active-marker')).toBeVisible();
    expect(Math.abs((await left()) - initial)).toBeLessThanOrEqual(1);
    const box = await search.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(48);
    expect(box!.height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
  }
});

test.describe('French Search anchor', () => {
  test.use({ appLocale: 'fr' });
  test('stable Search anchor stays left when enlarged controls wrap', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await prepareNavigationMember(page);
    await page.goto('/recipes');
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    const search = page.getByTestId('recipes-search-disclosure');
    await expect(search).toBeVisible();
    const first = (await search.boundingBox())!.x;
    await page.getByTestId('recipes-sort-toggle').click();
    expect(Math.abs((await search.boundingBox())!.x - first)).toBeLessThanOrEqual(1);
    await search.click();
    await page.getByTestId('browse-view-list').click();
    expect(Math.abs((await search.boundingBox())!.x - first)).toBeLessThanOrEqual(1);
    await search.focus();
    await expect(search).toBeFocused();
  });
});

test('visible result viewport follows the dock at enlarged text', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  await page.getByTestId('browse-view-list').click();
  await expect(page.getByTestId('browse-list-scroll-container')).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  const geometry = await settledListGeometry(page);
  expect(geometry.overlap).toBe(false);
  expect(geometry.gap).toBeGreaterThanOrEqual(0);
  expect(geometry.gap).toBeLessThanOrEqual(8);
});

test('last recipe remains reachable after enlarged-text list append', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  const { recipes, pages } = await setupViewportRecipes(page);
  await page.goto('/recipes');
  await page.getByTestId('browse-view-list').click();
  const list = page.getByTestId('browse-list-scroll-container');
  await expect(list).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
  });
  const initial = await settledListGeometry(page);
  expect.soft(initial.overlap).toBe(false);
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(24);
  expect(pages).toContain(2);
  const lastName = recipes[23]?.name;
  if (!lastName) throw new Error('Expected 24th recipe name');
  await expectLastRecipeReachable(page, lastName);
  await page.screenshot({ path: testInfo.outputPath('last-list-recipe.png') });
});

test.describe('French list viewport with reduced motion', () => {
  test.use({ appLocale: 'fr' });
  test('last recipe remains reachable through text reflow and a pending Search continuation', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 393, height: 640 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await prepareNavigationMember(page);
    const { recipes } = await setupViewportRecipes(page);
    const requests: (string | null)[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/recipes/search', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const request = route.request().postDataJSON();
      requests.push(request.continuationToken ?? null);
      if (request.continuationToken) {
        await held;
      }
      const items = request.continuationToken ? recipes.slice(12) : recipes.slice(0, 12);
      await route.fulfill({
        json: {
          data: {
            results: items.map((recipe) => ({
              ...recipe,
              isPromotionEligible: false,
              reasons: [],
            })),
            nextCursor: request.continuationToken ? null : 'viewport-next',
            appliedFilters: request.filters ?? {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        },
      });
    });
    await page.goto('/recipes');
    await page.getByTestId('browse-view-list').click();
    await page.getByTestId('recipes-search-disclosure').click();
    const firstSearch = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/api/recipes/search') &&
        response.request().method() === 'POST' &&
        !response.request().postDataJSON().continuationToken
    );
    await page.getByTestId('recipe-search-input').fill('Meal');
    await firstSearch;
    // Library and Search both have twelve cards; wait for the applied Search view.
    await expect(page.getByRole('heading', { name: 'Résultats', exact: true })).toBeVisible();
    await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(12);
    await page.getByTestId('recipes-search-disclosure').click();
    const list = page.getByTestId('browse-list-scroll-container');
    await settledListGeometry(page);
    await list.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect.poll(() => requests).toEqual([null, 'viewport-next']);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px';
    });
    const pending = await settledListGeometry(page);
    expect(pending.gap).toBeGreaterThanOrEqual(0);
    expect(pending.gap).toBeLessThanOrEqual(8);
    await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(12);
    release();
    await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(24);
    const lastName = recipes[23]?.name;
    if (!lastName) throw new Error('Expected 24th recipe name');
    await expectLastRecipeReachable(page, lastName, false);
    const last = page.getByTestId('browse-list-recipe-card').last();
    const beforeImageFailure = (await last.boundingBox())!.height;
    await page.route('**/missing-list-hero.svg', (route) => route.abort());
    await last.locator('img').evaluate((el: HTMLImageElement) => {
      el.src = '/missing-list-hero.svg';
    });
    await expect
      .poll(() =>
        last.locator('img').evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth === 0)
      )
      .toBe(true);
    expect((await last.boundingBox())!.height).toBe(beforeImageFailure);
    await page.screenshot({ path: testInfo.outputPath('search-last-list-recipe.png') });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '16px';
    });
    const restored = await settledListGeometry(page);
    expect(restored.gap).toBeGreaterThanOrEqual(0);
    expect(restored.gap).toBeLessThanOrEqual(8);
    await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(24);
    await page.getByTestId('recipes-search-disclosure').click();
    await expect(page.getByTestId('recipe-search-input')).toHaveValue('Meal');
    expect(requests).toEqual([null, 'viewport-next']);
  });
});

test('visible result viewport keeps short enlarged Search scrollable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  await page.getByTestId('browse-view-list').click();
  await expect(page.getByTestId('browse-list-recipe-card').first()).toBeVisible();
  await page.getByTestId('recipes-search-disclosure').click();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document
          .querySelector('[data-testid="browse-all-stack-container"]')!
          .getBoundingClientRect();
        const dock = document
          .querySelector('[data-testid="app-bottom-navigation"]')!
          .getBoundingClientRect();
        return root.bottom - dock.top;
      })
    )
    .toBeLessThanOrEqual(1);
  const scroll = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="browse-all-stack-container"]')!;
    const list = document.querySelector<HTMLElement>(
      '[data-testid="browse-list-scroll-container"]'
    )!;
    root.scrollTop = root.scrollHeight;
    list.scrollTop = list.scrollHeight;
    return {
      top: Math.max(root.scrollTop, list.scrollTop),
      bottom: root.getBoundingClientRect().bottom,
    };
  });
  expect(scroll.top).toBeGreaterThan(0);
  await page.getByTestId('browse-list-recipe-card').first().scrollIntoViewIfNeeded();
  await expect(page.getByTestId('browse-list-recipe-card').first()).toBeVisible();
  const visibleListHeight = await page
    .getByTestId('browse-list-scroll-container')
    .evaluate((el) => {
      const list = el.getBoundingClientRect();
      const root = el
        .closest('[data-testid="browse-all-stack-container"]')!
        .getBoundingClientRect();
      const dock = document
        .querySelector('[data-testid="app-bottom-navigation"]')!
        .getBoundingClientRect();
      return Math.min(list.bottom, root.bottom, dock.top) - Math.max(list.top, root.top);
    });
  expect(
    visibleListHeight,
    'a tall recipe retains a usable scroll/activation strip'
  ).toBeGreaterThanOrEqual(48);
  const first = page.getByTestId('browse-list-recipe-card').first();
  expect((await first.boundingBox())!.height).toBeGreaterThan(visibleListHeight);
  await first.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await page.getByTestId('action-close-sheet').click();
  await expect(first).toBeFocused();
  await page.getByTestId('recipe-search-input').focus();
  await expect(page.getByTestId('recipe-search-input')).toBeFocused();
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
});

test('visible result viewport fills to the dock in stack and list on phone and tablet', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  for (const viewport of [
    { width: 393, height: 852 },
    { width: 820, height: 1180 },
    { width: 1180, height: 820 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/recipes');
    for (const mode of ['stack', 'list'] as const) {
      await page.getByTestId(mode === 'stack' ? 'browse-view-stack' : 'browse-view-list').click();
      const id = mode === 'stack' ? 'browse-stack-layout' : 'browse-list-scroll-container';
      await expect(page.getByTestId(id)).toBeVisible();
      await expect
        .poll(async () =>
          page.evaluate((testId) => {
            const result = document
              .querySelector(`[data-testid="${testId}"]`)!
              .getBoundingClientRect();
            const dock = document
              .querySelector('[data-testid="app-bottom-navigation"]')!
              .getBoundingClientRect();
            return dock.top - result.bottom;
          }, id)
        )
        .toBeLessThanOrEqual(8);
      const gap = await page.evaluate((testId) => {
        const result = document.querySelector(`[data-testid="${testId}"]`)!.getBoundingClientRect();
        const dock = document
          .querySelector('[data-testid="app-bottom-navigation"]')!
          .getBoundingClientRect();
        return dock.top - result.bottom;
      }, id);
      expect(gap).toBeGreaterThanOrEqual(0);
    }
  }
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

test('compact planning context precedes Search without a tall banner', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  await page.goto('/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04');
  const context = page.getByTestId('planning-mode-banner');
  await expect(context).toContainText('Choosing for');
  const row = await context.boundingBox();
  const search = await page.getByTestId('recipes-search-disclosure').boundingBox();
  expect(row!.height).toBeLessThanOrEqual(52);
  expect(row!.y + row!.height).toBeLessThanOrEqual(search!.y);
  const input = await page.getByTestId('recipe-search-input').boundingBox();
  expect(input!.y).toBeGreaterThanOrEqual(search!.y + search!.height);
  await page.screenshot({ path: testInfo.outputPath('compact-planning.png') });
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(context).toBeVisible();
  await page.getByTestId('planning-mode-cancel').click();
  await expect(page).toHaveURL(/\/planner/);
});
