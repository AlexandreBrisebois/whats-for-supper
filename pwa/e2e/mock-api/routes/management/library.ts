import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import { refuseDemoManagement } from '../../supper-servings';
import type { MockCommonContext } from '../../context';

export async function registerLibraryMaintenanceRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/management/sync/to-disk', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Sync to disk task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
      }),
    });
  });

  await page.route('**/api/management/search-status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ctx.searchStatusState),
    });
  });

  await page.route('**/api/management/discovery-status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ctx.discoveryStatusState),
    });
  });

  await page.route('**/api/management/search/reindex', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    let force = false;
    try {
      const body = route.request().postDataJSON() as { force?: boolean } | null;
      force = Boolean(body?.force);
    } catch {
      force = false;
    }
    if (ctx.searchStatusState.activeIndexingJobs > 0) {
      return ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({
          message: 'Search index backfill is already running in the background.',
          queued: false,
        }),
      });
    }
    const delta = force
      ? ctx.searchStatusState.totalReadyRecipes
      : Math.max(
          0,
          ctx.searchStatusState.totalReadyRecipes - ctx.searchStatusState.enrichedRecipes
        );
    ctx.searchStatusState = {
      ...ctx.searchStatusState,
      activeIndexingJobs: ctx.searchStatusState.activeIndexingJobs + Math.max(1, delta),
    };
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Search index backfill triggered in the background.',
        queued: true,
      }),
    });
  });

  await page.route('**/api/management/recipes/enrich', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Recipe enrichment queued.',
        queuedCount: 0,
        categorizeQueued: 0,
        focusesQueued: 0,
        heroQueued: 0,
      }),
    });
  });

  await page.route('**/api/recipes/*/reindex', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const id = route.request().url().split('/api/recipes/')[1]?.split('/')[0];
    const match = ctx.browseRecipes.find((r) => r.id === id);
    if (!match) {
      return ctx.fulfill(route, {
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Recipe not found.' }),
      });
    }
    if (!match.isReady) {
      return ctx.fulfill(route, {
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Recipe is not ready for search indexing.' }),
      });
    }
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Recipe queued for search reindex.', queued: true }),
    });
  });

  await page.route('**/api/management/sync/from-disk', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Sync from disk task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
      }),
    });
  });

  await page.route('**/api/management/recipes/export', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Recipe export task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
        exportId: 'recipes-mock-export',
      }),
    });
  });

  await page.route('**/api/management/recipes/import', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Recipe import task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
      }),
    });
  });

  await page.route('**/api/management/recipes/rebuild', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Corpus rebuild task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
      }),
    });
  });

  await page.route('**/api/management/recipes/rebuild/status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        total: 0,
        v3Ready: 0,
        legacy: 0,
        inProgress: 0,
        failed: 0,
        failedRecipes: [],
      }),
    });
  });
}
