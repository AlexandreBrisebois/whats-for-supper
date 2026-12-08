import { test, expect, type Page } from '../fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from '../mock-api';

export async function prepareNavigationMember(
  page: import('@playwright/test').Page,
  calendar?: Parameters<typeof setupCommonRoutes>[1]
) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await setupCommonRoutes(page, calendar);
}

// A single passing frame can precede the dock's finite CSS transitions and the
// ResizeObserver update. Observe stable layout after those animations finish.
export async function settledListGeometry(page: Page) {
  const samples = await page.evaluate(async () => {
    await document.fonts.ready;
    const root = document.querySelector<HTMLElement>('[data-testid="browse-all-stack-container"]')!;
    const list = document.querySelector<HTMLElement>(
      '[data-testid="browse-list-scroll-container"]'
    )!;
    const dock = document.querySelector<HTMLElement>('[data-testid="app-bottom-navigation"]')!;
    const frames = [];
    let previous = '';
    let stable = 0;
    const start = performance.now();
    while (performance.now() - start < 5000) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const listBox = list.getBoundingClientRect();
      const dockBox = dock.getBoundingClientRect();
      const rootBox = root.getBoundingClientRect();
      const geometry = {
        gap: dockBox.top - listBox.bottom,
        overlap: listBox.bottom > dockBox.top,
        listTop: listBox.top,
        listBottom: listBox.bottom,
        listHeight: listBox.height,
        dockTop: dockBox.top,
        rootBottom: rootBox.bottom,
        rootScrollTop: root.scrollTop,
      };
      const active = [
        ...root.getAnimations({ subtree: true }),
        ...dock.getAnimations({ subtree: true }),
      ].some(
        (animation) =>
          animation.playState !== 'finished' &&
          animation.playState !== 'idle' &&
          Number.isFinite(animation.effect?.getComputedTiming().endTime)
      );
      const signature = JSON.stringify(geometry);
      const canvasMeasured = Math.abs(rootBox.bottom - dockBox.top) <= 1;
      stable = !active && canvasMeasured && signature === previous ? stable + 1 : 0;
      frames.push({ time: performance.now() - start, active, ...geometry });
      previous = signature;
      if (stable >= 4) return { settled: true, geometry, frames };
    }
    return { settled: false, geometry: frames.at(-1)!, frames };
  });
  await test.info().attach('list-layout-frames', {
    body: JSON.stringify(samples),
    contentType: 'application/json',
  });
  expect(samples.settled, 'dock transitions and observer layout settle').toBe(true);
  return samples.geometry;
}

export async function setupViewportRecipes(page: Page) {
  const recipes = Array.from({ length: 24 }, (_, index) => {
    const id = `a0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    return builders.recipe({
      id,
      name: `Meal ${index + 1}`,
      totalTime: 'PT30M',
      isDiscoverable: true,
      imageUrl: `/api/recipes/${id}/hero`,
    });
  });
  const pages: number[] = [];
  await page.route('**/api/recipes/library-summary', (route) =>
    route.fulfill({
      json: {
        data: {
          total: recipes.length,
          neverCooked: recipes.length,
          ratings: { love: 0, like: 0, dislike: 0, unrated: recipes.length },
        },
      },
    })
  );
  await page.route('**/api/recipes?**', (route) => {
    const url = new URL(route.request().url());
    const pageNumber = Number(url.searchParams.get('page'));
    const limit = Number(url.searchParams.get('limit'));
    if (limit === 12) pages.push(pageNumber);
    return route.fulfill({
      json: {
        updatedAt: '2026-05-04T12:00:00Z',
        recipes: recipes.slice((pageNumber - 1) * limit, pageNumber * limit),
        pagination: { page: pageNumber, limit, total: recipes.length },
      },
    });
  });
  await page.route('**/api/recipes/*', (route) => {
    const recipe = recipes.find((item) =>
      new URL(route.request().url()).pathname.endsWith(`/${item.id}`)
    );
    return recipe && route.request().method() === 'GET'
      ? route.fulfill({ json: { recipe, updatedAt: '2026-05-04T12:00:00Z' } })
      : route.fallback();
  });
  await page.route('**/api/recipes/*/hero', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#bcc9a8"/></svg>',
    })
  );
  return { recipes, pages };
}

export async function expectLastRecipeReachable(page: Page, name: string, fittingRow = true) {
  const list = page.getByTestId('browse-list-scroll-container');
  const alignLastRow = () =>
    list.evaluate(async (el, alignTop) => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const rows = el.querySelectorAll('[data-testid="browse-list-recipe-card"]');
        const lastRow = rows[rows.length - 1];
        if (!lastRow) throw new Error('Expected last recipe row');
        const rowRect = lastRow.getBoundingClientRect();
        const listRect = el.getBoundingClientRect();
        const deltaBottom = rowRect.bottom - listRect.bottom + 4;
        const deltaTop = rowRect.top - listRect.top;
        if (deltaBottom > 0) {
          el.scrollTop += deltaBottom;
        } else if (alignTop && deltaTop < 0) {
          el.scrollTop += Math.max(deltaTop - 4, deltaBottom);
        } else {
          break;
        }
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
      }
    }, fittingRow);
  await alignLastRow();
  const last = page.getByTestId('browse-list-recipe-card').last();
  const geometry = await settledListGeometry(page);
  await alignLastRow();
  const row = (await last.boundingBox())!;
  if (fittingRow) {
    expect(row.height).toBeLessThan(geometry.listHeight);
    expect(row.y).toBeGreaterThanOrEqual(geometry.listTop);
    expect(row.y + row.height).toBeLessThanOrEqual(geometry.dockTop);
  } else {
    expect(row.height, 'exercise a row taller than its scrollport').toBeGreaterThan(
      geometry.listHeight
    );
  }
  expect(geometry.gap).toBeGreaterThanOrEqual(0);
  expect(geometry.gap).toBeLessThanOrEqual(8);
  expect(geometry.rootScrollTop).toBe(0);
  await last.focus();
  for (const key of ['Enter', 'Space']) {
    if (!fittingRow) {
      await list.evaluate((el) => {
        const rows = el.querySelectorAll('[data-testid="browse-list-recipe-card"]');
        const lastRow = rows[rows.length - 1];
        const title = lastRow?.querySelector('p');
        if (!title) throw new Error('Expected last recipe row title');
        el.scrollTop +=
          title.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom + 4;
      });
      const title = (await last.locator('p').first().boundingBox())!;
      expect(title.y).toBeGreaterThanOrEqual(geometry.listTop);
      expect(title.y + title.height).toBeLessThanOrEqual(geometry.dockTop);
      const target = (await last.boundingBox())!;
      expect(
        Math.min(target.y + target.height, geometry.listBottom) -
          Math.max(target.y, geometry.listTop)
      ).toBeGreaterThanOrEqual(48);
    }
    await expect(last).toBeFocused();
    await page.keyboard.press(key);
    await expect(page.getByTestId('recipe-detail-sheet')).toContainText(name);
    await page.getByTestId('action-close-sheet').click();
    await expect(last).toBeFocused();
  }
  expect((await settledListGeometry(page)).rootScrollTop).toBe(0);
}
