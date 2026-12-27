import { test, expect } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import {
  setupCommonRoutes,
  MOCK_IDS,
  builders,
  mockSseWithConnectedSchedule,
  mockSupperServings,
} from './mock-api';

const id = MOCK_IDS.RECIPE_LASAGNA;
test.beforeEach(async ({ page }) => {
  await setupCommonRoutes(page);
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
  await page.route('**/api/recipes?**', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      json: {
        recipes: [builders.recipe({ id, name: 'Recovery pasta' })],
        updatedAt: new Date().toISOString(),
        pagination: { page: 1, limit: 20, total: 1 },
      },
    });
  });
});

test('failed cooking read is honest and Retry loads actual instructions', async ({ page }) => {
  let readFails = true;
  const schedule = builders.scheduleDays();
  for (const day of schedule.days) {
    day.plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({ id, name: 'Recovery pasta' }),
      status: 0,
    });
    day.status = 0;
    day.occurrenceId = MOCK_IDS.SUPPER_OCCURRENCE;
  }
  await mockSseWithConnectedSchedule(page, schedule as any);
  await mockSupperServings(page, () => schedule, { readFamilyCount: () => 2 });
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ json: { data: schedule } });
    }
  );
  await page.route(`**/api/recipes/${id}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill(
      readFails
        ? { status: 404, json: { message: 'Unavailable' } }
        : {
            status: 200,
            json: {
              recipe: {
                ...builders.recipe({ id, name: 'Recovery pasta' }),
                recipeInstructions: ['Actual cooking instruction'],
              },
              updatedAt: new Date().toISOString(),
            },
          }
    );
  });
  await page.goto('/home');
  await page.getByTestId('cook-mode-btn').click();
  await expect(page.getByTestId('cooks-mode-no-steps')).toContainText(
    'Could not load cooking instructions.'
  );
  await expect(page.getByRole('button', { name: 'Mark recipe as cooked' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'All steps', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Step by step', exact: true })).toBeVisible();
  readFails = false;
  await page.getByTestId('cooks-mode-content-retry').click();
  await page.getByTestId('cooks-mode-step-next').click();
  await expect(page.getByTestId('cooks-mode-instructions')).toContainText(
    'Actual cooking instruction'
  );
});

test('missing steps reuse the report form to launch reimport and Retry reads recovered content', async ({
  page,
}) => {
  let recovered = false;
  const recipe = () => ({
    ...builders.recipe({
      id,
      name: 'Recovery pasta',
      canReimport: true,
      sourceType: 'url',
      sourceUrl: 'https://example.com/pasta',
    }),
    recipeInstructions: recovered ? ['Recovered cooking instruction'] : [],
  });
  await page.route(`**/api/recipes/${id}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      json: { recipe: recipe(), updatedAt: new Date().toISOString() },
    });
  });
  let importReportBody: unknown = null;
  await page.route(`**/api/recipes/${id}/import-report`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    importReportBody = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      json: {
        recipe: {
          ...recipe(),
          importIssue: {
            reasons: ['steps'],
            note: 'Missing cooking steps',
            status: 'reported',
            isReimporting: true,
          },
        },
        reimportStarted: true,
        reimportLaunchFailed: false,
        importId: MOCK_IDS.PHOTO_NEW,
      },
    });
  });
  await page.goto('/browse-all-stack');
  await page.getByTestId('stack-card-front').click();
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooks-mode-no-steps')).toContainText(
    'Cooking instructions are not available'
  );
  await expect(page.getByTestId('cooks-mode-overlay')).toHaveCSS('opacity', '1');
  await page.getByRole('button', { name: 'Recipe details', exact: true }).click();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(2);
  await expect(page.getByTestId('action-view-original').last()).toBeVisible();
  await page.getByTestId('action-close-sheet').last().click();
  await page.getByRole('button', { name: 'Report steps', exact: true }).click();
  await page.getByTestId('import-issue-note-disclosure').click();
  await page.getByTestId('import-issue-note').fill('Missing cooking steps');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect
    .poll(() => importReportBody)
    .toEqual({
      reasons: ['steps'],
      note: 'Missing cooking steps',
    });
  await expect(
    page.getByRole('status').filter({ hasText: 'Reimporting in background' })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark recipe as cooked' })).toBeEnabled();
  recovered = true;
  await page.getByTestId('cooks-mode-content-retry').click();
  await page.getByTestId('cooks-mode-step-next').click();
  await expect(page.getByTestId('cooks-mode-instructions')).toContainText(
    'Recovered cooking instruction'
  );
});

test('detail opened from cook mode stacks the hero photo viewer and back closes one level at a time', async ({
  page,
}) => {
  await page.route(`**/api/recipes/${id}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      json: {
        recipe: {
          ...builders.recipe({ id, name: 'Recovery pasta' }),
          imageUrl: `/api/recipes/${id}/hero`,
          recipeInstructions: [],
        },
        updatedAt: new Date().toISOString(),
      },
    });
  });
  await page.goto('/browse-all-stack');
  await page.getByTestId('stack-card-front').click();
  await page.getByTestId('action-cooks-mode').click();
  await expect(page.getByTestId('cooks-mode-no-steps')).toBeVisible();
  await expect(page.getByTestId('cooks-mode-overlay')).toHaveCSS('opacity', '1');
  await page.getByRole('button', { name: 'Recipe details', exact: true }).click();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(2);

  await page
    .getByTestId('recipe-detail-sheet')
    .last()
    .getByTestId('detail-hero-photo-open')
    .click();
  const viewer = page.getByTestId('hero-photo-viewer');
  await expect(viewer).toBeVisible();

  await page.goBack();
  await expect(viewer).toHaveCount(0);
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(2);
  await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();

  await page.goBack();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(1);
  await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
});
