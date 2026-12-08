import {
  type RecipeImportIssueRequest,
  RecipeImportIssueReasonObject,
  RecipeImportIssueStatusObject,
  WorkflowInstanceDetailDto_statusObject,
} from '../../../../src/lib/api/generated/models/index';
import { builders } from '../../../../src/testing/builders';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';
import { FIXED_E2E_TIMESTAMP } from '../../plan-helpers';

export async function registerRecipeImportReportRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

  // GET /api/recipes/import-status
  await page.route('**/api/recipes/import-status', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ importedCount: 0, queueCount: 0, failedCount: 0 }),
    });
  });

  // POST /api/recipes/imports/bulk
  await page.route('**/api/recipes/imports/bulk', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ queuedCount: 0, instanceIds: [] }),
    });
  });

  // POST/DELETE /api/recipes/{id}/import-report
  await page.route('**/api/recipes/*/import-report', async (route) => {
    const request = route.request();
    const method = request.method();
    const id =
      request.url().match(/\/recipes\/([0-9a-f-]+)\/import-report/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;

    if (method === 'POST') {
      const body = request.postDataJSON() as RecipeImportIssueRequest;
      const reasons = body.reasons ?? [];
      const note = body.note?.trim() || null;
      const contentOnly =
        reasons.length > 0 &&
        reasons.every(
          (reason) =>
            reason === RecipeImportIssueReasonObject.Ingredients ||
            reason === RecipeImportIssueReasonObject.Steps
        );
      const reimportStarted =
        builders.recipe({ id }).canReimport === true && contentOnly && note !== null;
      ctx.activeImportIssue = {
        reasons,
        note,
        isReimporting: reimportStarted,
        status: RecipeImportIssueStatusObject.Reported,
        reimportFailureMessage: null,
        reimportFailureImportId: null,
        suspectedDuplicateRecipeId: reasons.includes(RecipeImportIssueReasonObject.Duplicate)
          ? (ctx.recipeUpdates.get(id)?.importIssue?.suspectedDuplicateRecipeId ?? null)
          : null,
      };
      ctx.activeImportId = reimportStarted ? MOCK_IDS.PHOTO_NEW : null;
      ctx.importStatusReads = 0;
    } else if (method === 'DELETE') {
      ctx.activeImportIssue = null;
      ctx.activeImportId = null;
    } else {
      await route.fallback();
      return;
    }

    ctx.recipeUpdates.set(id, { ...ctx.recipeUpdates.get(id), importIssue: ctx.activeImportIssue });
    const reportedRecipe = builders.recipe({
      id,
      ...ctx.recipeUpdates.get(id),
      importIssue: ctx.activeImportIssue,
    });
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        updatedAt: FIXED_E2E_TIMESTAMP,
        recipe: reportedRecipe,
        reimportStarted: ctx.activeImportId !== null,
        ...(ctx.activeImportId ? { importId: ctx.activeImportId } : {}),
        reimportLaunchFailed: false,
      }),
    });
  });

  // GET /api/recipe-imports/{importId} — deterministic pending then completed polling.
  await page.route('**/api/recipe-imports/*', async (route) => {
    if (route.request().method() !== 'GET' || ctx.activeImportId === null) {
      await route.fallback();
      return;
    }

    ctx.importStatusReads += 1;
    const completed = ctx.importStatusReads > 1;
    if (completed && ctx.activeImportIssue) {
      ctx.activeImportIssue = {
        ...ctx.activeImportIssue,
        isReimporting: false,
        status: RecipeImportIssueStatusObject.ReadyToReview,
      };
    }

    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: ctx.activeImportId,
        workflowId: 'recipe-import',
        status: completed
          ? WorkflowInstanceDetailDto_statusObject.Completed
          : WorkflowInstanceDetailDto_statusObject.Processing,
        tasks: [],
        createdAt: FIXED_E2E_TIMESTAMP,
        updatedAt: FIXED_E2E_TIMESTAMP,
      }),
    });
  });
}
