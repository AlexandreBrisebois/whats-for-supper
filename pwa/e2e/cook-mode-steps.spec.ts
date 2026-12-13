import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { setMemberCookie } from './helpers/auth';
import { MOCK_IDS, builders, setupCommonRoutes, currentMonday, toDateStr } from './mock-api';
import { asCurrentRecipe } from './current-recipe';
import { applyStructuredEditorPatch } from './mock-api/recipes/structured-editor';
import { cookingProjection } from './mock-api/cooking-step-projection';
import { cookingStepRecipe } from './cooking-step-fixture';
import { REALISTIC_RECIPES } from '../src/testing/realistic-recipes';
import path from 'node:path';

function buildSpaghettiSchedule() {
  const monday = currentMonday();
  const todayStr = toDateStr(monday);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    const dateStr = toDateStr(d);
    const recipe =
      dateStr === todayStr
        ? builders.scheduleRecipe({
            id: MOCK_IDS.RECIPE_SPAGHETTI,
            name: 'Spaghetti with Toasted Garlic Bread',
          })
        : null;
    return {
      day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
      date: dateStr,
      plan: builders.supperPlan({ recipe, status: 0 }),
      status: 0,
      occurrenceId: dateStr === todayStr ? MOCK_IDS.SUPPER_OCCURRENCE : null,
    };
  });
  return {
    data: {
      weekOffset: 0,
      calendar: builders.deploymentCalendar() as any,
      weekStartDate: '2026-05-04' as any,
      locked: false,
      status: 0,
      days,
    },
  };
}

async function originalProjection(page: import('@playwright/test').Page, recipe: any) {
  await page.route('**/api/recipes/*/ingredient-projection*', async (route) => {
    const url = new URL(route.request().url());
    const assigned = url.searchParams.get('context') === 'assigned';
    if (assigned && url.searchParams.get('occurrenceId') !== MOCK_IDS.SUPPER_OCCURRENCE)
      return route.fulfill({ status: 409, json: { message: 'That supper plan changed.' } });
    return route.fulfill({
      json: {
        recipeId: recipe.id,
        supperDate: url.searchParams.get('supperDate'),
        context: assigned ? 'assigned' : 'proposed',
        occurrenceId: assigned ? MOCK_IDS.SUPPER_OCCURRENCE : null,
        baseServings: recipe.servings ?? null,
        targetServings: null,
        factor: null,
        servingVersion: 'unset',
        preparationPlanToken: assigned ? `v1.${'A'.repeat(43)}` : null,
        preparationServingVersion: assigned ? 'A'.repeat(64) : null,
        preparation: null,
        version: JSON.stringify([recipe.id, recipe.ingredients]),
        editable: true,
        status: 'original',
        contentRevision: recipe.contentRevision ?? null,
        instructionProjection: cookingProjection(recipe, null),
        lines: (recipe.ingredients ?? []).map((text: string) => ({
          originalText: text,
          name: text,
          quantity: null,
          unitText: null,
          status: 'unquantified',
          issues: [],
        })),
      },
    });
  });
}

async function collapseDevelopmentBadge(page: import('@playwright/test').Page) {
  const devBadge = page.getByRole('button', { name: 'Collapse issues badge' });
  if (await devBadge.isVisible()) await devBadge.click();
}

test.describe('Cook Mode — HowToSection[] steps display', () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-05-04T12:00:00Z'));

    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);

    await setupCommonRoutes(page);
    await originalProjection(page, REALISTIC_RECIPES[MOCK_IDS.RECIPE_SPAGHETTI]);

    const spaghettiRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_SPAGHETTI,
      name: 'Spaghetti with Toasted Garlic Bread',
    });
    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      const connected = `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule: { weekOffset: 0, calendar: builders.deploymentCalendar() as any, weekStartDate: '2026-05-04' as any, locked: false, status: 0, days: buildSpaghettiSchedule().data.days } })}\n\n`;
      const slotUpdated = `event: slot_updated\ndata: ${JSON.stringify({ type: 'slot_updated', date: '2026-05-04', plan: builders.supperPlan({ recipe: spaghettiRecipe, status: 0 }), status: 0, occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE })}\n\n`;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body: connected + slotUpdated,
      });
    });

    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: REALISTIC_RECIPES[MOCK_IDS.RECIPE_SPAGHETTI] }),
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { message: 'ok' } }),
        });
      }
    });
  });

  async function openOriginalCooking(page: import('@playwright/test').Page) {
    const recipe: any = asCurrentRecipe({
      ...REALISTIC_RECIPES[MOCK_IDS.RECIPE_SPAGHETTI],
      sourceType: 'photos',
      sourceUrl: null,
      imageCount: 3,
      finishedDishIndex: 1,
      recipeInstructions: Array.from({ length: 6 }, (_, index) => ({
        '@type': 'HowToStep',
        name: `Step ${index + 1}`,
        text: 'Stir gently and keep an eye on the pan. '.repeat(12),
      })),
    });
    await originalProjection(page, recipe);
    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { recipe } });
      if (route.request().method() === 'PATCH') {
        const saved = applyStructuredEditorPatch(recipe, route.request().postDataJSON());
        if (saved.status !== 200) return route.fulfill(saved);
        Object.assign(recipe, saved.body.recipe);
        recipe.recipeInstructions = recipe.instructionSections[0].steps.map(
          (step: { text: string }) => ({ '@type': 'HowToStep', text: step.text })
        );
        return route.fulfill({ json: { recipe } });
      }
      return route.fallback();
    });
    await page.route('**/api/recipes/*/original/*', (route) =>
      route.fulfill({
        path: path.resolve('e2e/fixtures', 'cookbook-light.jpg'),
        contentType: 'image/jpeg',
      })
    );
    await page.route('**/api/recipes/*/hero', (route) =>
      route.fulfill({
        path: path.resolve('e2e/fixtures', 'cookbook-light.jpg'),
        contentType: 'image/jpeg',
      })
    );
    await page.goto('/home');
    await page.getByTestId('cook-mode-btn').click();
    await expect(page.getByTestId('cooks-mode-original')).toBeVisible();
    await collapseDevelopmentBadge(page);
    await expect(page.getByTestId('cooks-mode-overlay')).toHaveCSS('opacity', '1');
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  }

  test('focused step Edit retains a failed draft, permits cancel, and saves a retry', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openOriginalCooking(page);
    await page.getByTestId('cooking-view-step-by-step').click();
    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooking-reading-context')).toBeHidden();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuemax', '6');

    let failNextPatch = true;
    let savedBody: Record<string, unknown> | null = null;
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_SPAGHETTI}`, async (route) => {
      if (route.request().method() === 'PATCH') {
        if (failNextPatch) {
          failNextPatch = false;
          return route.fulfill({ status: 500, json: { error: 'Could not save instruction' } });
        }
        savedBody = route.request().postDataJSON();
      }
      return route.fallback();
    });

    const edit = page.getByTestId('cooks-mode-edit-step');
    await expect(
      page
        .getByTestId('cooks-mode-header-controls')
        .getByRole('button', { name: 'Edit step', exact: true })
    ).toBeVisible();
    await edit.click();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    await expect(edit).toHaveCount(0);
    const crowding = [
      'cooks-mode-photo',
      'cooks-mode-recipe-name',
      'cooks-mode-header-controls',
      'close-cooks-mode',
      'cooks-mode-controls',
      'cooks-mode-original',
    ];
    for (const id of crowding) await expect(page.getByTestId(id)).toBeHidden();
    await page.setViewportSize({ width: 820, height: 1180 });
    for (const id of crowding) await expect(page.getByTestId(id)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('textbox').fill('Retained failed draft');
    const failure = page.waitForResponse(
      (response) => response.request().method() === 'PATCH' && response.status() === 500
    );
    await page.getByTestId('cooks-mode-save-edit').click();
    await failure;
    await expect(page.getByRole('textbox')).toHaveValue('Retained failed draft');
    await expect(edit).toHaveCount(0);
    await expect(page.getByTestId('cooks-mode-original')).toBeEnabled();
    await expect(page.getByTestId('cooking-view-all-steps')).toBeDisabled();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');

    await page.getByTestId('cooks-mode-cancel-edit').click();
    await expect(page.getByTestId('cooks-mode-step-text')).not.toContainText(
      'Retained failed draft'
    );
    await edit.click();
    await page.getByRole('textbox').fill('Saved retry instruction');
    await page.getByTestId('cooks-mode-save-edit').click();
    await expect(page.getByTestId('cooks-mode-step-text')).toContainText('Saved retry instruction');
    expect(Object.keys(savedBody!).sort()).toEqual([
      'expectedContentRevision',
      'instructionSections',
    ]);
    const [section] = savedBody!.instructionSections as Array<{ steps: Array<{ text: string }> }>;
    expect(section?.steps[0]?.text).toBe('Saved retry instruction');
    expect(section?.steps).toHaveLength(6);
  });

  test('Original photo contains focus and returns the exact cooking draft and reading offset', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await openOriginalCooking(page);
    await page.getByTestId('ingredient-toggle').first().click();
    await page.getByTestId('cooks-mode-step-next').click();
    const surface = page.getByTestId('cooks-mode-instructions');
    await surface.evaluate((element) => {
      element.scrollTop = 300;
      element.dispatchEvent(new Event('scroll'));
    });
    await page.getByTestId('single-page-edit-step-2').click();
    await page.getByRole('textbox').fill('Unsaved cooking correction');
    const before = await surface.evaluate((element) => element.scrollTop);
    const bookmark = await page.getByRole('progressbar').getAttribute('aria-valuenow');
    const original = page.getByTestId('cooks-mode-original');
    await original.click();
    const viewer = page.getByRole('dialog');
    await expect(viewer).toBeVisible();
    await expect(page.getByTestId('cooks-mode-overlay')).toHaveAttribute('inert', '');
    await expect(viewer.getByRole('img')).toHaveAttribute('src', /original\/1$/);
    await expect(page.getByTestId('action-close-viewer')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(viewer.locator('button:visible').last()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('action-close-viewer')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(original).toBeFocused();
    await expect(page.getByRole('textbox')).toHaveValue('Unsaved cooking correction');
    await expect.poll(() => surface.evaluate((element) => element.scrollTop)).toBe(before);
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', bookmark!);
  });

  test('changes and remembers the selected member cooking view without a preview flag', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/home');
    await page.getByTestId('cook-mode-btn').click();
    await collapseDevelopmentBadge(page);

    const allStepsButton = page.getByRole('button', { name: 'All steps' });
    const stepByStepButton = page.getByRole('button', { name: 'Step by step' });
    await expect(allStepsButton).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('cooking-reading-context')).toBeHidden();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('all-steps-recipe-list')).toBeVisible();
    await expect(page.getByText('Remembered for Alex')).toHaveCount(0);

    const save = page.waitForRequest(
      (request) =>
        request.method() === 'PUT' &&
        request.url().includes('/api/family/') &&
        request.url().endsWith('/preferences')
    );
    await stepByStepButton.click();
    expect((await save).postDataJSON()).toEqual({ cookingViewMode: 'step-by-step' });
    await expect(stepByStepButton).toHaveAttribute('aria-pressed', 'true');
    await expect(allStepsButton).toHaveAttribute('aria-pressed', 'false');
    await expect(stepByStepButton).toBeFocused();

    await page.getByTestId('close-cooks-mode').click();
    await page.getByTestId('cook-mode-btn').click();
    await collapseDevelopmentBadge(page);
    await expect(page.getByRole('button', { name: 'Step by step' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  test('single-page reading position and compact headings persist across reopen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        json: {
          recipe: {
            ...REALISTIC_RECIPES[MOCK_IDS.RECIPE_SPAGHETTI],
            recipeInstructions: Array.from({ length: 6 }, (_, index) => ({
              '@type': 'HowToStep',
              name: index === 1 ? 'Cook the pasta' : `Step ${index + 1}`,
              text: 'Stir gently and keep an eye on the pan. '.repeat(8) + '\n\nServe when ready.',
            })),
          },
        },
      });
    });
    await page.goto('/home');
    await page.getByTestId('cook-mode-btn').click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    await collapseDevelopmentBadge(page);
    const ingredient = page.getByTestId('ingredient-toggle').first();
    await ingredient.click();
    await page.getByTestId('cooks-mode-step-next').click();

    const list = page.getByTestId('all-steps-recipe-list');
    await expect(list).toBeVisible();
    await expect(page.getByRole('heading', { name: /^Step \d+$/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Cooking steps' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Cook the pasta' })).toHaveCount(1);
    await expect(page.getByTestId('single-page-step-body-1').locator('p')).toHaveCount(2);

    const completion = page.getByTestId('cooks-mode-step-next');
    await expect(completion).toHaveText('Cooked');
    await expect(completion).toHaveAccessibleName('Mark recipe as cooked');

    const scroll = page.getByTestId('cooks-mode-instructions');
    await scroll.evaluate((surface) => {
      const row = surface.querySelector<HTMLElement>('[data-cooking-step="3"]')!;
      surface.scrollTop +=
        row.getBoundingClientRect().top - surface.getBoundingClientRect().top - 16;
    });
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    const readingOffset = await scroll.evaluate((surface) => surface.scrollTop);
    await page.getByTestId('cooks-mode-ingredients-peek').click();
    const peekSheet = page.getByTestId('cooks-mode-ingredients-sheet');
    await expect(peekSheet).toBeVisible();
    await expect(peekSheet.getByTestId('ingredient-toggle').first()).toHaveAttribute(
      'aria-checked',
      'true'
    );
    await page.keyboard.press('Escape');
    await expect(peekSheet).toHaveCount(0);
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    await expect.poll(() => scroll.evaluate((surface) => surface.scrollTop)).toBe(readingOffset);

    await page.getByTestId('close-cooks-mode').click();
    await page.getByTestId('cook-mode-btn').click();
    await collapseDevelopmentBadge(page);
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '3');
    await page.getByTestId('cooks-mode-ingredients-peek').click();
    await expect(
      page.getByTestId('cooks-mode-ingredients-sheet').getByTestId('ingredient-toggle').first()
    ).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => {
        const offset = await scroll.evaluate((surface) => {
          const row = surface.querySelector<HTMLElement>('[data-cooking-step="3"]')!;
          return Math.round(row.getBoundingClientRect().top - surface.getBoundingClientRect().top);
        });
        return offset >= 12 && offset <= 20;
      })
      .toBe(true);

    await scroll.evaluate((surface) => {
      surface.scrollTop = surface.scrollHeight;
    });
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '6');
    await expect(page.getByTestId('cooks-mode-celebration')).toHaveCount(0);
    await scroll.evaluate((surface) => {
      surface.scrollTop = 0;
    });
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  });
});

test.describe('Cook Mode — Completion & Portion Projection', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL!, httpOnly: true },
      ]);
  });

  test('Completing Cook Mode marks meal as cooked and persists across reload', async ({ page }) => {
    await setupCommonRoutes(page);
    const monday = currentMonday();
    const today = toDateStr(monday);
    await page.goto('/welcome');
    const captured = await page.evaluate(
      async ({ recipeId, today }) => {
        const assigned = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId }),
        });
        if (!assigned.ok) throw new Error('Could not seed supper occurrence');
        const schedule = (await (await fetch('/api/schedule?weekOffset=0')).json()).data;
        return schedule.days.find((day: { date: string }) => day.date === today);
      },
      { recipeId: MOCK_IDS.RECIPE_LASAGNA, today }
    );
    expect(captured.occurrenceId).toBeTruthy();

    const preparations: Record<string, unknown>[] = [];
    let cookedReconnects = 0;
    page.on('request', (request) => {
      const reqPath = new URL(request.url()).pathname;
      if (request.method() === 'POST' && reqPath === `/api/schedule/day/${today}/prepare`)
        preparations.push(request.postDataJSON());
      if (reqPath === '/api/stream' && preparations.length) cookedReconnects++;
    });

    await page.goto('/home');
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('cook-mode-btn').click();

    const nextBtn = page.getByTestId('cooks-mode-step-next');
    await expect(nextBtn).toBeVisible({ timeout: 15_000 });

    for (let i = 0; i < 5; i++) {
      if ((await nextBtn.getAttribute('aria-label')) === 'Mark recipe as cooked') break;
      await nextBtn.click();
    }

    await expect(nextBtn).toHaveText('Cooked');
    await expect(nextBtn).toHaveAccessibleName('Mark recipe as cooked');
    await nextBtn.click();

    await expect.poll(() => preparations.length).toBe(1);
    expect(preparations[0]).toMatchObject({
      expectedOccurrenceId: captured.occurrenceId,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    const cookedCard = page.getByTestId('cooked-success-card');
    await expect(cookedCard).toBeVisible();
    await expect(page.getByTestId('preparation-status')).toHaveCount(0);
    await expect.poll(() => cookedReconnects, { timeout: 10_000 }).toBeGreaterThan(0);
    await page.reload();
    await expect(cookedCard).toBeVisible();
    await expect(page.getByTestId('preparation-status')).toHaveCount(0);

    const persisted = await page.evaluate(
      async () => (await (await fetch('/api/schedule?weekOffset=0')).json()).data.days[0]
    );
    expect(persisted.status).toBe(2);
    expect(persisted.occurrenceId).toBe(captured.occurrenceId);
    expect(persisted.plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(persisted.preparation.preparedOn).toBe(today);

    await page.getByTestId('cooked-success-dismiss').click();
    const compactBadge = page.getByTestId('cooked-compact-badge');
    await expect(compactBadge).toBeVisible();
    await compactBadge.click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Mark recipe as cooked', exact: true })
    ).toHaveCount(0);
    await page.getByTestId('close-cooks-mode').click();
    await expect(compactBadge).toBeVisible();
    expect(preparations).toHaveLength(1);
    await expect(page).toHaveURL(/\/home$/);
  });

  test('Home expanded assigned ingredients and captured Cook share six portions without writes', async ({
    page,
  }) => {
    await setupCommonRoutes(page, builders.deploymentCalendar({ today: '2026-05-04' }), {
      supperServings: {
        knownRecipe: {
          id: MOCK_IDS.RECIPE_SPAGHETTI,
          basis: 2,
          quantity: 200,
          ingredient: 'pasta',
          unit: 'g',
        },
      },
    });
    await page.goto('/onboarding');
    await page.evaluate(
      async ({ id }) => {
        const state = (
          await (
            await fetch('/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-05-04')
          ).json()
        ).data;
        const defaults = await fetch('/api/schedule/servings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            expectedVersion: state.version,
            weekOffset: 0,
            referenceWeekStartDate: '2026-05-04',
            defaultServings: 6,
            days: [],
          }),
        });
        if (!defaults.ok) throw new Error('Could not configure fixture portions');
        const assignment = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: id }),
        });
        if (!assignment.ok) throw new Error('Could not seed captured supper');
      },
      { id: MOCK_IDS.RECIPE_SPAGHETTI }
    );
    const snapshot = () =>
      page.evaluate(async () => ({
        schedule: await (
          await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')
        ).json(),
        portions: await (
          await fetch('/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-05-04')
        ).json(),
      }));
    const before = await snapshot();
    const writes: string[] = [];
    const reads: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (!['GET', 'HEAD'].includes(request.method()) && url.pathname.startsWith('/api/'))
        writes.push(request.method() + ' ' + url.pathname);
      if (url.pathname.endsWith('/ingredient-projection')) reads.push(url.search);
    });
    await page.goto('/home');
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
    await page.getByTestId('tonight-ingredients-toggle').click();
    await expect(page.getByTestId('tonight-menu-card')).toContainText('600 g pasta');
    await expect(page.getByTestId('ingredients-info-title')).toContainText('6 portions');
    await page.getByTestId('cook-mode-btn').click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-overlay')).toContainText('600 g pasta');
    expect(reads.length).toBeGreaterThanOrEqual(2);
    expect(new Set(reads).size).toBe(1);
    expect(writes).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  test('Cook Mode renders API instructionProjection text and opens inline Edit with originalText', async ({
    page,
  }) => {
    const recipe: any = cookingStepRecipe();
    await setupCommonRoutes(page, undefined, {
      structuredEditor: recipe,
      supperServings: {
        knownRecipe: { id: recipe.id, basis: 4, quantity: 200, ingredient: 'pasta', unit: 'g' },
      },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/recipes?open=${recipe.id}`);
    await expect(page.getByTestId('recipe-detail-name')).toHaveText('Bound pasta');
    const seeded = await page.evaluate(async (id) => {
      const assigned = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: id }),
      });
      const state = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
      const saved = await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekOffset: 0,
          referenceWeekStartDate: '2026-05-04',
          expectedVersion: state.version,
          defaultServings: 8,
          days: [],
        }),
      });
      return [assigned.status, saved.status];
    }, recipe.id);
    expect(seeded).toEqual([200, 200]);

    await page.goto('/planner');
    await page.getByTestId('day-card-0').getByTestId('edit-recipe-button').click();
    await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('400 g pasta');
    await page.getByTestId('action-cooks-mode').click();
    await expect(page.getByTestId('ingredient-toggle')).toContainText('400 g pasta');
    await page.getByTestId('cooking-view-step-by-step').click();
    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooks-mode-instructions')).toContainText(
      'Add 400 g pasta; cook 20 minutes at 180 °C.'
    );
    await page.getByTestId('cooks-mode-edit-step').click();
    await expect(page.getByRole('textbox')).toHaveValue(
      'Add 200 g pasta; cook 20 minutes at 180 °C.'
    );
  });

  test('renders iPad Open Cookbook Spread with scaled/unscaled spans and 320px EN/FR peek sheet with AA/AAA visual a11y', async ({
    page,
  }) => {
    const recipe: any = cookingStepRecipe();
    await setupCommonRoutes(page, undefined, {
      structuredEditor: recipe,
      supperServings: {
        knownRecipe: { id: recipe.id, basis: 4, quantity: 200, ingredient: 'pasta', unit: 'g' },
      },
    });

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`/recipes?open=${recipe.id}`);
    await page.evaluate(async (id) => {
      await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: id }),
      });
      const state = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
      await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekOffset: 0,
          referenceWeekStartDate: '2026-05-04',
          expectedVersion: state.version,
          defaultServings: 8,
          days: [],
        }),
      });
    }, recipe.id);

    await page.goto('/planner');
    await page.getByTestId('day-card-0').getByTestId('edit-recipe-button').click();
    await page.getByTestId('action-cooks-mode').click();
    await collapseDevelopmentBadge(page);

    await expect(page.getByTestId('cooks-mode-spread-ingredients')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-photo')).toBeVisible();
    await expect(page.getByTestId('all-steps-recipe-list')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-amounts-toggle')).toHaveCount(1);

    const scaledSpan = page
      .getByTestId('single-page-step-body-1')
      .locator('[data-span-kind="scaled"]');
    await expect(scaledSpan).toContainText('400 g');
    await expect(scaledSpan).toHaveClass(/text-hearth-ink/);
    await expect(scaledSpan).toHaveClass(/underline/);

    await page.getByTestId('cooks-mode-amounts-toggle').click();
    await expect(page.getByTestId('single-page-step-body-1')).toContainText('200 g');
    await expect(
      page.getByTestId('single-page-step-body-1').locator('[data-span-kind="scaled"]')
    ).toHaveCount(0);
    await page.getByTestId('cooks-mode-amounts-toggle').click();

    await page.getByTestId('cooking-view-step-by-step').click();
    await expect(page.getByTestId('cooks-mode-step-prev')).toBeDisabled();
    await page.getByTestId('close-cooks-mode').click();

    await page.setViewportSize({ width: 320, height: 568 });
    for (const locale of ['en', 'fr'] as const) {
      await page.evaluate((loc) => window.localStorage.setItem('wfs-locale', loc), locale);
      await page.reload();
      await page.getByTestId('day-card-0').getByTestId('edit-recipe-button').click();
      await page.getByTestId('action-cooks-mode').click();
      await collapseDevelopmentBadge(page);

      await page.getByTestId('cooks-mode-step-next').click();
      await expect(page.getByTestId('cooks-mode-ingredients-peek')).toBeVisible();
      for (const testId of [
        'cooks-mode-step-prev',
        'cooks-mode-ingredients-peek',
        'cooks-mode-step-next',
      ]) {
        const box = await page.getByTestId(testId).boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(48);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
      }
      const prevIconBox = await page
        .getByTestId('cooks-mode-step-prev')
        .locator('svg')
        .boundingBox();
      expect(prevIconBox?.width ?? 0).toBeGreaterThanOrEqual(16);
      expect(prevIconBox?.height ?? 0).toBeGreaterThanOrEqual(16);
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="cooks-mode-overlay"]',
        contrastLevel: 'aa',
      });
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="cooks-mode-overlay"]',
        contrastLevel: 'aaa',
      });

      await page.getByTestId('cooks-mode-ingredients-peek').click();
      const sheet = page.getByTestId('cooks-mode-ingredients-sheet');
      await expect(sheet).toBeVisible();
      const closeBtn = sheet.getByRole('button', {
        name: /^(Close|Fermer)$/,
      });
      const closeBox = await closeBtn.boundingBox();
      const firstIngredientBox = await sheet.getByTestId('ingredient-toggle').first().boundingBox();
      expect(closeBox).not.toBeNull();
      expect(firstIngredientBox).not.toBeNull();
      expect((closeBox?.y ?? 0) + (closeBox?.height ?? 0)).toBeLessThanOrEqual(
        firstIngredientBox?.y ?? 0
      );
      await closeBtn.click();
      await expect(sheet).toHaveCount(0);

      await page.getByTestId('close-cooks-mode').click();
    }
  });
});
