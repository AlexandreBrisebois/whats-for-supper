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
    await page.getByTestId('cooks-mode-overlay').getByTestId('ingredient-toggle').first().click();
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

  test('Hero photo opens a photo-only viewer on the phone and one tap closes it with the cook place unchanged', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openOriginalCooking(page);
    await page.getByTestId('cooks-mode-overlay').getByTestId('ingredient-toggle').first().click();
    await page.getByTestId('cooks-mode-step-next').click();
    const overlay = page.getByTestId('cooks-mode-overlay');
    const before = await overlay.innerText();
    const bookmark = await page.getByRole('progressbar').getAttribute('aria-valuenow');

    const opener = page.getByTestId('cooks-mode-photo-open');
    await expect(opener).toHaveAccessibleName('View photo');
    await opener.click();

    const viewer = page.getByTestId('hero-photo-viewer');
    await expect(viewer).toBeVisible();
    await expect(page.getByTestId('recipe-detail-sheet')).toHaveCount(0);
    await expect(overlay).toHaveAttribute('inert', '');
    const imageBox = await page.getByTestId('hero-photo-viewer-image').boundingBox();
    expect(imageBox?.x).toBe(0);
    expect(imageBox?.width).toBe(390);
    const closeBox = await page.getByTestId('hero-photo-viewer-close').boundingBox();
    expect(closeBox?.width ?? 0).toBeGreaterThanOrEqual(48);
    expect(closeBox?.height ?? 0).toBeGreaterThanOrEqual(48);
    await expect(page.getByTestId('hero-photo-viewer-close')).toBeFocused();
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="hero-photo-viewer"]',
      contrastLevel: 'aa',
    });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, {
      rootSelector: '[data-testid="hero-photo-viewer"]',
      contrastLevel: 'aaa',
    });
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
    });

    await viewer.click({ position: { x: 20, y: 400 } });
    await expect(viewer).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await overlay.innerText()).toBe(before);
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', bookmark!);

    await opener.click();
    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await expect(overlay).toBeVisible();
  });

  test('Hero photo on the iPad card caps at 640 CSS px with rounded corners', async ({ page }) => {
    await page.setViewportSize({ width: 1180, height: 820 });
    await openOriginalCooking(page);

    await page.getByTestId('cooks-mode-photo-open').click();

    await expect(page.getByTestId('hero-photo-viewer')).toBeVisible();
    const imageBox = await page.getByTestId('hero-photo-viewer-image').boundingBox();
    expect(imageBox?.width).toBe(640);
    expect(imageBox?.height).toBe(640);
    expect(imageBox?.x).toBe((1180 - 640) / 2);
    await expect(page.getByTestId('hero-photo-viewer-image')).toHaveCSS('border-radius', '16px');
    const closeBox = await page.getByTestId('hero-photo-viewer-close').boundingBox();
    expect(closeBox!.x + closeBox!.width).toBeGreaterThan(1180 - 20);
    expect(closeBox!.y).toBeLessThan(20);
    await page.getByTestId('hero-photo-viewer-close').click();
    await expect(page.getByTestId('hero-photo-viewer')).toHaveCount(0);
  });

  for (const [locale, label] of [
    ['en', 'View photo'],
    ['fr', 'Voir la photo'],
  ] as const) {
    test.describe(`Hero photo button at 320 px (${locale})`, () => {
      test.use({ appLocale: locale });

      test('stays at least 48 px and does not block header controls', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await page.route('**/api/family', async (route) => {
          if (route.request().method() !== 'GET') return route.fallback();
          await route.fulfill({
            json: {
              data: [
                builders.familyMember({ name: 'Alex', preferredLanguage: locale }),
                builders.familyMember({
                  id: MOCK_IDS.MEMBER_JORDAN,
                  name: 'Jordan',
                  preferredLanguage: locale,
                }),
              ],
            },
          });
        });
        await openOriginalCooking(page);
        const opener = page.getByTestId('cooks-mode-photo-open');
        await expect(opener).toHaveAccessibleName(label);
        const box = await opener.boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(48);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
        await page.getByTestId('cooks-mode-original').click();
        await expect(page.getByTestId('hero-photo-viewer')).toHaveCount(0);
      });
    });
  }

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
    const ingredient = page
      .getByTestId('cooks-mode-overlay')
      .getByTestId('ingredient-toggle')
      .first();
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
      if (
        !['GET', 'HEAD'].includes(request.method()) &&
        url.pathname.startsWith('/api/') &&
        url.pathname !== '/api/recipes/search'
      )
        writes.push(request.method() + ' ' + url.pathname);
      if (url.pathname.endsWith('/ingredient-projection')) reads.push(url.search);
    });
    await page.setViewportSize({ width: 390, height: 844 });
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
    await expect(
      page.getByTestId('cooks-mode-overlay').getByTestId('ingredient-toggle')
    ).toContainText('400 g pasta');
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
    await expect(page.getByTestId('cooks-mode-overlay')).toBeHidden();
    await expect(page.getByTestId('action-cooks-mode')).toBeVisible();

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
      await expect(page.getByTestId('cooks-mode-overlay')).toBeHidden();
      await expect(page.getByTestId('action-cooks-mode')).toBeVisible();
    }
  });

  test('renders v3 step cues, Gate-3 marginalia, 320px 7-8 row step-grouped alphabetical ingredients, Detail parity, mid-scroll pin, AA/AAA contrast, and 320px EN/FR 200% zoom reflow', async ({
    page,
  }) => {
    const lineIds = [
      MOCK_IDS.GROCERY_ROW_01,
      MOCK_IDS.GROCERY_ROW_02,
      MOCK_IDS.GROCERY_ROW_03,
      MOCK_IDS.GROCERY_ROW_04,
      MOCK_IDS.GROCERY_ROW_05,
      MOCK_IDS.GROCERY_ROW_06,
      MOCK_IDS.GROCERY_ROW_07,
      MOCK_IDS.GROCERY_ROW_08,
    ] as const;
    const makeLine = (
      id: string,
      amountText: string,
      n: string,
      unit: string | null,
      description: string,
      shoppingName: string
    ) => ({
      id,
      description,
      amount: { kind: 'scalar', value: { n, d: '1' } },
      amountText,
      unit: unit ? { text: unit, definitionId: null } : null,
      scaling: 'proportional',
      package: null,
      shopping: { name: shoppingName, foodId: null, mappingRevision: null },
      provenance: { origin: 'source', sourceRef: null, protectedFields: [] },
    });

    const step1Text = 'Pat chicken dry and season with kosher salt.';
    const step2Text = 'Add 2 cloves garlic, half the oil, chicken broth, and fresh thyme.';
    const step3Text = 'Whisk rice vinegar, spice blend, remaining garlic, and cabbage.';

    const v3Recipe: any = builders.recipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Roasted Garlic Chicken',
      contentSchemaVersion: 3,
      contentRevision: 'v3-rev-1',
      servings: 2,
      ingredients: [
        '1 tsp kosher salt',
        '250 g chicken thighs',
        '2 tbsp olive oil',
        '1 cup chicken broth',
        '2 cloves garlic',
        '2 sprigs fresh thyme',
        '30 ml rice vinegar',
        '12 g spice blend',
      ],
      ingredientLines: [
        makeLine(lineIds[0], '1', '1', 'tsp', 'kosher salt', 'kosher salt'),
        makeLine(lineIds[1], '250', '250', 'g', 'chicken thighs', 'chicken thighs'),
        makeLine(lineIds[2], '2', '2', 'tbsp', 'olive oil', 'olive oil'),
        makeLine(lineIds[3], '1', '1', 'cup', 'chicken broth', 'chicken broth'),
        makeLine(lineIds[4], '2', '2', 'cloves', 'garlic', 'garlic'),
        makeLine(lineIds[5], '2', '2', 'sprigs', 'fresh thyme', 'thyme'),
        makeLine(lineIds[6], '30', '30', 'ml', 'rice vinegar', 'rice vinegar'),
        makeLine(lineIds[7], '12', '12', 'g', 'spice blend', 'spice blend'),
      ],
      instructionSections: [
        {
          id: MOCK_IDS.GROCERY_ROW_09,
          name: 'Instructions',
          steps: [
            {
              id: MOCK_IDS.GROCERY_ROW_10,
              text: step1Text,
              textRevision: 's1-rev',
              bindings: [
                {
                  id: MOCK_IDS.GROCERY_ROW_11,
                  ingredientLineId: lineIds[1],
                  stepId: MOCK_IDS.GROCERY_ROW_10,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's1-rev',
                  span: { start: 4, end: 11, expectedText: 'chicken' },
                  role: 'mention',
                  payload: {},
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_12,
                  ingredientLineId: lineIds[0],
                  stepId: MOCK_IDS.GROCERY_ROW_10,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's1-rev',
                  span: { start: 32, end: 43, expectedText: 'kosher salt' },
                  role: 'omitted_amount',
                  payload: { shareNumerator: 1, shareDenominator: 1 },
                  status: 'validated',
                },
              ],
            },
            {
              id: MOCK_IDS.GROCERY_ROW_13,
              text: step2Text,
              textRevision: 's2-rev',
              bindings: [
                {
                  id: MOCK_IDS.GROCERY_ROW_14,
                  ingredientLineId: lineIds[4],
                  stepId: MOCK_IDS.GROCERY_ROW_13,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's2-rev',
                  span: { start: 4, end: 12, expectedText: '2 cloves' },
                  role: 'inline_quantity',
                  payload: { numerator: 2, denominator: 1, proseUnit: 'cloves' },
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_15,
                  ingredientLineId: lineIds[2],
                  stepId: MOCK_IDS.GROCERY_ROW_13,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's2-rev',
                  span: { start: 21, end: 33, expectedText: 'half the oil' },
                  role: 'mention',
                  payload: {},
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_16,
                  ingredientLineId: lineIds[3],
                  stepId: MOCK_IDS.GROCERY_ROW_13,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's2-rev',
                  span: { start: 35, end: 48, expectedText: 'chicken broth' },
                  role: 'omitted_amount',
                  payload: { shareNumerator: 1, shareDenominator: 1 },
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_17,
                  ingredientLineId: lineIds[5],
                  stepId: MOCK_IDS.GROCERY_ROW_13,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's2-rev',
                  span: { start: 54, end: 65, expectedText: 'fresh thyme' },
                  role: 'omitted_amount',
                  payload: { shareNumerator: 1, shareDenominator: 1 },
                  status: 'validated',
                },
              ],
            },
            {
              id: MOCK_IDS.GROCERY_ROW_18,
              text: step3Text,
              textRevision: 's3-rev',
              bindings: [
                {
                  id: MOCK_IDS.GROCERY_ROW_19,
                  ingredientLineId: lineIds[6],
                  stepId: MOCK_IDS.GROCERY_ROW_18,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's3-rev',
                  span: { start: 6, end: 18, expectedText: 'rice vinegar' },
                  role: 'omitted_amount',
                  payload: { shareNumerator: 1, shareDenominator: 1 },
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_20,
                  ingredientLineId: lineIds[7],
                  stepId: MOCK_IDS.GROCERY_ROW_18,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's3-rev',
                  span: { start: 20, end: 31, expectedText: 'spice blend' },
                  role: 'omitted_amount',
                  payload: { shareNumerator: 1, shareDenominator: 1 },
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_21,
                  ingredientLineId: lineIds[4],
                  stepId: MOCK_IDS.GROCERY_ROW_18,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's3-rev',
                  span: { start: 33, end: 49, expectedText: 'remaining garlic' },
                  role: 'remainder',
                  payload: { shareNumerator: 1, shareDenominator: 2 },
                  status: 'validated',
                },
                {
                  id: MOCK_IDS.GROCERY_ROW_22,
                  ingredientLineId: lineIds[0],
                  stepId: MOCK_IDS.GROCERY_ROW_18,
                  validatedContentRevision: 'v3-rev-1',
                  validatedTextRevision: 's3-rev',
                  span: { start: 55, end: 62, expectedText: 'cabbage' },
                  role: 'omitted_amount',
                  payload: { shareNumerator: 1, shareDenominator: 2 },
                  status: 'validated',
                },
              ],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Instructions',
          itemListElement: [
            { '@type': 'HowToStep', name: 'Sear chicken', text: step1Text },
            { '@type': 'HowToStep', name: 'Roast with garlic', text: step2Text },
            { '@type': 'HowToStep', name: 'Whisk glaze', text: step3Text },
          ],
        },
      ],
    } as any);

    await setupCommonRoutes(page, undefined, {
      structuredEditor: v3Recipe,
      supperServings: {
        knownRecipe: {
          id: v3Recipe.id,
          basis: 2,
          quantity: 250,
          ingredient: 'chicken thighs',
          unit: 'g',
        },
      },
    });

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(`/recipes?open=${v3Recipe.id}`);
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
          defaultServings: 4,
          days: [],
        }),
      });
    }, v3Recipe.id);

    await page.goto('/planner');
    await page.getByTestId('day-card-0').getByTestId('edit-recipe-button').click();
    await collapseDevelopmentBadge(page);

    const detailSheet = page.getByTestId('recipe-detail-sheet');
    await expect(detailSheet).toBeVisible();
    const detailInstructions = detailSheet.getByRole('region', { name: 'Instructions' });
    await expect(detailInstructions.locator('[data-span-kind="scaled"]').first()).toBeVisible();
    await expect(detailInstructions.getByTestId('step-marginalia')).toContainText(
      '↳ rice vinegar: 60 ml'
    );
    await expect(detailSheet.getByTestId('recipe-instruction-limitation')).toHaveCount(0);

    await detailSheet.getByRole('button', { name: 'Preview 6 portions', exact: true }).click();
    await expect(detailInstructions.getByTestId('step-marginalia')).toContainText(
      '↳ rice vinegar: 90 ml'
    );

    await detailSheet.getByTestId('action-cooks-mode').click();
    await collapseDevelopmentBadge(page);

    const spreadGroups = page
      .getByTestId('cooks-mode-spread-ingredients')
      .getByTestId('ingredient-step-group-header');
    await expect(spreadGroups).toHaveText(['1Sear chicken', '2Roast with garlic', '3Whisk glaze']);
    const spreadItems = page
      .getByTestId('cooks-mode-spread-ingredients')
      .getByTestId('ingredient-toggle');
    await expect(spreadItems).toHaveText([
      '500 g chicken thighs',
      '2 tsp kosher salt',
      '2 cup chicken broth',
      '4 cloves garlic',
      '4 tbsp olive oil',
      '4 sprigs thyme',
      '60 ml rice vinegar',
      '24 g spice blend',
    ]);

    await spreadItems.first().click();
    const checkedDecoration = await spreadItems
      .first()
      .locator('span')
      .evaluate((el) => window.getComputedStyle(el).textDecorationLine);
    expect(checkedDecoration).not.toContain('line-through');

    const cooksOverlay = page.getByTestId('cooks-mode-overlay');
    await expect(
      cooksOverlay.getByTestId('all-steps-recipe-list').getByText('Instructions')
    ).toHaveCount(0);
    await expect(cooksOverlay.getByTestId('step-marginalia')).toContainText(
      '↳ rice vinegar: 60 ml'
    );

    await cooksOverlay.getByTestId('cooks-mode-amounts-toggle').click();
    await expect(cooksOverlay.getByTestId('step-marginalia')).toHaveCount(0);
    await cooksOverlay.getByTestId('cooks-mode-amounts-toggle').click();
    await expect(cooksOverlay.getByTestId('step-marginalia')).toBeVisible();

    const spreadScroll = cooksOverlay.getByTestId('cooks-mode-spread-ingredients');
    await spreadScroll.evaluate((el) => {
      el.scrollTop = 20;
    });
    await page.evaluate(async () => {
      const state = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
      await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          weekOffset: 0,
          referenceWeekStartDate: '2026-05-04',
          expectedVersion: state.version,
          defaultServings: 6,
          days: [],
        }),
      });
      const schedule = (
        await (await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')).json()
      ).data;
      (window as any).__sseSource?.dispatchEvent(
        new MessageEvent('week_updated', {
          data: JSON.stringify({ type: 'week_updated', schedule }),
        })
      );
    });
    await expect(cooksOverlay.getByTestId('cooking-quantities-available')).toBeVisible();
    await expect(cooksOverlay.getByTestId('step-marginalia')).toContainText(
      '↳ rice vinegar: 60 ml'
    );
    await cooksOverlay.getByRole('button', { name: 'Refresh quantities' }).click();
    await expect(cooksOverlay.getByTestId('step-marginalia')).toContainText(
      '↳ rice vinegar: 90 ml'
    );

    await cooksOverlay.getByTestId('cooking-view-step-by-step').click();
    await expect(cooksOverlay.getByTestId('cooks-mode-step-text')).toHaveClass(/text-ink-body/);
    await cooksOverlay.getByTestId('cooks-mode-edit-step').click();
    await expect(cooksOverlay.getByRole('textbox')).toHaveValue(step1Text);
    await cooksOverlay.getByTestId('cooks-mode-cancel-edit').click();
    await cooksOverlay.getByTestId('close-cooks-mode').click();
    await page.getByTestId('action-close-sheet').click();

    await page.setViewportSize({ width: 320, height: 640 });
    for (const locale of ['en', 'fr'] as const) {
      await page.evaluate((loc) => window.localStorage.setItem('wfs-locale', loc), locale);
      await page.reload();
      await page.getByTestId('day-card-0').getByTestId('edit-recipe-button').click();
      await page.getByTestId('action-cooks-mode').click();
      await collapseDevelopmentBadge(page);
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });

      const stepToggle = page.getByTestId('cooking-view-step-by-step');
      if ((await stepToggle.getAttribute('aria-pressed')) !== 'true') {
        await stepToggle.click();
      }
      if (
        await page
          .getByTestId('cooks-mode-overlay')
          .getByTestId('ingredient-toggle')
          .first()
          .isVisible()
      ) {
        await page.getByTestId('cooks-mode-step-next').click();
      }
      await page.getByTestId('cooks-mode-step-next').click();

      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="cooks-mode-overlay"]',
        contrastLevel: 'aa',
      });
      await page.evaluate(() => {
        document.documentElement.dataset.contrast = 'high';
      });
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="cooks-mode-overlay"]',
        contrastLevel: 'aaa',
      });
      await page.evaluate(() => {
        delete document.documentElement.dataset.contrast;
      });

      await page.getByTestId('cooks-mode-ingredients-peek').click();
      const sheet = page.getByTestId('cooks-mode-ingredients-sheet');
      await expect(sheet).toBeVisible();

      const visibleRowCount = await sheet.evaluate((sheetEl) => {
        const sheetRect = sheetEl.getBoundingClientRect();
        const rows = Array.from(sheetEl.querySelectorAll('[data-testid="ingredient-toggle"]'));
        return rows.filter((row) => {
          const r = row.getBoundingClientRect();
          return r.top >= sheetRect.top && r.bottom <= sheetRect.bottom + 2;
        }).length;
      });
      expect(visibleRowCount).toBeGreaterThanOrEqual(7);

      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="cooks-mode-ingredients-sheet"]',
        contrastLevel: 'aa',
      });
      await page.evaluate(() => {
        document.documentElement.dataset.contrast = 'high';
      });
      await assertCookbookVisualA11y(page, {
        rootSelector: '[data-testid="cooks-mode-ingredients-sheet"]',
        contrastLevel: 'aaa',
      });
      await page.evaluate(() => {
        delete document.documentElement.dataset.contrast;
      });

      await page.evaluate(() => {
        document.documentElement.style.fontSize = '200%';
      });
      const sheetOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
      );
      expect(sheetOverflow).toBe(false);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);

      const overlayOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
      );
      expect(overlayOverflow).toBe(false);
      await page.evaluate(() => {
        document.documentElement.style.fontSize = '';
      });

      await page.getByTestId('close-cooks-mode').click();
      await page.getByTestId('action-close-sheet').click();
    }
  });
});
