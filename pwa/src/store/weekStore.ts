import { useShallow } from 'zustand/react/shallow';
import { create } from 'zustand';
import { createCalendarActions } from './week/calendarActions';
import { createGroceryActions } from './week/groceryActions';
import { createWeekMutationCoordinator } from './week/mutationCoordinator';
import { selectTodayState } from './week/projections';
import { createScheduleActions } from './week/scheduleActions';
import { createSseActions } from './week/sseActions';
import { createTonightActions } from './week/tonightActions';
import type {
  PendingCalendarAction,
  PendingScheduleMutation,
  PinnedCurrentWeek,
  TodayProjection,
  UILocalScheduleDay,
  WeekState,
} from './week/types';

export type {
  PendingCalendarAction,
  PendingScheduleMutation,
  PinnedCurrentWeek,
  TodayProjection,
  UILocalScheduleDay,
  WeekState,
};
export { selectTodayState };

export const useWeekStore = create<WeekState>((set, get) => {
  const coord = createWeekMutationCoordinator(set, get);

  return {
    ingredientProjectionUpdate: undefined,
    calendar: null,
    calendarAnchor: null,
    calendarVersion: 0,
    calendarError: null,
    pendingCalendarAction: null,
    weekStartDate: null,
    votingRoundId: null,
    weekOffset: 0,
    schedule: [],
    pinnedCurrentWeek: null,
    acceptedRevision: 0,
    demoGeneration: null,
    skipCookedCelebration: false,
    pendingMutations: {},
    deferredWeekSnapshot: null,

    groceryItems: [],
    groceryListVersion: null,
    groceryVersionWeek: null,
    groceryPresentationEpoch: null,
    groceryPresentationVersion: null,
    authoritativeGroceryChecks: {},
    groceryExtras: [],
    pendingGroceryExtraIds: new Set(),
    status: 0,
    isLoading: false,
    lastSyncedAt: null,

    ...createCalendarActions(set, get, coord),
    ...createScheduleActions(set, get, coord),
    ...createGroceryActions(set, get),
    ...createTonightActions(set, get, coord),
    ...createSseActions(set, get, coord),
  };
});

export function useTodayPlan(): TodayProjection {
  return useWeekStore(useShallow(selectTodayState));
}

if (typeof window !== 'undefined') {
  (window as any).__weekStore = useWeekStore;
  (window as any).__selectTodayState = selectTodayState;
}
