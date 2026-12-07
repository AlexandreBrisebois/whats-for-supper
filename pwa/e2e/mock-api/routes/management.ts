import type { Route } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { type RecipeDto, type RecoveryResult } from '../../../src/lib/api/generated/models/index';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import type { MockCommonContext, MockScheduleEntry } from '../context';
import { FIXED_E2E_TIMESTAMP } from '../plan-helpers';
import { refuseDemoManagement } from '../supper-servings';

export async function registerManagementAndWorkflowRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  // Exact recovery is separate from the legacy merge mocks. Persist supported mock
  // facts, not live round identities; ordinary reads observe restored membership.
  type SavedRecovery = {
    members: typeof ctx.familyMembers;
    portions: ReturnType<typeof ctx.servingMock.captureSnapshot>;
    updates: Array<[string, Partial<RecipeDto>]>;
    schedule: Array<[string, MockScheduleEntry]>;
    weeks: Array<[string, number]>;
    interest: Array<[string, { recipeId: string; week: string; count: number; selected: boolean }]>;
  };
  const recoverySnapshots = new Map<string, SavedRecovery>();
  let recoverySequence = 0;
  let restoredSnapshot: string | undefined;
  const recoveryReply = (route: Route, status: number, body: RecoveryResult) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const recoveryBusy = (route: Route) =>
    recoveryReply(route, 409, {
      state: 'busy',
      message: 'Recovery is coordinating household operations.',
    });

  let recoveryDestinationSequence = 0;
  let recoveryGeneration: string | null = null;
  const fixtureHash = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const recoveryDestination = () =>
    ctx.recoveryOptions.recoveryDestination?.() ?? {
      version: 1,
      revision: fixtureHash(['recovery-destination', recoveryDestinationSequence]),
      generation: recoveryGeneration,
      membershipSha256: null,
      overridesSha256: fixtureHash([]),
      historySha256: fixtureHash([]),
      documents: [],
    };
  await page.route('**/api/management/recovery/restore/*/preflight', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    if (ctx.recoveryOptions.busy) return recoveryBusy(route);
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!;
    const saved = recoverySnapshots.get(id);
    if (!saved)
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Snapshot manifest is missing.',
      });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        snapshotId: id,
        manifestSha256: fixtureHash(saved),
        destination: recoveryDestination(),
        requiresExpectedDestinationRevision:
          ctx.recoveryOptions.recoveryRequiresExpectedDestinationRevision ?? false,
      }),
    });
  });
  await page.route('**/api/management/recovery/snapshots', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.busy) return recoveryBusy(route);
    const snapshotId =
      MOCK_IDS.RECOVERY_SNAPSHOT.slice(0, -12) + String(++recoverySequence).padStart(12, '0');
    recoverySnapshots.set(
      snapshotId,
      structuredClone({
        members: ctx.familyMembers,
        portions: ctx.servingMock.captureSnapshot(),
        updates: [...ctx.recipeUpdates],
        schedule: [...ctx.scheduleEntries],
        weeks: [...ctx.weekStatuses],
        interest: [...ctx.history],
      })
    );
    return recoveryReply(route, 200, {
      state: 'completed',
      message: 'Independent snapshot published.',
      snapshotId,
    });
  });
  await page.route('**/api/management/recovery/restore/*', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.busy) return recoveryBusy(route);
    const id = new URL(route.request().url()).pathname.split('/').pop()!;
    const saved = recoverySnapshots.get(id);
    if (!saved)
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Snapshot manifest is missing.',
      });
    let body: unknown;
    try {
      body = route.request().postDataJSON();
    } catch {
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Restore request is malformed.',
      });
    }
    if (
      body != null &&
      (typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).some((key) => key !== 'expectedDestinationRevision'))
    )
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Restore request is malformed.',
      });
    const expected = (body as { expectedDestinationRevision?: unknown } | null)
      ?.expectedDestinationRevision;
    if (expected != null && (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)))
      return recoveryReply(route, 400, {
        state: 'invalid',
        message: 'Restore destination revision is malformed.',
      });
    if (
      (ctx.recoveryOptions.recoveryRequiresExpectedDestinationRevision && expected == null) ||
      (expected != null && expected !== recoveryDestination().revision)
    )
      return recoveryReply(route, 409, {
        state: 'destination-conflict',
        message: 'Restore destination authority changed.',
      });
    const restored = structuredClone(saved);
    ctx.familyMembers.splice(0, ctx.familyMembers.length, ...restored.members);
    ctx.recipeUpdates.clear();
    restored.updates.forEach(([key, value]) => ctx.recipeUpdates.set(key, value));
    ctx.scheduleEntries.clear();
    restored.schedule.forEach(([key, value]) => ctx.scheduleEntries.set(key, value));
    ctx.weekStatuses.clear();
    restored.weeks.forEach(([key, value]) => ctx.weekStatuses.set(key, value));
    ctx.history.clear();
    restored.interest.forEach(([key, value]) => ctx.history.set(key, value));
    ctx.servingMock.restoreSnapshot(restored.portions);
    ctx.liveVotes.clear();
    ctx.roundIds.clear();
    ctx.closeReceipts.clear();
    ctx.requiresIdentity.clear();
    ctx.activeRoundId =
      MOCK_IDS.VOTING_ROUND.slice(0, -12) + String(++ctx.roundSequence).padStart(12, '0');
    ctx.activeRoundWeek = null;
    ctx.historyGeneration++;
    const openWeeks = [...ctx.weekStatuses.values()].filter((status) => status === 1).length;
    for (const [week, status] of ctx.weekStatuses) {
      ctx.requiresIdentity.add(week);
      if (status === 1 && openWeeks === 1) {
        ctx.activeRoundWeek = week;
        ctx.roundIds.set(week, ctx.activeRoundId);
      }
    }
    restoredSnapshot = id;
    const generation = randomUUID();
    recoveryGeneration = generation.replaceAll('-', '');
    ctx.groceryRows.advanceGeneration(generation);
    recoveryDestinationSequence++;
    return recoveryReply(route, 200, {
      state: 'completed',
      message: 'Exact state restored.',
      snapshotId: id,
    });
  });
  await page.route('**/api/management/recovery/resume', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.busy) return recoveryBusy(route);
    return recoveryReply(route, 200, {
      state: 'available',
      message: 'No interrupted restore.',
      snapshotId: restoredSnapshot,
    });
  });
  await page.route('**/api/management/recovery/status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return recoveryReply(route, 200, {
      state: 'available',
      message: 'Online recovery configured.',
      snapshotId: restoredSnapshot,
    });
  });
  if (ctx.recoveryOptions.busy) {
    await page.route('**/api/**', async (route) => {
      if (
        ['GET', 'HEAD'].includes(route.request().method()) ||
        new URL(route.request().url()).pathname.startsWith('/api/management/recovery/')
      )
        return route.fallback();
      return ctx.fulfill(route, {
        status: 503,
        headers: { 'Retry-After': '5' },
        contentType: 'application/json',
        body: JSON.stringify({
          errorCode: 'RECOVERY_BUSY',
          message: 'Retry after recovery coordination.',
        }),
      });
    });
  }

  // POST /api/management/sync/to-disk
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

  // GET /api/management/search-status
  await page.route('**/api/management/search-status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ctx.searchStatusState),
    });
  });

  // GET /api/management/discovery-status
  await page.route('**/api/management/discovery-status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(ctx.discoveryStatusState),
    });
  });

  // POST /api/management/backfill-search
  await page.route('**/api/management/backfill-search', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    let force = false;
    try {
      const body = route.request().postDataJSON() as { force?: boolean } | null;
      force = Boolean(body?.force);
    } catch {
      force = false;
    }
    const delta = force
      ? ctx.searchStatusState.totalReadyRecipes
      : Math.max(
          0,
          ctx.searchStatusState.totalReadyRecipes - ctx.searchStatusState.enrichedRecipes
        );
    ctx.searchStatusState = {
      ...ctx.searchStatusState,
      activeIndexingJobs: ctx.searchStatusState.activeIndexingJobs + delta,
    };
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Search index backfill triggered in the background.' }),
    });
  });

  // POST /api/recipes/{id}/reindex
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

  // POST /api/management/sync/from-disk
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

  // POST /api/management/recipes/export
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

  // POST /api/management/recipes/import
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

  // POST /api/management/demo-capture
  await page.route('**/api/management/demo-capture', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Demo capture task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
      }),
    });
  });

  // POST /api/management/demo-restore
  await page.route('**/api/management/demo-restore', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.demoMode) return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        message: 'Demo restore task enqueued.',
        taskId: MOCK_IDS.RECIPE_LASAGNA,
      }),
    });
  });

  // GET /api/management/status
  await page.route('**/api/management/status', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        workflowId: MOCK_IDS.RECIPE_LASAGNA,
        workflowType: 'demo-restore',
        status: 0,
        createdAt: FIXED_E2E_TIMESTAMP,
        updatedAt: FIXED_E2E_TIMESTAMP,
        demoSnapshotReady: true,
        demoSnapshotMissing: [],
        demoRestoreSeederHealthy: ctx.recoveryOptions.demoMode ?? false,
        demoRestoreSeederErrorCode: ctx.recoveryOptions.demoMode ? null : 'DEMO_DISABLED',
        demoRestoreCronValid: true,
        demoSnapshotErrorCode: null,
        demoBaselineId: MOCK_IDS.RECIPE_LASAGNA,
        demoRecoveryState: 'available',
        demoNextRestoreAt: ctx.recoveryOptions.demoMode ? FIXED_E2E_TIMESTAMP : null,
        demoLastResetTaskId: MOCK_IDS.RECIPE_LASAGNA,
        demoLastResetStatus: 'Completed',
      }),
    });
  });

  // GET /api/workflows/instances/{instanceId}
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

  // GET /api/workflows/tasks/{taskId}/diagnostics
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

  // POST /api/workflows/tasks/{taskId}/reset
  await page.route('**/api/workflows/tasks/*/reset', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.recoveryOptions.busy)
      return ctx.fulfill(route, {
        status: 503,
        headers: { 'Retry-After': '5' },
        contentType: 'application/json',
        body: JSON.stringify({
          errorCode: 'RECOVERY_BUSY',
          message: 'Retry after recovery coordination.',
        }),
      });
    const taskId = new URL(route.request().url()).pathname.split('/').at(-2)!;
    if (ctx.recoveryOptions.demoMode && ctx.recoveryOptions.demoManagementTaskIds?.includes(taskId))
      return refuseDemoManagement(route);
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { success: true } }),
    });
  });

  // GET /api/workflows/active
  await page.route('**/api/workflows/active', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    });
  });

  // POST /api/workflows/{workflowId}/trigger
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
