import { test, expect, type Page } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

async function openStack(page: Page, baseURL: string, title?: string) {
  await setupCommonRoutes(page);
  await page.route('https://images.unsplash.com/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
    })
  );
  await page.route(
    (url) => url.pathname === '/api/recipes/library-summary',
    (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          data: { total: 3, neverCooked: 3, ratings: { love: 0, like: 0, dislike: 0, unrated: 3 } },
        }),
      })
  );
  await page.route(
    (url) => url.pathname === '/api/recipes',
    (route) =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          recipes: [
            MOCK_IDS.RECIPE_LASAGNA,
            MOCK_IDS.RECIPE_CARBONARA,
            MOCK_IDS.RECIPE_CHICKEN,
          ].map((id, index) =>
            builders.recipe({
              id,
              name: title ?? `Recipe ${index + 1}`,
              description: 'A family recipe with a readable description.',
            })
          ),
          pagination: { page: 1, limit: 20, total: 3 },
          updatedAt: '2026-05-04T12:00:00Z',
        }),
      })
  );
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL, httpOnly: true },
    ]);
  await page.goto('/recipes');
  await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
  await page.getByTestId('stack-card-front').click({ trial: true });
}

test.describe('touch interruption', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  const distance = 45;
  test(`cancel after ${distance}px keeps position and the next tap works`, async ({
    page,
    baseURL,
  }) => {
    await openStack(page, baseURL!);
    const card = page.getByTestId('stack-card-front');
    const originalCard = await card.elementHandle();
    const id = await card.getAttribute('data-recipe-id');
    const position = await page.getByTestId('stack-depth-indicator').textContent();
    const box = await card.boundingBox();
    if (!box) throw new Error('Missing front card');
    const x = box.x + box.width / 2;
    const y = box.y + 80;
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y }],
    });
    for (let step = 1; step <= 10; step++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + (distance * step) / 10, y }],
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    }
    await expect
      .poll(() =>
        card.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41)
      )
      .toBeCloseTo(distance, 0);
    await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await session.detach();
    await expect
      .poll(() =>
        card.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41)
      )
      .toBeCloseTo(0, 0);
    try {
      expect(await originalCard!.evaluate((node) => node.isConnected)).toBe(true);
    } finally {
      await originalCard?.dispose();
    }
    await expect(card).toHaveAttribute('data-recipe-id', id!);
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText(position!);
    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
    await page.touchscreen.tap(x, y);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  });
});

test.describe('touch tap recovery', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('incidental motion and repeated short drags preserve detail activation', async ({
    page,
    baseURL,
  }) => {
    await openStack(page, baseURL!);
    const votes: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.endsWith('/vote')) votes.push(request.url());
    });
    const card = page.getByTestId('stack-card-front');
    const id = await card.getAttribute('data-recipe-id');
    const position = await page.getByTestId('stack-depth-indicator').textContent();
    const box = await card.boundingBox();
    if (!box) throw new Error('Missing front card');
    const x = box.x + box.width / 2;
    const y = box.y + 80;
    const session = await page.context().newCDPSession(page);
    const drag = async (distance: number) => {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y }],
      });
      for (let step = 1; step <= 6; step++) {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + (distance * step) / 6, y }],
        });
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      }
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      );
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await drag(2);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-close-sheet').click();
    for (const distance of [12, -12, 12]) {
      await drag(distance);
      await expect
        .poll(() =>
          card.evaluate((node) => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41)
        )
        .toBeCloseTo(0, 0);
      await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
    }
    await session.detach();
    await page.touchscreen.tap(x, y);
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(1);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-close-sheet').click();
    await expect(card).toHaveAttribute('data-recipe-id', id!);
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText(position!);
    expect(votes).toEqual([]);
  });
});

test.describe('short-phone scrolling remains available', () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 568 } });
  test('vertical scrolling past a long card title does not navigate or open detail', async ({
    page,
    baseURL,
  }) => {
    await openStack(page, baseURL!, 'A very long family recipe title '.repeat(16));
    const card = page.getByTestId('stack-card-front');
    const body = page.getByTestId('browse-results-region');
    await expect(body).toHaveCSS('touch-action', 'pan-y');
    expect(await body.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
    const box = await card.locator('h2').boundingBox();
    if (!box) throw new Error('Missing card body');
    const x = box.x + box.width / 2;
    const y = Math.min(box.y + box.height - 20, 500);
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 1; step <= 10; step++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y - step * 8 }],
      });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
    await expect(page.getByTestId('stack-depth-indicator')).toHaveText('1 / 3');
    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
    await page.getByTestId('stack-action-bar').scrollIntoViewIfNeeded();
    await expect(page.getByTestId('stack-action-bar')).toBeInViewport();
  });
});
