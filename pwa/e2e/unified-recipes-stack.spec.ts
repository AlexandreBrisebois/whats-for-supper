import { swipeCurrentStackCard } from './helpers/stack-swipe';
import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import { prepareNavigationMember } from './helpers/unified-recipes-helpers';

test('stack keeps detail on the card and adds no visible navigation row in Explore or Search', async ({
  page,
}) => {
  await prepareNavigationMember(page);
  await page.goto('/recipes');
  const card = page.getByTestId('stack-card-front');
  await expect(card).toBeVisible();
  await expect(page.getByTestId('stack-navigation-actions')).toHaveCount(0);
  await card.focus();
  await card.press('Enter');
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  await page.getByTestId('recipes-search-disclosure').click();
  await page.getByTestId('recipe-search-input').fill('chicken');
  await page.getByTestId('recipe-search-input').press('Enter');
  await expect(page.getByTestId('stack-card-front')).toBeVisible();
  await expect(page.getByTestId('stack-navigation-actions')).toHaveCount(0);
});

test('stack keeps card-owned detail and tight backing peeks without an added action row', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await prepareNavigationMember(page);
  const recipes = [
    builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Short front recipe' }),
    builders.recipe({
      id: MOCK_IDS.RECIPE_CARBONARA,
      name: 'A backing recipe with a deliberately very long title that wraps through several lines on a narrow phone screen',
    }),
    builders.recipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Another backing recipe with an even longer hidden title that must not stretch the visible stack below its front card',
    }),
  ];
  await page.route(
    (url) =>
      url.pathname === '/api/recipes' &&
      (url.searchParams.get('order') === 'alphabetical' ||
        url.searchParams.get('order') === 'explore'),
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          updatedAt: new Date().toISOString(),
          historyGeneration: 'measured-stack',
          recipes,
          pagination: { page: 1, limit: 20, total: recipes.length },
        }),
      });
    }
  );
  await page.goto('/recipes');
  const front = page.getByTestId('stack-card-front');
  await expect(front).toHaveAttribute('data-recipe-id', MOCK_IDS.RECIPE_LASAGNA);
  await expect(page.getByTestId('stack-card-back')).toHaveCount(2);
  await expect(page.getByTestId('stack-card-back').first().locator('h2')).toBeVisible();
  await expect(page.getByTestId('stack-card-back').first().locator('img')).toBeVisible();
  await expect(page.getByTestId('stack-card-back').nth(1).locator('h2')).not.toBeVisible();
  await expect(page.getByTestId('stack-navigation-actions')).toHaveCount(0);
  const readGeometry = () =>
    page.evaluate(() => {
      const frontFace = document
        .querySelector('[data-testid="stack-card-front"] > [data-testid^="stack-card-"]')!
        .getBoundingClientRect();
      const backs = [
        ...document.querySelectorAll(
          '[data-testid="stack-card-back"] > [data-testid^="stack-card-"]'
        ),
      ].map((node) => node.getBoundingClientRect());
      return {
        frontBottom: frontFace.bottom,
        backPeeks: backs.map((box) => box.bottom - frontFace.bottom),
      };
    });
  await expect
    .poll(async () => (await readGeometry()).backPeeks.some((peek) => peek > 0))
    .toBe(true);
  for (const scenario of [
    { width: 393, height: 852, scale: 1 },
    { width: 320, height: 568, scale: 1 },
    { width: 820, height: 1180, scale: 1 },
    { width: 393, height: 852, scale: 2 },
  ]) {
    await page.setViewportSize({ width: scenario.width, height: scenario.height });
    await page.evaluate((scale) => {
      document.documentElement.style.fontSize = `${scale * 16}px`;
    }, scenario.scale);
    await expect
      .poll(async () => (await readGeometry()).backPeeks.some((peek) => peek > 0))
      .toBe(true);
    const geometry = await readGeometry();
    expect(geometry.backPeeks.length).toBe(2);
    expect(
      geometry.backPeeks.every((peek) => peek > 0 && peek <= 32),
      JSON.stringify({ scenario, geometry })
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(
        `corrected-stack-${scenario.width}x${scenario.height}-${scenario.scale}x.png`
      ),
    });
  }
  await front.focus();
  await front.press('Enter');
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(front).toBeFocused();
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '16px';
  });
  await swipeCurrentStackCard(page, 'left');
  await expect(front).toHaveAttribute('data-recipe-id', MOCK_IDS.RECIPE_CARBONARA);
  await expect(front.locator('h2')).toBeVisible();
  await expect(front.locator('h2')).toContainText(
    'A backing recipe with a deliberately very long title'
  );
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
});

test('the next real card remains visible during successive drags, including a missing hero', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareNavigationMember(page);
  const recipes = [
    builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Short first recipe' }),
    builders.recipe({
      id: MOCK_IDS.RECIPE_CARBONARA,
      name: 'A long second recipe name that wraps but must stay inside its backing card',
    }),
    builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Third recipe without a hero' }),
  ];
  await page.route(
    (url) =>
      url.pathname === '/api/recipes' &&
      (url.searchParams.get('order') === 'alphabetical' ||
        url.searchParams.get('order') === 'explore'),
    async (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          updatedAt: new Date().toISOString(),
          historyGeneration: 'visible-backing',
          recipes,
          pagination: { page: 1, limit: 20, total: recipes.length },
        }),
      })
  );
  await page.route('**/api/recipes/*/hero', async (route) => {
    if (route.request().url().includes(MOCK_IDS.RECIPE_STIR_FRY)) {
      await route.fulfill({ status: 404 });
    } else {
      await route.fulfill({ path: 'e2e/fixtures/cookbook-light.jpg', contentType: 'image/jpeg' });
    }
  });
  await page.goto('/recipes');
  const frontFor = (id: string) =>
    page.locator(`[data-testid="stack-card-front"][data-recipe-id="${id}"]`);
  const firstBack = page.getByTestId('stack-card-back').first();
  await expect(frontFor(MOCK_IDS.RECIPE_LASAGNA)).toBeVisible();
  await expect(firstBack.locator('h2')).toBeVisible();
  await expect(firstBack.locator('img')).toBeVisible();
  await expect(page.getByTestId('stack-card-back').nth(1).locator('h2')).not.toBeVisible();
  const backingTitleFits = await firstBack.evaluate((back) => {
    const face = back.firstElementChild!.getBoundingClientRect();
    const title = back.querySelector('h2')!.getBoundingClientRect();
    return title.bottom <= face.bottom + 1;
  });
  expect(backingTitleFits).toBe(true);
  await expect
    .poll(() => firstBack.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);

  const drag = async (id: string, screenshotName: string) => {
    const box = (await frontFor(id).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + 140;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 190, y, { steps: 12 });
    await page.screenshot({ path: testInfo.outputPath(screenshotName) });
    await page.mouse.up();
  };
  await drag(MOCK_IDS.RECIPE_LASAGNA, 'loaded-backing-mid-swipe.png');
  await expect(frontFor(MOCK_IDS.RECIPE_CARBONARA)).toBeVisible();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await expect(page.getByTestId('stack-card-back').first().locator('h2')).toBeVisible();
  await expect
    .poll(() =>
      page
        .getByTestId('stack-card-back')
        .first()
        .locator('img')
        .evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth === 0)
    )
    .toBe(true);
  await drag(MOCK_IDS.RECIPE_CARBONARA, 'missing-hero-backing-mid-swipe.png');
  await expect(frontFor(MOCK_IDS.RECIPE_STIR_FRY)).toBeVisible();
  await expect(frontFor(MOCK_IDS.RECIPE_STIR_FRY).locator('h2')).toContainText('Third recipe');
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
});

test('Search keeps the next match visible beneath a swipe with controls hidden', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareNavigationMember(page);
  let posts = 0;
  await page.route('**/api/recipes/search', async (route) => {
    posts++;
    await route.fulfill({
      json: {
        data: {
          results: [
            {
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'First Search match',
              imageUrl: '/test-card.svg',
              totalTime: 'PT30M',
            },
            {
              id: MOCK_IDS.RECIPE_CARBONARA,
              name: 'Visible next Search match',
              imageUrl: '/test-card.svg',
              totalTime: 'PT45M',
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
  await page.route('**/test-card.svg', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#bb6655"/></svg>',
    })
  );
  await page.goto('/recipes?focus=search');
  const searchInput = page.getByRole('main').getByTestId('recipe-search-input');
  await searchInput.fill('dinner');
  await searchInput.press('Enter');
  await expect(page.getByTestId('stack-card-front')).toHaveAttribute(
    'data-recipe-id',
    MOCK_IDS.RECIPE_LASAGNA
  );
  await page.getByTestId('recipes-search-disclosure').click();
  await expect(page.getByTestId('recipes-search-active-marker')).toBeVisible();
  const back = page.getByTestId('stack-card-back').first();
  await expect(back.locator('h2')).toContainText('Visible next Search match');
  await expect(back.locator('h2')).toBeVisible();
  await expect
    .poll(() => back.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  const front = page.getByTestId('stack-card-front');
  // Wait for the outgoing Explore card to finish its normal exit animation.
  await expect(front).toHaveCount(1);
  const box = (await front.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 140);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 190, box.y + 140, { steps: 12 });
  await page.screenshot({ path: testInfo.outputPath('search-backing-mid-swipe.png') });
  await page.mouse.up();
  await expect
    .poll(() =>
      front.evaluateAll((cards) => cards.map((card) => card.getAttribute('data-recipe-id')))
    )
    .toEqual([MOCK_IDS.RECIPE_CARBONARA]);
  expect(posts).toBe(1);
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
});

test('stack photo and time remain readable on short and enlarged screens', async ({
  page,
}, testInfo) => {
  await prepareNavigationMember(page);
  for (const scenario of [
    { width: 393, height: 852, scale: 1 },
    { width: 320, height: 568, scale: 1 },
    { width: 667, height: 375, scale: 1 },
    { width: 393, height: 852, scale: 2 },
    { width: 820, height: 1180, scale: 2 },
  ]) {
    await page.setViewportSize({ width: scenario.width, height: scenario.height });
    await page.goto('/recipes');
    if (scenario.scale === 2) {
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '32px';
      });
    }
    const badge = page.getByTestId('stack-time-badge').first();
    await expect(page.getByTestId('stack-navigation-actions')).toHaveCount(0);
    await expect(badge).toContainText('READY IN');
    const badgeGeometry = await badge.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const image = node.closest('[data-testid="stack-card-image"]')!.getBoundingClientRect();
      return {
        contained:
          box.left >= image.left &&
          box.right <= image.right &&
          box.top >= image.top &&
          box.bottom <= image.bottom,
        background: getComputedStyle(node).backgroundColor,
      };
    });
    expect(badgeGeometry.contained).toBe(true);
    expect(badgeGeometry.background).toMatch(/^rgb\(/);
    const titleGeometry = await page
      .getByTestId('stack-card-front')
      .locator('h2')
      .evaluate((node) => {
        const title = node.getBoundingClientRect();
        const card = node.closest('[data-testid^="stack-card-"]')!.getBoundingClientRect();
        return {
          contained: title.top >= card.top && title.bottom <= card.bottom,
          titleTop: title.top,
          titleBottom: title.bottom,
          cardTop: card.top,
          cardBottom: card.bottom,
        };
      });
    expect(titleGeometry.contained, JSON.stringify({ scenario, titleGeometry })).toBe(true);
    const addButton = page.getByTestId('recipes-add-capture');
    await addButton.scrollIntoViewIfNeeded();
    const addBox = await addButton.boundingBox();
    const dockBox = await page.getByTestId('app-bottom-navigation').boundingBox();
    expect(addBox!.y + addBox!.height).toBeLessThanOrEqual(dockBox!.y + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.screenshot({
      path: testInfo.outputPath(
        `stack-${scenario.width}x${scenario.height}-${scenario.scale}x.png`
      ),
    });
  }
});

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

test('rendered toolbar and empty recovery text meet measured composite contrast', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 667 });
  await prepareNavigationMember(page);
  await page.route('**/api/recipes/search', (route) =>
    route.fulfill({
      json: {
        data: {
          results: [],
          nextCursor: null,
          appliedFilters: {},
          searchMode: 'explicit',
          resultPath: 'lexical-only',
        },
      },
    })
  );
  await page.goto('/recipes?focus=search');
  await page.getByTestId('recipe-search-input').fill('impossible supper');
  await page.getByTestId('recipe-search-input').press('Enter');
  await expect(page.getByTestId('search-empty-state')).toBeVisible();
  const ratios = await page.evaluate(() => {
    const parse = (value: string) => {
      const parts = value.match(/-?[\d.]+/g)?.map(Number) ?? [];
      if (value.startsWith('oklab(')) {
        const [L = 0, a = 0, b = 0] = parts;
        const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
        const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
        const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
        const linear = [
          4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
          -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
          -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
        ];
        return [
          ...linear.map(
            (channel) =>
              255 * (channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055)
          ),
          parts[3] ?? 1,
        ];
      }
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
    };
    const blend = (top: number[], bottom: number[]) => {
      const alpha = top[3] ?? 1;
      return top
        .slice(0, 3)
        .map((channel, index) => channel * alpha + (bottom[index] ?? 0) * (1 - alpha));
    };
    const luminance = (rgb: number[]) => {
      const linear = rgb.map((value) => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
    };
    const ratio = (id: string) => {
      const element = document.querySelector(`[data-testid="${id}"]`)!;
      const chain: Element[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) chain.unshift(node);
      let background = [255, 255, 255];
      for (const node of chain)
        background = blend(parse(getComputedStyle(node).backgroundColor), background);
      const text = blend(parse(getComputedStyle(element).color), background);
      const a = luminance(background),
        b = luminance(text);
      return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    };
    return {
      toolbarScope: ratio('recipes-sort-toggle'),
      emptyClear: ratio('search-empty-clear-search'),
      rawScope: [
        getComputedStyle(document.querySelector('[data-testid="recipes-sort-toggle"]')!).color,
        getComputedStyle(document.querySelector('[data-testid="recipes-sort-toggle"]')!)
          .backgroundColor,
      ],
      rawClear: [
        getComputedStyle(document.querySelector('[data-testid="search-empty-clear-search"]')!)
          .color,
        getComputedStyle(document.querySelector('[data-testid="search-empty-clear-search"]')!)
          .backgroundColor,
      ],
    };
  });
  await testInfo.attach('composite-contrast', {
    body: JSON.stringify(ratios, null, 2),
    contentType: 'application/json',
  });
  expect(ratios.toolbarScope).toBeGreaterThanOrEqual(4.5);
  expect(ratios.emptyClear).toBeGreaterThanOrEqual(4.5);
});

for (const mode of ['stack', 'list'] as const) {
  test(`ordinary Recipes entry uses Explore in saved ${mode} view`, async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);
    await setupCommonRoutes(page);
    await page.route('**/api/family', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, name: 'Alex', browseViewMode: mode }),
          ],
        }),
      });
    });
    let searchCalls = 0;
    const calls: string[] = [];
    await page.route('**/api/recipes/search', async (route) => {
      searchCalls++;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [
              {
                id: MOCK_IDS.RECIPE_CHICKEN,
                name: 'Chicken Soup',
                description: 'Comforting soup',
                imageUrl: '/soup.jpg',
                totalTime: 'PT30M',
              },
              {
                id: MOCK_IDS.RECIPE_STIR_FRY,
                name: 'Chicken Stir Fry',
                description: 'Fast dinner',
                imageUrl: '/stir-fry.jpg',
                totalTime: 'PT20M',
              },
            ],
            nextCursor: null,
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });
    await page.route('**/api/recipes/library-summary', async (route) => {
      calls.push('summary');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { total: 1, neverCooked: 1, ratings: { love: 0, like: 0, dislike: 0, unrated: 1 } },
        }),
      });
    });
    await page.route('**/api/recipes?**order=alphabetical**', async (route) => {
      calls.push('alphabetical');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipes: [builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Lasagna' })],
          pagination: { page: 1, limit: mode === 'stack' ? 20 : 12, total: 1 },
        }),
      });
    });

    await page.goto('/recipes');
    await expect(
      page.getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card')
    ).toBeVisible();
    expect(calls.filter((call) => call === 'alphabetical')).toHaveLength(1);
    expect(calls[0]).toBe('summary');
    expect(searchCalls).toBe(0);
    await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
    await expect(page.getByTestId('browse-all-exit')).toHaveCount(0);

    await page.getByTestId('recipes-search-disclosure').click();
    await expect(page.getByTestId('recipe-search-input')).toBeFocused();
    expect(searchCalls).toBe(0);
    await page.getByTestId('recipe-search-input').fill('chicken');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(
      page.getByTestId(mode === 'stack' ? 'stack-card-front' : 'browse-list-recipe-card').first()
    ).toContainText('Chicken Soup');
    if (mode === 'list') await expect(page.getByTestId('browse-list-recipe-card')).toHaveCount(2);
    expect(searchCalls).toBe(1);

    await page.goto(`/recipes?similarTo=${MOCK_IDS.RECIPE_LASAGNA}`);
    await expect(page.getByTestId('search-similar-chip-remove')).toHaveCount(0);
    await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
    expect(searchCalls).toBe(1);

    await page.goto('/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04');
    await expect(page.getByTestId('planning-mode-banner')).toBeVisible();
    await expect(page.getByTestId('recipe-search-input')).toBeFocused();
    await page.getByTestId('recipes-search-disclosure').click();
    await expect(page.getByTestId('recipe-search-input')).toHaveCount(0);
    await expect(page.getByTestId('planning-mode-banner')).toBeVisible();
  });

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
