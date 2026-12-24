import { swipeCurrentStackCard } from './helpers/stack-swipe';
import type { Page } from './fixtures';
import { expect, test } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import {
  RecipeDto_sourceTypeObject,
  RecipeImportIssueReasonObject,
  RecipeImportIssueStatusObject,
  WorkflowInstanceDetailDto_statusObject,
  type RecipeDto,
  type RecipeImportIssueDto,
} from '../src/lib/api/generated/models/index';

type ImportTerminalStatus = 'completed' | 'failed' | 'paused';

interface RecipeHarnessState {
  recipe: RecipeDto;
  terminalStatus: ImportTerminalStatus;
  importStatusReads: number;
  lastReportBody: Record<string, unknown> | null;
  failNextLaunch: boolean;
  rejectNextSave: boolean;
  reportRequests: number;
  acceptedLaunches: number;
}

async function collapseDevelopmentBadge(page: Page) {
  const devBadge = page.getByRole('button', { name: 'Collapse issues badge' });
  if (await devBadge.isVisible()) await devBadge.click();
}

const searchResult = (
  recipe: RecipeDto,
  importIssueStatus: RecipeImportIssueDto['status'] | null = null,
  isPromotionEligible = false
) => ({
  id: recipe.id,
  name: recipe.name,
  imageUrl: recipe.imageUrl,
  totalTime: recipe.totalTime,
  rating: recipe.rating,
  isDiscoverable: recipe.isDiscoverable,
  notes: recipe.notes ?? null,
  reasons: [],
  importIssueStatus,
  isPromotionEligible,
});

async function authenticate(page: Page) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
}

async function installRecipeHarness(
  page: Page,
  overrides: Partial<RecipeDto> = {},
  terminalStatus: ImportTerminalStatus = 'completed'
): Promise<RecipeHarnessState> {
  await authenticate(page);
  await setupCommonRoutes(page);

  const state: RecipeHarnessState = {
    recipe: builders.recipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Weeknight Tomato Pasta',
      description: 'A family pasta recipe imported from the web.',
      imageUrl: 'https://images.unsplash.com/photo-1551892374-ecf8754cf8b0',
      ingredients: ['Pasta', 'Tomatoes'],
      sourceType: RecipeDto_sourceTypeObject.Url,
      canReimport: true,
      imageCount: 0,
      finishedDishIndex: -1,
      isReady: true,
      importIssue: null,
      ...overrides,
    }),
    terminalStatus,
    importStatusReads: 0,
    lastReportBody: null,
    failNextLaunch: false,
    rejectNextSave: false,
    reportRequests: 0,
    acceptedLaunches: 0,
  };

  await page.route('**/api/recipes/search', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          results: [searchResult(state.recipe, state.recipe.importIssue?.status ?? null)],
          appliedFilters: {},
          searchMode: 'explicit',
          resultPath: 'lexical-only',
        },
      }),
    });
  });

  await page.route(`**/api/recipes/${state.recipe.id}**`, async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const method = request.method();
    if (pathname !== `/api/recipes/${state.recipe.id}` && !pathname.endsWith('/import-report'))
      return route.fallback();

    if (pathname.endsWith('/import-report')) {
      if (method === 'POST') {
        const body = request.postDataJSON() as {
          reasons: RecipeImportIssueDto['reasons'];
          note?: string | null;
        };
        state.lastReportBody = body;
        state.reportRequests += 1;
        if (state.rejectNextSave) {
          state.rejectNextSave = false;
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({ status: 400, message: 'Synthetic rejection.' }),
          });
          return;
        }
        const note = body.note?.trim() || null;
        const contentOnly =
          (body.reasons?.length ?? 0) > 0 &&
          body.reasons?.every(
            (reason) =>
              reason === RecipeImportIssueReasonObject.Ingredients ||
              reason === RecipeImportIssueReasonObject.Steps
          );
        const eligible = state.recipe.canReimport === true && contentOnly && note !== null;
        const reimportLaunchFailed = eligible && state.failNextLaunch;
        state.failNextLaunch = false;
        const reimportStarted = eligible && !reimportLaunchFailed;
        if (reimportStarted) state.acceptedLaunches += 1;
        state.recipe = {
          ...state.recipe,
          importIssue: {
            reasons: body.reasons,
            note,
            isReimporting: reimportStarted,
            reimportFailureMessage: null,
            reimportFailureImportId: null,
            status: RecipeImportIssueStatusObject.Reported,
          },
        };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            updatedAt: new Date().toISOString(),
            recipe: state.recipe,
            reimportStarted,
            importId: reimportStarted ? MOCK_IDS.PHOTO_NEW : null,
            reimportLaunchFailed,
          }),
        });
        return;
      } else if (method === 'DELETE') {
        state.recipe = { ...state.recipe, importIssue: null };
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ recipe: state.recipe }),
      });
      return;
    }

    if (method === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ recipe: state.recipe }),
      });
      return;
    }

    await route.fallback();
  });

  await page.route(`**/api/recipe-imports/${MOCK_IDS.PHOTO_NEW}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }

    state.importStatusReads += 1;
    const terminal = state.importStatusReads > 1;
    if (terminal && state.recipe.importIssue) {
      const failedOrPaused = state.terminalStatus === 'failed' || state.terminalStatus === 'paused';
      state.recipe = {
        ...state.recipe,
        importIssue: {
          ...state.recipe.importIssue,
          isReimporting: false,
          status: failedOrPaused
            ? RecipeImportIssueStatusObject.Reported
            : RecipeImportIssueStatusObject.ReadyToReview,
          reimportFailureMessage: failedOrPaused
            ? 'We couldn’t re-import this recipe. Your report is saved. Add or change a detail, then Save to try again.'
            : null,
        },
      };
    }

    const status = terminal
      ? state.terminalStatus === 'completed'
        ? WorkflowInstanceDetailDto_statusObject.Completed
        : state.terminalStatus === 'failed'
          ? WorkflowInstanceDetailDto_statusObject.Failed
          : WorkflowInstanceDetailDto_statusObject.Paused
      : WorkflowInstanceDetailDto_statusObject.Processing;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: MOCK_IDS.PHOTO_NEW,
        workflowId: 'recipe-import',
        status,
        tasks: [],
        createdAt: '2026-05-04T12:00:00.000Z',
        updatedAt: '2026-05-04T12:00:00.000Z',
      }),
    });
  });

  return state;
}

async function openRecipeDetail(page: Page, recipeId = MOCK_IDS.RECIPE_LASAGNA) {
  await page.goto('/recipes');
  await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('stack-card-front')).toHaveAttribute('data-recipe-id', recipeId);
  await page.getByTestId('stack-card-front').click();
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
}

test.describe('Recipe import issue reporting', () => {
  test('retains saved URL feedback after launch failure and retries without retyping', async ({
    page,
  }) => {
    const state = await installRecipeHarness(page);
    state.failNextLaunch = true;
    await openRecipeDetail(page);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await page.getByTestId('import-issue-reason-ingredients').click();
    await page.getByTestId('import-issue-note').fill('Check the URL quantities.');
    await page.getByTestId('import-issue-save').click();
    await expect(page.getByRole('dialog', { name: 'Review issue' }).getByRole('alert')).toHaveText(
      'We saved your report, but couldn’t start re-import. Try again later.'
    );
    await expect(page.getByTestId('import-issue-note')).toHaveValue('Check the URL quantities.');
    await expect(page.getByTestId('import-issue-save')).toBeEnabled();
    await expect.poll(() => state.recipe.importIssue?.note).toBe('Check the URL quantities.');
    expect(state.acceptedLaunches).toBe(0);
    expect(state.importStatusReads).toBe(0);
    await page.getByTestId('import-issue-save').click();
    await expect.poll(() => state.acceptedLaunches).toBe(1);
    await expect(page.getByRole('dialog', { name: 'Review issue' })).toHaveCount(0);
    await expect(page.getByText('Reimporting in background')).toBeVisible();
    expect(state.importStatusReads).toBe(0);
    await expect(page.getByTestId('recipe-import-issue-status-reported')).toBeVisible();
  });

  test('retains a rejected draft and saves only on a later explicit retry', async ({ page }) => {
    const state = await installRecipeHarness(page);
    state.rejectNextSave = true;
    await openRecipeDetail(page);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await page.getByTestId('import-issue-reason-duplicate').click();
    await page.getByTestId('import-issue-note-disclosure').click();
    await page.getByTestId('import-issue-note').fill('Keep this exact draft.');
    await page.getByTestId('import-issue-save').click();
    await expect(page.getByRole('dialog', { name: 'Report issue' }).getByRole('alert')).toHaveText(
      'Could not save changes. Try again.'
    );
    await expect(page.getByTestId('import-issue-note')).toHaveValue('Keep this exact draft.');
    await expect(page.getByTestId('import-issue-save')).toBeEnabled();
    expect(state.reportRequests).toBe(1);
    expect(state.recipe.importIssue).toBeNull();
    expect(state.importStatusReads).toBe(0);
    await page.getByTestId('import-issue-save').click();
    await expect(page.getByRole('dialog', { name: 'Report issue' })).toHaveCount(0);
    expect(state.reportRequests).toBe(2);
    expect(state.recipe.importIssue?.note).toBe('Keep this exact draft.');
    expect(state.importStatusReads).toBe(0);
  });

  test('starts eligible content feedback without polling and shows durable outcome on reopen', async ({
    page,
  }) => {
    const state = await installRecipeHarness(page);
    await openRecipeDetail(page);

    await page.getByTestId('action-gear-menu').click();
    await expect(page.getByTestId('action-reimport-recipe')).toHaveCount(0);
    await page.getByTestId('action-report-import-issue').click();
    await page.getByTestId('import-issue-reason-ingredients').click();
    await page.getByTestId('import-issue-note').fill('Please check every quantity.');
    await page.getByTestId('import-issue-save').click();

    await expect
      .poll(() => state.lastReportBody)
      .toEqual({
        reasons: [RecipeImportIssueReasonObject.Ingredients],
        note: 'Please check every quantity.',
      });
    await expect(page.getByRole('dialog', { name: 'Report issue' })).toHaveCount(0);
    await expect(page.getByText('Reimporting in background')).toBeVisible();
    expect(state.importStatusReads).toBe(0);

    state.recipe = {
      ...state.recipe,
      importIssue: {
        ...state.recipe.importIssue!,
        isReimporting: false,
        status: RecipeImportIssueStatusObject.ReadyToReview,
      },
    };

    await openRecipeDetail(page);
    const detail = page.getByTestId('recipe-detail-sheet');
    await expect(detail.getByTestId('recipe-import-issue-status-readyToReview')).toBeVisible();
    expect(state.importStatusReads).toBe(0);
    await page.getByTestId('action-gear-menu').click();
    await expect(page.getByTestId('action-reimport-recipe')).toHaveCount(0);
  });

  test('saves duplicate feedback for manual review without polling', async ({ page }) => {
    const state = await installRecipeHarness(page);
    await openRecipeDetail(page);

    await page.getByTestId('action-gear-menu').click();
    await expect(page.getByTestId('action-report-import-issue')).toHaveText('Report issue');
    await page.getByTestId('action-report-import-issue').click();
    await page.getByTestId('import-issue-reason-duplicate').click();
    await page.getByTestId('import-issue-save').click();

    await expect(page.getByTestId('recipe-import-issue-status-reported')).toBeVisible();
    await expect
      .poll(() => state.lastReportBody)
      .toEqual({
        reasons: [RecipeImportIssueReasonObject.Duplicate],
        note: null,
      });
    expect(state.importStatusReads).toBe(0);

    await page.getByTestId('action-gear-menu').click();
    await expect(page.getByTestId('action-reimport-recipe')).toHaveCount(0);
  });

  test('keeps the active report read-only across a reload', async ({ page }) => {
    await installRecipeHarness(page, {
      importIssue: {
        reasons: [RecipeImportIssueReasonObject.Steps],
        note: 'Check the final instructions.',
        isReimporting: true,
        status: RecipeImportIssueStatusObject.Reported,
      },
    });
    await openRecipeDetail(page);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await expect(page.getByTestId('import-issue-save')).toBeDisabled();
    await expect(page.getByTestId('import-issue-resolve')).toBeDisabled();

    await page.reload();
    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible({ timeout: 15_000 });
    await page.getByTestId('stack-card-front').click();
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await expect(page.getByTestId('import-issue-save')).toBeDisabled();
    await expect(page.getByTestId('import-issue-resolve')).toBeDisabled();
  });

  for (const terminalStatus of ['failed', 'paused'] as const) {
    test(`shows recovery and unlocks controls after ${terminalStatus} background re-import on reopen without polling`, async ({
      page,
    }) => {
      const state = await installRecipeHarness(page, {}, terminalStatus);
      await openRecipeDetail(page);
      await page.getByTestId('action-gear-menu').click();
      await page.getByTestId('action-report-import-issue').click();
      await page.getByTestId('import-issue-reason-steps').click();
      await page.getByTestId('import-issue-note').fill('Please check the temperatures.');
      await page.getByTestId('import-issue-save').click();

      await expect(page.getByText('Reimporting in background')).toBeVisible();
      expect(state.importStatusReads).toBe(0);

      state.recipe = {
        ...state.recipe,
        importIssue: {
          ...state.recipe.importIssue!,
          isReimporting: false,
          status: RecipeImportIssueStatusObject.Reported,
          reimportFailureMessage:
            'We couldn’t re-import this recipe. Your report is saved. Add or change a detail, then Save to try again.',
        },
      };

      await openRecipeDetail(page);
      await expect(
        page.getByText(
          'We couldn’t re-import this recipe. Your report is saved. Add or change a detail, then Save to try again.'
        )
      ).toBeVisible();
      expect(state.importStatusReads).toBe(0);
      await page.getByTestId('action-gear-menu').click();
      await page.getByTestId('action-report-import-issue').click();
      await expect(page.getByTestId('import-issue-save')).toBeEnabled();
      await expect(page.getByTestId('import-issue-resolve')).toBeEnabled();
    });
  }

  test('merges Cook Mode step reporting without losing the current step or checked ingredients', async ({
    page,
  }) => {
    const state = await installRecipeHarness(page, {
      importIssue: {
        reasons: [RecipeImportIssueReasonObject.Ingredients],
        note: 'Keep this note.',
        status: RecipeImportIssueStatusObject.Reported,
      },
    });
    await openRecipeDetail(page);
    await page.evaluate(async (recipe) => {
      const result = await fetch(`/api/recipes/${recipe.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredients: recipe.ingredients }),
      });
      if (!result.ok) throw new Error('Could not seed coherent projection source');
    }, state.recipe);

    await page.getByTestId('action-cooks-mode').click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
    const firstIngredient = page.getByTestId('ingredient-toggle').first();
    await firstIngredient.click();
    await expect(firstIngredient).toHaveAttribute('aria-checked', 'true');
    await collapseDevelopmentBadge(page);
    await page.getByTestId('cooking-view-step-by-step').click();
    await page.getByTestId('cooks-mode-step-next').click();
    const stepText = await page.getByTestId('cooks-mode-step-text').textContent();

    await page.getByTestId('cooks-mode-report-steps').click();
    await expect(page.getByTestId('import-issue-reason-ingredients')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByTestId('import-issue-reason-steps')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(page.getByTestId('import-issue-note')).toHaveValue('Keep this note.');
    await page.getByTestId('import-issue-save').click();

    await expect(page.getByTestId('cooks-mode-step-text')).toHaveText(stepText ?? '');
    await page.getByTestId('cooks-mode-step-prev').click();
    await expect(page.getByTestId('ingredient-toggle').first()).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(state.lastReportBody).toEqual({
      reasons: [RecipeImportIssueReasonObject.Ingredients, RecipeImportIssueReasonObject.Steps],
      note: 'Keep this note.',
    });
  });

  test('mobile review filters return regular Reported and Ready results without Top Pick', async ({
    page,
  }) => {
    await authenticate(page);
    await setupCommonRoutes(page);
    await page.setViewportSize({ width: 390, height: 844 });

    const reported = builders.recipe({
      id: MOCK_IDS.RECIPE_STIR_FRY,
      name: 'Reported Stir Fry',
    });
    const ready = builders.recipe({
      id: MOCK_IDS.RECIPE_TACOS,
      name: 'Ready Tacos',
    });
    let lastFilters: Record<string, boolean> = {};

    await page.route('**/api/recipes/search', async (route) => {
      const body = route.request().postDataJSON() as {
        filters?: Record<string, boolean>;
      };
      lastFilters = body.filters ?? {};
      const readyOnly = Boolean(lastFilters.readyToReviewOnly);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: readyOnly
              ? [searchResult(ready, RecipeImportIssueStatusObject.ReadyToReview)]
              : [
                  searchResult(reported, RecipeImportIssueStatusObject.Reported),
                  searchResult(ready, RecipeImportIssueStatusObject.ReadyToReview),
                ],
            appliedFilters: lastFilters,
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.goto('/recipes');
    await page.getByTestId('recipes-search-disclosure').click();
    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-more-filters').click();
    await page.getByTestId('mobile-filter-reported').click();
    await page.getByTestId('mobile-filter-apply').click();

    await expect.poll(() => lastFilters).toMatchObject({ reportedOnly: true });
    await expect(page.getByTestId('top-pick-feeling-lucky')).toHaveCount(0);
    await expect(page.getByTestId('stack-card-front')).toContainText('Reported Stir Fry');
    await expect(
      page.getByTestId('stack-card-front').getByTestId('recipe-import-issue-status-reported')
    ).toBeVisible();
    await swipeCurrentStackCard(page, 'left');
    await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
    await expect(page.getByTestId('stack-card-front')).toContainText('Ready Tacos');
    await expect(
      page.getByTestId('stack-card-front').getByTestId('recipe-import-issue-status-readyToReview')
    ).toBeVisible();

    await page.getByTestId('mobile-filters-button').click();
    await page.getByTestId('mobile-more-filters').click();
    await page.getByTestId('mobile-filter-reported-active').click();
    await page.getByTestId('mobile-filter-ready-to-review').click();
    await page.getByTestId('mobile-filter-apply').click();

    await expect.poll(() => lastFilters.readyToReviewOnly).toBe(true);
    await expect
      .poll(() =>
        page
          .getByTestId('stack-card-front')
          .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-recipe-id')))
      )
      .toEqual([ready.id]);
    await expect(page.getByTestId('stack-card-front')).toContainText('Ready Tacos');
    await expect(page.getByTestId('stack-card-front')).toHaveAttribute('data-recipe-id', ready.id!);
    await expect(page.getByTestId('top-pick-feeling-lucky')).toHaveCount(0);
  });

  test('ranked results retain order and issue status without random promotion', async ({
    page,
  }) => {
    await authenticate(page);
    await setupCommonRoutes(page);

    const currentPick = builders.recipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Current Pick',
    });
    const reported = builders.recipe({
      id: MOCK_IDS.RECIPE_STIR_FRY,
      name: 'Reported Stir Fry',
    });
    const ready = builders.recipe({
      id: MOCK_IDS.RECIPE_TACOS,
      name: 'Ready Tacos',
    });
    const eligible = builders.recipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Eligible Chicken',
    });

    await page.route('**/api/recipes/search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [
              searchResult(currentPick),
              searchResult(reported, RecipeImportIssueStatusObject.Reported),
              searchResult(ready, RecipeImportIssueStatusObject.ReadyToReview),
              searchResult(eligible, null, true),
            ],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.goto('/recipes?focus=search');
    await page.getByTestId('recipe-search-input').fill('supper');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(page.getByTestId('stack-card-front')).toContainText('Current Pick');
    await expect(page.getByTestId('top-pick-feeling-lucky')).toHaveCount(0);
    await swipeCurrentStackCard(page, 'left');
    await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
    await expect(page.getByTestId('stack-card-front')).toContainText('Reported Stir Fry');
    await swipeCurrentStackCard(page, 'left');
    await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
    await expect(page.getByTestId('stack-card-front')).toContainText('Ready Tacos');
    await swipeCurrentStackCard(page, 'left');
    await expect(page.getByTestId('stack-card-front')).toHaveCount(1);
    await expect(page.getByTestId('stack-card-front')).toContainText('Eligible Chicken');
  });

  test('allows duplicate-only reporting for synthesized recipes', async ({ page }) => {
    await authenticate(page);
    await setupCommonRoutes(page);

    let synthesized = builders.recipe({
      id: MOCK_IDS.RECIPE_GOTO_STUB,
      name: 'Synthesized Vegetable Bowl',
      sourceType: RecipeDto_sourceTypeObject.Synthesized,
      canReimport: false,
      imageCount: 0,
      finishedDishIndex: -1,
      isReady: true,
    });
    let lastFilters: Record<string, boolean> = {};

    await page.route('**/api/recipes/search', async (route) => {
      const body = route.request().postDataJSON() as {
        filters?: Record<string, boolean>;
      };
      lastFilters = body.filters ?? {};
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [searchResult(synthesized)],
            appliedFilters: lastFilters,
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });
    await page.route(`**/api/recipes/${synthesized.id}**`, async (route) => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as {
          reasons: RecipeImportIssueDto['reasons'];
          note?: string | null;
        };
        synthesized = {
          ...synthesized,
          importIssue: {
            reasons: body.reasons,
            note: body.note ?? null,
            isReimporting: false,
            reimportFailureMessage: null,
            reimportFailureImportId: null,
            status: RecipeImportIssueStatusObject.Reported,
          },
        };
      } else if (route.request().method() === 'DELETE') {
        synthesized = { ...synthesized, importIssue: null };
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          updatedAt: new Date().toISOString(),
          recipe: synthesized,
          ...(route.request().method() === 'POST'
            ? { reimportStarted: false, importId: null, reimportLaunchFailed: false }
            : {}),
        }),
      });
    });

    await page.goto('/recipes?focus=search');
    await page.getByTestId('recipe-search-input').fill('vegetable');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(page.getByTestId('stack-card-front')).toHaveAttribute(
      'data-recipe-id',
      synthesized.id!
    );

    await page.getByTestId('stack-card-front').click();
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await expect(page.getByTestId('import-issue-reason-ingredients')).toBeDisabled();
    await expect(page.getByTestId('import-issue-reason-steps')).toBeDisabled();
    await expect(page.getByTestId('import-issue-content-ineligible')).toBeVisible();
    await page.getByTestId('import-issue-reason-duplicate').click();
    await page.getByTestId('import-issue-save').click();
    await expect
      .poll(() => synthesized.importIssue?.reasons)
      .toEqual([RecipeImportIssueReasonObject.Duplicate]);
    await expect(page.getByTestId('action-reimport-recipe')).toHaveCount(0);
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await expect(page.getByTestId('import-issue-reason-duplicate')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await page.getByTestId('import-issue-resolve').click();
    await expect(page.getByTestId('recipe-import-issue-status-reported')).toHaveCount(0);
    expect(synthesized.importIssue).toBeNull();
  });

  test('Paired Duplicate Review opens from duplicate toast, detail badge, and Review issue and resolves all three outcomes', async ({
    page,
  }) => {
    await authenticate(page);
    await setupCommonRoutes(page);

    const newRecipeId = MOCK_IDS.RECIPE_LASAGNA;
    const existingRecipeId = MOCK_IDS.RECIPE_CARBONARA;
    let deletedIds: string[] = [];
    let resolvedReportIds: string[] = [];
    let currentNewRecipe: RecipeDto = builders.recipe({
      id: newRecipeId,
      name: 'Weeknight Carbonara',
      description: 'Newly captured copy.',
      ingredients: ['Spaghetti', 'Eggs', 'Pancetta'],
      isReady: true,
      importIssue: {
        reasons: [RecipeImportIssueReasonObject.Duplicate],
        note: null,
        status: RecipeImportIssueStatusObject.Reported,
        isReimporting: false,
        reimportFailureMessage: null,
        reimportFailureImportId: null,
        suspectedDuplicateRecipeId: existingRecipeId,
      },
    });
    const existingRecipe: RecipeDto = builders.recipe({
      id: existingRecipeId,
      name: 'Family Carbonara',
      description: 'Existing cookbook copy.',
      ingredients: ['Spaghetti', 'Eggs', 'Pancetta'],
      isReady: true,
      importIssue: null,
    });

    await page.route('**/api/recipes/search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [searchResult(currentNewRecipe, currentNewRecipe.importIssue?.status ?? null)],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.route(`**/api/recipes/${existingRecipeId}`, async (route) => {
      if (route.request().method() === 'DELETE') {
        deletedIds.push(existingRecipeId);
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ recipe: existingRecipe }),
      });
    });

    await page.route(`**/api/recipes/${newRecipeId}**`, async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      const method = route.request().method();
      if (pathname === `/api/recipes/${newRecipeId}/import-report` && method === 'DELETE') {
        resolvedReportIds.push(newRecipeId);
        currentNewRecipe = { ...currentNewRecipe, importIssue: null };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: currentNewRecipe }),
        });
        return;
      }
      if (pathname === `/api/recipes/${newRecipeId}` && method === 'DELETE') {
        deletedIds.push(newRecipeId);
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        return;
      }
      if (pathname === `/api/recipes/${newRecipeId}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ recipe: currentNewRecipe }),
        });
        return;
      }
      await route.fallback();
    });

    let releaseSse!: () => void;
    const sseGate = new Promise<void>((resolve) => {
      releaseSse = resolve;
    });
    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      await sseGate;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body:
          `event: connected\ndata: ${JSON.stringify({ schedule: { weekOffset: 0, days: [] } })}\n\n` +
          `event: recipe_ready\ndata: ${JSON.stringify({
            type: 'recipe_ready',
            recipeId: newRecipeId,
            name: 'Weeknight Carbonara',
            imageUrl: null,
            isSuspectedDuplicate: true,
          })}\n\n`,
      });
    });

    let sseReleased = false;
    await page.route('**/api/captures/activity', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            items: sseReleased
              ? [
                  {
                    id: newRecipeId,
                    workflowInstanceId: null,
                    recipeId: newRecipeId,
                    stage: 'enriching',
                    title: 'Weeknight Carbonara',
                    sourceWorkflowId: 'url-import',
                    sourceType: 'url',
                    stepName: null,
                    stepLabel: null,
                    previewText: null,
                    friendlyReason: null,
                    retryCount: 0,
                    isReady: true,
                    isSuspectedDuplicate: true,
                    updatedAt: '2026-11-24T12:00:00Z',
                  },
                ]
              : [],
          },
        }),
      })
    );

    await page.goto('/home');
    await page.waitForFunction(() => Boolean((window as any).__captureStore));
    await page.evaluate((id) => {
      (window as any).__captureStore.getState().addPending({
        recipeId: id,
        name: 'Weeknight Carbonara',
      });
    }, newRecipeId);
    sseReleased = true;
    releaseSse();
    const activityBar = page.getByTestId('capture-activity-bar');
    await expect(activityBar).toContainText('Adding finishing touches', { timeout: 15_000 });
    await activityBar.click();
    await expect(page.getByTestId('capture-activity-sheet')).toBeVisible();
    const dupLink = page.getByTestId(`activity-recipe-link-${newRecipeId}`);
    await expect(dupLink).toContainText('Saved · Possible duplicate — tap to review');
    await dupLink.click();
    await expect(page.getByTestId('paired-duplicate-review-sheet')).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId('duplicate-card-new')).toContainText('Weeknight Carbonara');
    await expect(page.getByTestId('duplicate-card-existing')).toContainText('Family Carbonara');

    await page.getByTestId('duplicate-keep-both-btn').click();
    await expect(page.getByTestId('paired-duplicate-review-sheet')).toHaveCount(0);
    expect(resolvedReportIds).toEqual([newRecipeId]);

    currentNewRecipe = {
      ...currentNewRecipe,
      importIssue: {
        reasons: [RecipeImportIssueReasonObject.Duplicate],
        note: null,
        status: RecipeImportIssueStatusObject.Reported,
        isReimporting: false,
        reimportFailureMessage: null,
        reimportFailureImportId: null,
        suspectedDuplicateRecipeId: existingRecipeId,
      },
    };
    await page.goto(`/recipes?open=${newRecipeId}`);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('detail-import-issue-trigger').click();
    await expect(page.getByTestId('paired-duplicate-review-sheet')).toBeVisible();
    await page.getByTestId('duplicate-keep-existing-btn').click();
    await expect(page.getByTestId('paired-duplicate-review-sheet')).toHaveCount(0);
    expect(deletedIds).toEqual([newRecipeId]);

    deletedIds = [];
    resolvedReportIds = [];
    await page.goto(`/recipes?open=${newRecipeId}`);
    await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
    await page.getByTestId('action-gear-menu').click();
    await page.getByTestId('action-report-import-issue').click();
    await expect(page.getByTestId('paired-duplicate-review-sheet')).toBeVisible();
    await page.getByTestId('duplicate-keep-new-btn').click();
    await expect(page.getByTestId('paired-duplicate-review-sheet')).toHaveCount(0);
    expect(deletedIds).toEqual([existingRecipeId]);
    expect(resolvedReportIds).toEqual([newRecipeId]);
  });
});
