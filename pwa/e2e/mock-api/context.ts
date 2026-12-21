import type { Page } from '@playwright/test';
import type { CalendarContext } from '../../src/lib/deployment-calendar';
import { builders } from '../../src/testing/builders';
import { mockSupperServings } from './supper-servings';
import type { SetupCommonRecoveryOptions } from './options';
import { type MockCoreState, createCoreState } from './core/state';
import { type MockCaptureState, createCaptureState } from './captures/state';
import { type MockFamilyState, createFamilyState } from './family/state';
import { type MockManagementState, createManagementState } from './management/state';
import { type MockRecipeState, createRecipeState } from './recipes/state';
import { type MockGroceryState, createGroceryState } from './grocery/state';
import { type MockScheduleState, createScheduleState } from './schedule/state';
import { type MockVotingState, createVotingState } from './voting/state';
import { type MockHostingState, createHostingState } from './hosting/state';

export interface MockCommonContext
  extends
    MockCoreState,
    MockCaptureState,
    MockFamilyState,
    MockManagementState,
    MockRecipeState,
    MockGroceryState,
    MockScheduleState,
    MockVotingState,
    MockHostingState {
  page: Page;
  calendarContext: CalendarContext | undefined;
  recoveryOptions: SetupCommonRecoveryOptions;
  servingMock: Awaited<ReturnType<typeof mockSupperServings>>;
  aiStatus: 'unconfigured' | 'paused' | 'active';
  aiPausedReason: 'limit_reached' | 'service_unavailable' | null;
}

export async function createMockCommonContext(
  page: Page,
  calendarContext: CalendarContext | undefined,
  recoveryOptions: SetupCommonRecoveryOptions
): Promise<MockCommonContext> {
  const ctx = { page, calendarContext, recoveryOptions } as MockCommonContext;
  const extendedOptions = recoveryOptions as SetupCommonRecoveryOptions & {
    aiStatus?: 'unconfigured' | 'paused' | 'active';
    aiPausedReason?: 'limit_reached' | 'service_unavailable' | null;
  };
  ctx.aiStatus = extendedOptions.aiStatus ?? 'active';
  ctx.aiPausedReason =
    ctx.aiStatus === 'paused' ? (extendedOptions.aiPausedReason ?? 'limit_reached') : null;
  Object.assign(ctx, createCoreState(ctx));
  Object.assign(ctx, createCaptureState(ctx));
  Object.assign(ctx, createFamilyState());
  Object.assign(ctx, createManagementState(ctx));
  Object.assign(ctx, createRecipeState(ctx));
  Object.assign(ctx, createGroceryState(ctx));
  Object.assign(ctx, createScheduleState(ctx));
  Object.assign(ctx, createVotingState(ctx));
  Object.assign(ctx, createHostingState());

  ctx.servingMock = await mockSupperServings(page, ctx.makeSchedule, {
    rowState: ctx.groceryRows,
    bumpRevision: () => ++ctx.scheduleRevision,
    ...recoveryOptions.supperServings,
    get delayed() {
      return recoveryOptions.supperServings?.delayed;
    },
    get failRefresh() {
      return recoveryOptions.supperServings?.failRefresh;
    },
    readFamilyCount: ctx.readFamilyCount,
    readRecipe: (id) => builders.recipe({ id, ...ctx.recipeUpdates.get(id) }),
    checkState: {
      read: (week) => ({ ...(ctx.groceryChecks.get(week) ?? {}) }),
      write: (week, checks) => {
        ctx.groceryChecks.set(week, checks);
      },
    },
  });

  return ctx;
}
