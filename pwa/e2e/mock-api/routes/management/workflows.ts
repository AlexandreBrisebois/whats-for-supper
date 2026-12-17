import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import { refuseDemoManagement } from '../../supper-servings';
import { FIXED_E2E_TIMESTAMP } from '../../schedule/plans';
import type { MockCommonContext } from '../../context';

export async function registerWorkflowRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/workflows/instances/*', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: MOCK_IDS.RECIPE_LASAGNA,
        workflowId: 'recipe-import',
        status: 'Completed',
        createdAt: FIXED_E2E_TIMESTAMP,
        updatedAt: FIXED_E2E_TIMESTAMP,
        tasks: [],
      }),
    });
  });

  await page.route('**/api/workflows/tasks/*/diagnostics', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          taskId: MOCK_IDS.RECIPE_LASAGNA,
          instanceId: MOCK_IDS.RECIPE_LASAGNA,
          workflowId: 'recipe-import',
          taskName: 'extract-recipe',
          processorName: 'RecipeExtractionProcessor',
          status: 'Failed',
          retryCount: 1,
          errorMessage: 'The extractor returned no steps.',
          stackTrace: 'System.InvalidOperationException: missing steps',
          createdAt: FIXED_E2E_TIMESTAMP,
          updatedAt: FIXED_E2E_TIMESTAMP,
        },
      }),
    });
  });

  await page.route('**/api/workflows/tasks/*/reset', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { success: true } }),
    });
  });

  await page.route('**/api/workflows/resume-paused', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ data: { resumedWorkflows: 0, resumedTasks: 0, skipped: [] } }),
    });
  });

  await page.route('**/api/workflows/active', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  await page.route('**/api/workflows/*/trigger', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const workflow = new URL(route.request().url()).pathname.split('/').at(-2);
    if (
      ctx.recoveryOptions.demoMode &&
      ['demo-capture', 'demo-restore', 'sync-from-disk', 'recipes-import'].includes(workflow!)
    )
      return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ instanceId: MOCK_IDS.RECIPE_LASAGNA }),
    });
  });
}
