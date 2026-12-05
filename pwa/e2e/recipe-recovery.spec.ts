import { test, expect } from './fixtures';
import { setupCommonRoutes, MOCK_IDS, builders } from './mock-api';
import { assertCookbookVisualA11y } from './visual-a11y-contract';

const id = MOCK_IDS.RECIPE_LASAGNA;
let lostStage: 'assign' | 'defer' | 'move' | 'remove' | null = null;
let removalRefreshFails = false;
test.beforeEach(async ({ page }) => {
  lostStage = null;
  removalRefreshFails = false;
  await setupCommonRoutes(page, undefined, {
    supperServings: {
      get failRefresh() {
        return removalRefreshFails;
      },
    },
    schedulePostCommitFailure: (stage) => {
      if (stage === 'remove') return removalRefreshFails;
      if (stage !== lostStage) return false;
      lostStage = null;
      return true;
    },
    scheduleRemovalReplyLost: () => {
      if (lostStage !== 'remove') return false;
      lostStage = null;
      return true;
    },
  });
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
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
});

test('confirmed 204 removal continues replacement after grocery follow-up fails', async ({
  page,
}) => {
  await seedRecovery(page);
  removalRefreshFails = true;
  const writes: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET' && (path.endsWith('/remove') || path.endsWith('/assign')))
      writes.push(path);
  });
  const removed = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      new URL(response.url()).pathname.endsWith('/remove')
  );
  await page.getByTestId('recovery-action-drop').click();
  expect((await removed).status()).toBe(204);
  await expect(page.getByTestId('toast')).toContainText('May 13');
  await expect(page.getByTestId('recovery-retry-save')).toHaveCount(0);
  const saved = await readRecovery(page, 1);
  expect(saved.days[2].plan.dishes[0].recipe.id).toBe(id);
  expect(saved.groceryRefresh.status).toBe('failed');
  expect(writes.filter((path) => path.endsWith('/remove'))).toHaveLength(1);
  expect(writes.filter((path) => path.endsWith('/assign'))).toHaveLength(1);
});

test('detail read failure offers Retry and move failure keeps recipe visible', async ({ page }) => {
  let readFails = true;
  await page.route(`**/api/recipes/${id}`, async (route) => {
    if (route.request().method() === 'DELETE') {
      await route.fulfill({ status: 404, json: { message: 'Unavailable' } });
      return;
    }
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
              recipe: builders.recipe({ id, name: 'Recovery pasta' }),
              updatedAt: new Date().toISOString(),
            },
          }
    );
  });
  await page.goto('/browse-all-stack');
  await page.getByTestId('stack-card-front').click();
  await expect(page.getByTestId('recipe-detail-sheet').getByRole('alert')).toHaveText(
    'Could not load this recipe.'
  );
  await expect(page.getByTestId('action-close-sheet')).toBeEnabled();
  readFails = false;
  await page.getByTestId('recipe-detail-retry').click();
  await expect(page.getByTestId('recipe-detail-name')).toHaveText('Recovery pasta');
  await page.getByTestId('action-gear-menu').click();
  await page.getByTestId('action-move-to-bin').click();
  await expect(page.getByTestId('recipe-detail-sheet').getByRole('alert')).toHaveText(
    'Could not move this recipe to the Recycle Bin. Try again.'
  );
  await expect(page.getByTestId('recipe-detail-name')).toBeVisible();
});

test('bin read failure retries and failed restore preserves the entry until successful retry', async ({
  page,
}) => {
  let readFails = true;
  let restores = 0;
  await page.route('**/api/recipes/trash', async (route) => {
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
              data: {
                items: [
                  {
                    id,
                    name: 'Recovery pasta',
                    imageUrl: null,
                    deletedAt: '2026-10-20T12:00:00Z',
                    deletedBy: null,
                  },
                ],
              },
            },
          }
    );
  });
  await page.route(`**/api/recipes/${id}/restore`, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback();
      return;
    }
    restores += 1;
    await route.fulfill(
      restores === 1
        ? { status: 404, json: { message: 'Unavailable' } }
        : { status: 200, json: { data: builders.recipe({ id }) } }
    );
  });
  await page.goto('/browse-all-stack');
  await page.getByTestId('recycle-bin-entry').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not' })).toHaveText(
    'Could not load the Recycle Bin.'
  );
  await expect(page.getByTestId('trash-empty-state')).not.toBeVisible();
  readFails = false;
  await page.getByTestId('trash-retry').click();
  await page.getByTestId(`action-restore-${id}`).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Could not' })).toHaveText(
    'Could not restore this recipe. Try again.'
  );
  await expect(page.getByTestId(`trash-item-${id}`)).toBeVisible();
  await page.getByTestId(`action-restore-${id}`).click();
  await expect(page.getByTestId('trash-empty-state')).toBeVisible();
});

test('guarded Drop preserves a concurrent changed supper and never assigns the replacement', async ({
  page,
}) => {
  await page.goto('/recipes');
  const assign = async (recipeId: string) =>
    page.evaluate(async (recipeId) => {
      const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 1, dayIndex: 2, recipeId }),
      });
      if (!response.ok) throw new Error('Could not seed supper');
    }, recipeId);
  await assign(MOCK_IDS.RECIPE_CHICKEN);
  await page.goto(`/recipes?addToDay=2&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${id}`);
  await expect(page.getByTestId('recipe-detail-name')).toBeVisible();
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('recovery-action-drop')).toBeVisible();
  await assign(MOCK_IDS.RECIPE_CARBONARA);
  let assignments = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/schedule/assign' && request.method() === 'POST')
      assignments++;
  });
  const removal = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith('/remove') &&
      response.request().method() === 'DELETE'
  );
  await page.getByTestId('recovery-action-drop').click();
  const response = await removal;
  expect(response.status()).toBe(409);
  expect(new URL(response.url()).searchParams.get('expectedPlanToken')).toMatch(
    /^v1\.[A-Za-z0-9_-]{43}$/
  );
  await expect(page.getByTestId('recovery-review-plan')).toBeVisible();
  expect(assignments).toBe(0);
  const saved = await page.evaluate(async () => {
    const response = await fetch('/api/schedule?weekOffset=1&referenceWeekStartDate=2026-05-04');
    return (await response.json()).data.days[2].plan.dishes[0].recipe.id;
  });
  expect(saved).toBe(MOCK_IDS.RECIPE_CARBONARA);
});

async function seedRecovery(page: import('@playwright/test').Page, fullFollowingWeek = false) {
  await page.goto('/recipes');
  await page.evaluate(
    async ({ original, fullFollowingWeek }) => {
      const assign = async (weekOffset: number, dayIndex: number) => {
        const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset, dayIndex, recipeId: original }),
        });
        if (!response.ok) throw new Error('Seed failed');
      };
      await assign(1, 2);
      if (fullFollowingWeek) for (let day = 0; day < 7; day++) await assign(2, day);
    },
    { original: MOCK_IDS.RECIPE_CHICKEN, fullFollowingWeek }
  );
  await page.goto(`/recipes?addToDay=2&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${id}`);
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('recovery-action-next-week')).toBeVisible();
}

async function readRecovery(page: import('@playwright/test').Page, offset: number) {
  return page.evaluate(
    async (offset) =>
      (
        await (
          await fetch(`/api/schedule?weekOffset=${offset}&referenceWeekStartDate=2026-05-04`)
        ).json()
      ).data,
    offset
  );
}

test('exact-source Next Week spills past a full following week and retains the move after a rejected save', async ({
  page,
}) => {
  await seedRecovery(page, true);
  let defers = 0;
  let assigns = 0;
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'POST' &&
      path === '/api/schedule/move' &&
      request.postDataJSON()?.intent === 'defer'
    )
      defers++;
    if (request.method() === 'POST' && path === '/api/schedule/assign') assigns++;
  });
  let reject = true;
  await page.route('**/api/schedule/assign**', async (route) => {
    if (route.request().method() === 'POST' && reject) {
      reject = false;
      await route.fulfill({ status: 400, json: { message: 'Save rejected' } });
    } else await route.fallback();
  });
  const deferred = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/schedule/move' &&
      request.postDataJSON()?.intent === 'defer'
  );
  await page.getByTestId('recovery-action-next-week').click();
  const request = await deferred;
  expect(request.postDataJSON()).toEqual({
    weekOffset: 1,
    fromIndex: 2,
    sourceDate: '2026-05-13',
    recipeId: MOCK_IDS.RECIPE_CHICKEN,
    intent: 'defer',
    targetWeekOffset: 2,
  });
  await expect(page.getByTestId('recovery-retry-save')).toBeVisible();
  await expect(page.getByTestId('replacement-recovery')).toContainText('May 25');
  await page.getByTestId('recovery-retry-save').click();
  await expect(page.getByTestId('planner-planning-confirmation')).toContainText(
    'following week was full'
  );
  await expect(page.getByTestId('planner-planning-confirmation')).toContainText('May 25');
  expect(defers).toBe(1);
  expect(assigns).toBe(2);
  expect((await readRecovery(page, 1)).days[2].plan.dishes[0].recipe.id).toBe(id);
  expect((await readRecovery(page, 3)).days[0].plan.dishes[0].recipe.id).toBe(
    MOCK_IDS.RECIPE_CHICKEN
  );
  expect(
    (await readRecovery(page, 2)).days.every(
      (day: any) => day.plan?.dishes?.[0]?.recipe?.id === MOCK_IDS.RECIPE_CHICKEN
    )
  ).toBe(true);
});

for (const stage of ['remove', 'assign', 'defer', 'move'] as const) {
  test(`lost ${stage} reply is reconciled without replaying a completed stage`, async ({
    page,
  }) => {
    await seedRecovery(page);
    const writes: string[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (request.method() !== 'GET' && /schedule\/(assign|defer|move|day\/.+\/remove)$/.test(path))
        writes.push(path);
    });
    lostStage = stage;
    await page
      .getByTestId(
        stage === 'defer'
          ? 'recovery-action-next-week'
          : stage === 'move'
            ? 'recovery-action-tomorrow'
            : 'recovery-action-drop'
      )
      .click();
    if (stage === 'remove') {
      await expect(page.getByTestId('recovery-retry-save')).toBeVisible();
      await page.getByTestId('recovery-retry-save').click();
    }
    if (stage === 'move' || stage === 'defer') {
      await expect(page.getByTestId('recovery-retry-check')).toBeVisible();
      await page.getByTestId('recovery-retry-check').click();
      await expect(page.getByTestId('replacement-feedback')).toContainText(
        'original meal could not be confirmed'
      );
      expect(writes.filter((path) => path === '/api/schedule/assign')).toHaveLength(0);
      await page.getByTestId('recovery-review-plan').click();
      await expect(page.getByTestId('replacement-feedback')).toContainText('unconfirmed');
      await page.getByTestId('recovery-abandon').click();
      await expect(page).toHaveURL(/planner/);
      const destination = await readRecovery(page, stage === 'move' ? 1 : 2);
      expect(destination.days[stage === 'move' ? 3 : 0].plan.dishes[0].recipe.id).toBe(
        MOCK_IDS.RECIPE_CHICKEN
      );
    } else {
      await expect(page.getByTestId('toast')).toContainText('May 13');
      expect((await readRecovery(page, 1)).days[2].plan.dishes[0].recipe.id).toBe(id);
      expect(writes.filter((path) => path === '/api/schedule/assign')).toHaveLength(1);
    }
    expect(lostStage).toBeNull();
    expect(
      writes.filter((path) =>
        path.endsWith(stage === 'assign' ? '/assign' : stage === 'remove' ? '/remove' : '/move')
      )
    ).toHaveLength(1);
  });
}

test('Home Drop protects the opening snapshot when the same original becomes Cooked', async ({
  page,
}) => {
  await page.route('**/api/schedule/fill-the-gap**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      json: { data: [builders.scheduleRecipe({ id, name: 'Recovery pasta' })] },
    });
  });
  await page.goto('/recipes');
  await page.evaluate(async (recipeId) => {
    const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId }),
    });
    if (!response.ok) throw new Error('Seed failed');
  }, MOCK_IDS.RECIPE_CHICKEN);
  await page.goto('/home');
  await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
  await page.getByTestId('tonight-menu-card').click();
  await page.getByTestId('skip-tonight-btn').dispatchEvent('click');
  await page.getByTestId('recovery-action-pick-else').click();
  await page.getByTestId('quick-find-select').click();
  await expect(page.getByTestId('recovery-action-drop')).toBeVisible();
  await page.evaluate(async () => {
    const response = await fetch('/api/schedule/day/2026-05-04/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 2 }),
    });
    if (!response.ok) throw new Error('Remote completion failed');
  });
  let assigns = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/assign')
      assigns++;
  });
  const deletion = page.waitForResponse(
    (response) =>
      response.request().method() === 'DELETE' &&
      new URL(response.url()).pathname.endsWith('/remove')
  );
  await page.getByTestId('recovery-action-drop').click();
  expect((await deletion).status()).toBe(409);
  await expect(page.getByTestId('replacement-feedback')).toContainText(
    /Your plan on .* changed before anything was saved/
  );
  await expect(page.getByTestId('recovery-choose-another-day')).toBeVisible();
  await expect(page.getByTestId('recovery-review-plan')).toContainText(/Open .* in Planner/);
  expect(assigns).toBe(0);
  expect((await readRecovery(page, 0)).days[0]).toMatchObject({
    status: 2,
    plan: { kind: 'meal', dishes: [{ role: 'main', recipe: { id: MOCK_IDS.RECIPE_CHICKEN } }] },
  });
});

test('detail error and auto-reconcile conflict recovery pass Era 3 AA, AAA, and 320px/200% checks', async ({
  page,
}) => {
  let detailFails = true;
  let concurrentUpdated = false;
  let conflictNextPatch = true;
  let currentRecipe = builders.recipe({
    id,
    name: 'Recovery pasta',
    cuisineType: 'Italian',
    ingredients: ['200 g pasta'],
  });

  await page.route(`**/api/recipes/${id}`, async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      if (detailFails) {
        await route.fulfill({ status: 500, json: { message: 'Unavailable' } });
        return;
      }
      await route.fulfill({
        status: 200,
        json: { recipe: currentRecipe, updatedAt: new Date().toISOString() },
      });
      return;
    }
    if (method === 'PATCH') {
      if (conflictNextPatch) {
        conflictNextPatch = false;
        concurrentUpdated = true;
        currentRecipe = {
          ...currentRecipe,
          name: 'Concurrent saved pasta',
          cuisineType: 'French-Fusion',
        };
        await route.fulfill({ status: 409, json: { message: 'Conflict' } });
        return;
      }
      const patch = route.request().postDataJSON() as Record<string, unknown>;
      currentRecipe = { ...currentRecipe, ...patch };
      await route.fulfill({
        status: 200,
        json: { recipe: currentRecipe, updatedAt: new Date().toISOString() },
      });
      return;
    }
    await route.fallback();
  });

  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto('/browse-all-stack');
  await page.getByTestId('stack-card-front').click();
  await expect(page.getByTestId('recipe-detail-load-error')).toBeVisible();
  await expect(page.getByTestId('recipe-detail-retry')).toHaveCSS('opacity', '1');
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-detail-load-error"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-detail-load-error"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
    document.documentElement.style.fontSize = '32px';
  });
  expect(
    await page
      .getByTestId('recipe-detail-load-error')
      .evaluate((el) => el.scrollWidth <= el.clientWidth)
  ).toBe(true);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '16px';
  });

  detailFails = false;
  await page.getByTestId('recipe-detail-retry').click();
  await expect(page.getByTestId('recipe-detail-name')).toHaveText('Recovery pasta');

  await page.getByTestId('action-gear-menu').click();
  await page.getByTestId('action-edit-recipe').click();
  await page.getByTestId('recipe-edit-name-input').fill('Local draft pasta');
  await page.getByTestId('recipe-save-edits').click();

  await expect.poll(() => concurrentUpdated).toBe(true);
  const conflictsCard = page.getByTestId('recipe-reconcile-conflicts');
  await expect(conflictsCard).toBeVisible();
  await expect(conflictsCard).toContainText('Concurrent saved pasta');
  await expect(page.getByRole('button', { name: 'Check saved recipe', exact: true })).toHaveCount(
    0
  );
  await expect(page.getByRole('button', { name: 'Reconcile draft', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Apply reviewed draft', exact: true })).toHaveCount(
    0
  );
  await expect(page.getByTestId('recipe-edit-cuisine-input')).toHaveValue('French-Fusion');
  const keepDraftPill = page.getByRole('button', { name: 'Keep my draft: Name', exact: true });
  await expect(keepDraftPill).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('recipe-save-edits')).toBeEnabled();
  await expect(page.getByTestId('recipe-save-edits')).toHaveCSS('opacity', '1');

  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-reconcile-conflicts"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recipe-reconcile-conflicts"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
    document.documentElement.style.fontSize = '32px';
  });
  expect(await conflictsCard.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '16px';
  });

  await page.getByRole('button', { name: 'Use currently saved: Name', exact: true }).click();
  await expect(page.getByTestId('recipe-edit-name-input')).toHaveValue('Concurrent saved pasta');
  await keepDraftPill.click();
  await expect(page.getByTestId('recipe-edit-name-input')).toHaveValue('Local draft pasta');
  await page.getByTestId('recipe-save-edits').click();
  await expect(page.getByTestId('recipe-detail-name')).toHaveText('Local draft pasta');
  expect(currentRecipe.cuisineType).toBe('French-Fusion');
});

test('pre-commit conflict clarifies unsaved date, preserves meal via PlanningDayChooser, focuses Planner without false success, and passes AA/AAA', async ({
  page,
}) => {
  await page.goto('/recipes');
  const assign = async (recipeId: string) =>
    page.evaluate(async (recipeId) => {
      const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 1, dayIndex: 2, recipeId }),
      });
      if (!response.ok) throw new Error('Could not seed supper');
    }, recipeId);

  await assign(MOCK_IDS.RECIPE_CHICKEN);
  await page.goto(`/recipes?addToDay=2&weekOffset=1&referenceWeekStartDate=2026-05-04&open=${id}`);
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('recovery-action-drop')).toBeVisible();

  await assign(MOCK_IDS.RECIPE_CARBONARA);
  await page.getByTestId('recovery-action-drop').click();

  await expect(page.getByTestId('replacement-feedback')).toContainText(
    'Your plan on Wed, May 13 changed before anything was saved.'
  );
  await expect(page.getByTestId('recovery-dialog-panel')).toContainText('Not saved yet');
  await expect(page.getByTestId('recovery-dialog-panel')).not.toContainText('Your new meal');
  await expect(page.getByTestId('recovery-choose-another-day')).toHaveText(
    'Choose a day for this meal'
  );
  await expect(page.getByTestId('recovery-review-plan')).toHaveText('Open Wed, May 13 in Planner');

  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recovery-dialog-panel"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="recovery-dialog-panel"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });

  await page.getByTestId('recovery-choose-another-day').click();
  await expect(page.getByTestId('planning-day-chooser')).toBeVisible();
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await page.getByTestId('planning-day-4').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 15');

  // Now verify Planner conflict -> Open <Day> in Planner closes cleanly without flashing detail and focuses day-card-2
  await page.route('**/api/schedule/fill-the-gap**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      status: 200,
      json: { data: [builders.scheduleRecipe({ id, name: 'Recovery pasta' })] },
    });
  });
  await page.goto('/planner?weekOffset=1&referenceWeekStartDate=2026-05-04');
  await expect(page.getByTestId('day-card-2').getByTestId('change-recipe-button')).toBeVisible();
  await page.getByTestId('day-card-2').getByTestId('change-recipe-button').click();
  await page.getByTestId('pivot-quick-find').click();
  await page.getByTestId('quick-find-select').first().click();
  await expect(page.getByTestId('recovery-action-drop')).toBeVisible();

  await page.route('**/api/schedule/day/**/remove**', async (route) => {
    if (route.request().method() === 'DELETE') {
      await route.fulfill({ status: 409, json: { message: 'Conflict' } });
      return;
    }
    await route.fallback();
  });
  await page.getByTestId('recovery-action-drop').click();
  await expect(page.getByTestId('recovery-review-plan')).toHaveText('Open Wed, May 13 in Planner');
  await page.getByTestId('recovery-review-plan').click();

  await expect(page).toHaveURL(
    /\/planner\?dayIndex=2&weekOffset=1&referenceWeekStartDate=2026-05-04/
  );
  await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
  await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
  await expect(page.getByTestId('day-card-2')).toHaveAttribute('data-review-highlight', 'true');
  await expect(page.getByTestId('day-card-2')).toBeFocused();
});
