import path from 'path';
import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

const FIXTURE_IMAGE = path.join(__dirname, 'fixtures', 'test-meal.jpg');

test.describe('Capture Flow', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    const origins = [
      baseUrl,
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://pwa.wfs.localhost',
    ];

    for (const origin of origins) {
      await page
        .context()
        .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: origin }]);
    }

    await setupCommonRoutes(page);

    await page.route('**/api/recipes', async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            data: builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Captured Recipe' }),
          }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], total: 0 }),
        });
      }
    });

    await page.route('**/api/goto', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { items: [] } }),
        });
      } else {
        await route.continue();
      }
    });

    await page.route('**/api/goto/active', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      });
    });
  });

  test('user can complete the capture flow and see a success message', async ({ page }) => {
    await page.goto('/capture');

    await page.context().grantPermissions(['camera']);

    const fileInput = page.getByTestId('capture-gallery-input');

    if ((await fileInput.count()) > 0) {
      await fileInput.setInputFiles(FIXTURE_IMAGE);
    } else {
      const [fileChooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByTestId('capture-pick-gallery-btn').click(),
      ]);
      await fileChooser.setFiles(FIXTURE_IMAGE);
    }

    await expect(page.getByTestId('capture-photos-count')).toBeVisible({ timeout: 10_000 });

    const ratingButton = page.getByTestId('capture-rating-3');
    await expect(ratingButton).toBeVisible();
    await ratingButton.click();

    const notesInput = page.getByPlaceholder(/any tweaks/i);
    await notesInput.fill('Test recipe notes');

    const saveBtn = page.getByTestId('capture-save-btn');
    await expect(saveBtn).toBeEnabled();
    await saveBtn.click();

    await expect(page).toHaveURL(/\/home/, { timeout: 15_000 });
    await expect(page.getByTestId('capture-activity-bar')).toBeVisible();
  });

  test('large photo uploads show immediate upload feedback and a delayed overlay', async ({
    page,
  }) => {
    let releaseUpload!: () => void;
    const uploadHeld = new Promise<void>((resolve) => {
      releaseUpload = resolve;
    });

    await page.route('**/api/recipes', async (route) => {
      if (route.request().method() === 'POST') {
        await uploadHeld;
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({
            id: MOCK_IDS.RECIPE_LASAGNA,
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], total: 0 }),
      });
    });

    await page.goto('/capture');

    const fileInput = page.getByTestId('capture-gallery-input');
    await fileInput.setInputFiles(FIXTURE_IMAGE);

    await expect(page.getByTestId('capture-photos-count')).toBeVisible({ timeout: 10_000 });

    await page.getByTestId('capture-save-btn').click();

    await expect(page.getByTestId('capture-save-btn')).toBeDisabled();
    await expect(page.getByTestId('capture-photo-upload-helper')).toHaveCount(0);
    await expect(page.getByTestId('capture-photo-upload-overlay')).toBeVisible();
    await expect(page.getByTestId('capture-photo-upload-overlay')).toContainText(
      'Saving your photos…'
    );
    await expect(page.getByTestId('capture-upload-keep-open')).toContainText(
      'We’ll take you home as soon as they’re saved.'
    );

    releaseUpload();
    await expect(page).toHaveURL(/\/home/, { timeout: 15_000 });
    await expect(page.getByTestId('capture-activity-bar')).toBeVisible();
  });

  test('capture cancel button returns the user home', async ({ page }) => {
    await page.goto('/capture');

    await expect(page.getByTestId('capture-cancel-btn')).toBeVisible();
    await page.getByTestId('capture-cancel-btn').click();

    await expect(page).toHaveURL(/\/home/);
    await expect(
      page.getByTestId('tonight-menu-card').or(page.getByTestId('tonight-pivot-card'))
    ).toBeVisible();
  });

  test('navigating with url param allows reviewing and manual saving', async ({ page }) => {
    const testUrl = 'https://www.seriouseats.com/recipes/2012/02/the-best-lasagna-recipe.html';

    await page.goto(`/capture?url=${encodeURIComponent(testUrl)}`);

    await expect(page.getByTestId('capture-url-input')).toHaveValue(testUrl);
    await expect(page.getByTestId('capture-url-save-btn')).toBeVisible();

    await page.getByTestId('capture-rating-3').click();
    await page.getByPlaceholder(/any tweaks/i).fill('Added from Serious Eats');

    const captureRequest = page.waitForRequest(
      (req) => req.url().includes('/api/recipes/capture-url') && req.method() === 'POST'
    );

    await page.getByTestId('capture-url-save-btn').click();

    const req = await captureRequest;
    const body = req.postDataJSON();
    expect(body.url).toBe(testUrl);
    expect(body.notes).toBe('Added from Serious Eats');
    expect(body.rating).toBe(3);

    await expect(page).toHaveURL(/\/home/, { timeout: 10_000 });
    await expect(page.getByTestId('capture-activity-bar')).toBeVisible();
  });

  test('navigating with text param containing a URL should show the review form', async ({
    page,
  }) => {
    const testUrl = 'https://www.seriouseats.com/recipes/2012/02/the-best-lasagna-recipe.html';
    const sharedText = `Check out this recipe: ${testUrl}`;

    await page.goto(`/capture?text=${encodeURIComponent(sharedText)}`);

    await expect(page.getByTestId('capture-url-review-heading')).toBeVisible({ timeout: 5000 });

    const urlTextarea = page.getByPlaceholder(/paste a recipe link/i);
    await expect(urlTextarea).toHaveValue(testUrl);
  });

  test('failed URL capture shows error message', async ({ page }) => {
    const testUrl = 'https://invalid-recipe.com';

    await page.route('**/api/recipes/capture-url', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Failed to extract recipe from this domain' }),
      });
    });

    await page.goto(`/capture?url=${encodeURIComponent(testUrl)}`);

    await page.getByTestId('capture-url-save-btn').click();

    await expect(page.getByTestId('capture-url-error')).toBeVisible({ timeout: 10_000 });
  });

  test('malformed 202 with missing recipe id shows error message', async ({ page }) => {
    const testUrl = 'https://example.com/recipe';

    await page.route('**/api/recipes/capture-url', async (route) => {
      await route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: {} }),
      });
    });

    await page.goto(`/capture?url=${encodeURIComponent(testUrl)}`);

    await page.getByTestId('capture-url-save-btn').click();

    await expect(page.getByTestId('capture-url-error')).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('Capture — initial state rendering', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);

    await page.route('**/api/settings/*', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      });
    });
  });

  test('tab switcher is absent and capture controls are visible on load', async ({ page }) => {
    await page.goto('/capture');

    await expect(page.getByTestId('capture-tab-camera')).not.toBeVisible();
    await expect(page.getByTestId('capture-tab-gallery')).not.toBeVisible();
    await expect(page.getByTestId('capture-tab-describe')).not.toBeVisible();

    await expect(page.getByTestId('capture-take-photo-btn')).toBeVisible();

    await expect(page.getByTestId('capture-pick-gallery-btn')).toBeVisible();

    await expect(page.getByTestId('capture-secondary-action-describe')).toBeVisible();

    await expect(page.getByPlaceholder(/our family spaghetti/i)).not.toBeVisible();

    await expect(page.getByTestId('capture-secondary-action-link')).toBeVisible();
  });

  test('clicking the link secondary action shows the URL review form', async ({ page }) => {
    await page.goto('/capture');

    await page.getByTestId('capture-secondary-action-link').click();

    await expect(page.getByTestId('capture-url-review-heading')).toBeVisible();
    await expect(page.getByPlaceholder(/paste a recipe link/i)).toBeVisible();
    await expect(page.getByTestId('capture-url-save-btn')).toBeVisible();
  });

  test('clicking Cancel (x) from URL review form discards draft and returns home', async ({
    page,
  }) => {
    await page.goto('/capture');

    await page.route('**/api/goto', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { items: [] } }),
      });
    });

    await page.getByTestId('capture-secondary-action-link').click();
    await expect(page.getByTestId('capture-url-back-btn')).toHaveCount(0);
    await page.getByTestId('capture-cancel-btn').click();

    await expect(page).toHaveURL(/\/home/);
  });
});

test.describe('Capture — describe link interaction', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);

    await page.route('**/api/settings/*', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      });
    });
  });

  test('clicking Describe_Link reveals the form and hides the link', async ({ page }) => {
    await page.goto('/capture');

    await expect(page.getByPlaceholder(/our family spaghetti/i)).not.toBeVisible();

    await page.getByTestId('capture-secondary-action-describe').click();

    await expect(page.getByPlaceholder(/our family spaghetti/i)).toBeVisible();

    await expect(page.getByTestId('capture-secondary-action-describe')).not.toBeVisible();
  });
});

test.describe('Capture — describe form validation', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);

    await page.route('**/api/settings/*', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      });
    });
  });
});

test.describe('Capture — GOTO intent', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);

    let gotoStore = { items: [] as any[] };
    await page.route('**/api/goto', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: gotoStore }),
        });
      } else if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        gotoStore = body;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: gotoStore }),
        });
      }
    });

    await page.route('**/api/goto/active', async (route) => {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      });
    });

    await page.route('**/api/recipes/describe', async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { name?: string };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: builders.recipe({
              id: MOCK_IDS.RECIPE_GOTO_STUB,
              name: body?.name ?? 'Described Recipe',
              imageUrl: null,
            }),
          }),
        });
      } else {
        await route.continue();
      }
    });

    await page.route('**/api/recipes', async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            data: builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Captured Recipe' }),
          }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: [], total: 0 }),
        });
      }
    });
  });

  test('fresh legacy Go-To capture uses ordinary description capture without membership writes', async ({
    page,
  }) => {
    const writes: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/goto' && req.method() === 'PUT')
        writes.push(req.url());
    });
    await page.goto('/capture?intent=goto&mode=describe');
    await page.getByPlaceholder(/our family spaghetti/i).fill('Our family spaghetti');
    const described = page.waitForRequest(
      (req) => req.url().includes('/api/recipes/describe') && req.method() === 'POST'
    );
    await page.getByTestId('capture-synthesize-btn').click();
    expect((await described).postDataJSON().name).toBe('Our family spaghetti');
    await expect(page).toHaveURL(/\/home/, { timeout: 15_000 });
    expect(writes).toEqual([]);
  });

  test('legacy photo capture retains ordinary capture without automatic Go-To registration', async ({
    page,
  }) => {
    const writes: string[] = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/goto' && req.method() === 'PUT')
        writes.push(req.url());
    });
    await page.goto('/capture?intent=goto&mode=photo');
    await page
      .getByTestId('capture-gallery-input')
      .setInputFiles(path.join(__dirname, 'fixtures', 'test-meal.jpg'));
    await expect(page.getByTestId('capture-photos-count')).toBeVisible();
    await page.getByTestId('capture-save-btn').click();
    await expect(page).toHaveURL(/\/home/, { timeout: 15_000 });
    expect(writes).toEqual([]);
  });
});

test.describe('Capture Family Cookbook dual-mode visual & a11y contract', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page.context().addCookies([
      {
        name: 'x-family-member-id',
        value: MOCK_IDS.MEMBER_ALEX,
        url: baseUrl,
        httpOnly: true,
      },
    ]);
    await page.setViewportSize({ width: 390, height: 844 });
    await setupCommonRoutes(page);
  });

  for (const mode of ['standard', 'high'] as const) {
    const contrastLevel = mode === 'high' ? 'aaa' : 'aa';

    test(`capture surfaces, notifications, and overlays satisfy ${contrastLevel.toUpperCase()} contract in ${mode} mode`, async ({
      page,
    }) => {
      await page.goto('/profile');
      await expect(page.getByTestId('selected-member-name')).toHaveText('Alex');
      if (mode === 'high') {
        const save = page.waitForResponse(
          (r) =>
            r.url().endsWith(`/api/family/${MOCK_IDS.MEMBER_ALEX}/preferences`) &&
            r.request().method() === 'PUT'
        );
        await page.getByTestId('contrast-switch').click();
        await save;
      }
      await expect(page.locator('html')).toHaveAttribute('data-contrast', mode);

      await page.goto('/capture');
      await expect(page.getByTestId('capture-take-photo-btn')).toBeVisible();

      if (mode === 'high') {
        await expect(page.locator('header.glass-header')).toHaveCount(0);
        await expect(page.getByTestId('capture-cancel-btn')).toBeVisible();
      }

      await assertCookbookVisualA11y(page, { contrastLevel });

      await page.getByTestId('capture-gallery-input').setInputFiles(FIXTURE_IMAGE);
      await expect(page.getByTestId('capture-photos-count')).toBeVisible();
      await page.getByTestId('capture-rating-2').click();
      await expect(page.getByTestId('capture-rating-2')).toHaveAttribute('aria-pressed', 'true');
      await page.getByLabel(/notes/i).fill('Warm broth and fresh herbs');
      await assertCookbookVisualA11y(page, { contrastLevel });

      await page.goto('/capture');
      await page.getByTestId('capture-secondary-action-describe').click();
      await expect(page.getByTestId('capture-synthesize-btn')).toBeVisible();
      await page.getByLabel(/recipe name/i).fill('Aunt Marie Tourtiere');
      await page.getByLabel(/description/i).fill('Spiced pork pie in flaky pastry.');
      await expect(page.getByTestId('capture-synthesize-btn')).toBeEnabled();
      await expect(page.getByTestId('capture-synthesize-btn')).toHaveCSS('opacity', '1');
      await assertCookbookVisualA11y(page, { contrastLevel });
    });
  }

  test('OS prefers-contrast: more activates High Contrast AAA on Capture at 320px width without overflow', async ({
    page,
  }) => {
    await page.emulateMedia({ contrast: 'more' });
    await page.setViewportSize({ width: 320, height: 640 });

    await page.goto('/capture');
    await expect(page.getByTestId('capture-take-photo-btn')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');

    await expect(page.locator('header.glass-header')).toHaveCount(0);
    await expect(page.getByTestId('capture-cancel-btn')).toBeVisible();

    await assertCookbookVisualA11y(page, { contrastLevel: 'aaa' });

    await page.getByTestId('capture-secondary-action-describe').click();
    await expect(page.getByTestId('capture-synthesize-btn')).toBeVisible();
    await page.getByLabel(/recipe name/i).fill('Quick Pea Soup');
    await expect(page.getByTestId('capture-synthesize-btn')).toBeEnabled();
    await expect(page.getByTestId('capture-synthesize-btn')).toHaveCSS('opacity', '1');
    await assertCookbookVisualA11y(page, { contrastLevel: 'aaa' });
  });
});
