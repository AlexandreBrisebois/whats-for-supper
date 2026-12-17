import type { Page } from '@playwright/test';
import type { CalendarContext } from '../src/lib/deployment-calendar';
import { builders, currentMonday, toDateStr } from '../src/testing/builders';
import { MOCK_IDS } from '../src/testing/mock-ids';
import { runAsDefaultRoutes } from './fixtures';
import { createMockCommonContext } from './mock-api/context';
import { type SetupCommonRecoveryOptions } from './mock-api/options';
import { mockFeatureFlags } from './mock-api/feature-flags';
import { createHostingHelpers } from './mock-api/hosting/helpers';
import { mockNonCookingSchedule } from './mock-api/schedule/non-cooking';
import { planHeadlineRecipe, planNonCooking } from './mock-api/schedule/plans';
import { registerDemoGuardsAndBootstrapRoutes } from './mock-api/routes/bootstrap';
import { registerDiscoveryRoutes } from './mock-api/routes/discovery';
import { registerFamilyRoutes } from './mock-api/routes/family';
import { registerGroceryRoutes } from './mock-api/routes/grocery';
import { registerHostingGuestRoutes } from './mock-api/routes/hosting-guest';
import { registerHostingHostRoutes } from './mock-api/routes/hosting-host';
import { registerManagementAndWorkflowRoutes } from './mock-api/routes/management';
import { registerRecipeRoutes } from './mock-api/routes/recipes';
import { registerScheduleRoutes } from './mock-api/routes/schedule';
import { registerSystemAndCaptureRoutes } from './mock-api/routes/system-capture';
import {
  mockSseWithConnectedSchedule,
  mockSseWithFillTheGapInvalidated,
  mockSseWithGroceryUpdated,
  mockSseWithRecipeReady,
  mockSseWithSlotUpdate,
  mockSseWithVoteUpdated,
  mockSseWithWeekUpdate,
} from './mock-api/sse';
import { mockSupperServings } from './mock-api/supper-servings';

export {
  MOCK_IDS,
  builders,
  currentMonday,
  mockFeatureFlags,
  mockNonCookingSchedule,
  mockSseWithConnectedSchedule,
  mockSseWithFillTheGapInvalidated,
  mockSseWithGroceryUpdated,
  mockSseWithRecipeReady,
  mockSseWithSlotUpdate,
  mockSseWithVoteUpdated,
  mockSseWithWeekUpdate,
  mockSupperServings,
  planHeadlineRecipe,
  planNonCooking,
  toDateStr,
};

export async function setupCommonRoutes(
  page: Page,
  calendarContext?: CalendarContext,
  recoveryOptions: SetupCommonRecoveryOptions = {}
) {
  return runAsDefaultRoutes(page, async () => {
    await mockFeatureFlags(page);
    const ctx = await createMockCommonContext(page, calendarContext, recoveryOptions);
    const hosting = createHostingHelpers(ctx);

    await registerFamilyRoutes(ctx, hosting);
    await registerDiscoveryRoutes(ctx);
    await registerRecipeRoutes(ctx, hosting);
    await registerScheduleRoutes(ctx, hosting);
    await registerGroceryRoutes(ctx);
    await registerManagementAndWorkflowRoutes(ctx);
    await registerSystemAndCaptureRoutes(ctx);

    await registerHostingHostRoutes(ctx, hosting);
    await registerHostingGuestRoutes(ctx, hosting);

    await registerDemoGuardsAndBootstrapRoutes(ctx);

    return {
      ...ctx.servingMock,
      readFamilyCount: ctx.readFamilyCount,
      groceryRows: ctx.groceryRows,
      captureState: {
        getPace: () => ctx.capturePace,
        getActivity: () => ctx.captureActivity,
        getRecordedCaptures: () => ctx.recordedCaptures,
        getBatchFlushCalls: () => ctx.batchFlushCalls,
        getHeroRegenerateRequests: () => ctx.heroRegenerateRequests,
        markCaptureReady: ctx.markCaptureReady,
        emitHeroUpdated: ctx.emitHeroUpdated,
      },
    };
  });
}
