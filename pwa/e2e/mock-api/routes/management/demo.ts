import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import { refuseDemoManagement } from '../../supper-servings';
import { FIXED_E2E_TIMESTAMP } from '../../schedule/plans';
import type { MockCommonContext } from '../../context';

export async function registerDemoManagementRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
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
}
