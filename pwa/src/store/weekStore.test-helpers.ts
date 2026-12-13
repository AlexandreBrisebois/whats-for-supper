import { vi } from 'vitest';
import { useWeekStore, type UILocalScheduleDay } from './weekStore';
import { usePlannerStore } from './plannerStore';
import { useDiscoveryStore } from './discoveryStore';
import {
  assignRecipeToDay,
  getSchedule,
  getSmartDefaults,
  moveRecipe,
  removeRecipeFromDay,
} from '@/lib/api/planner';
import { mealPlan } from '@/lib/planner/supperPlan';

export const calendar = {
  timeZone: 'UTC',
  today: '2025-01-06',
  capturedAtUtc: '2025-01-06T12:00:00Z',
  currentWeekStartDate: '2025-01-06',
  referenceWeekStartDate: '2025-01-06',
  nextDayAtUtc: '2025-01-07T00:00:00Z',
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected item at index ${index}`);
  return item;
}

export function makeDay(overrides: Partial<UILocalScheduleDay> = {}): UILocalScheduleDay {
  return {
    date: '2025-01-06',
    day: 'Mon',
    recipe: undefined,
    _uiId: 'test-ui-id',
    ...overrides,
    // every real day carries a plan; derive it for fixtures that only name a recipe
    ...(overrides.recipe && !overrides.plan ? { plan: mealPlan(overrides.recipe) } : {}),
  };
}

export function makeScheduleDays(days: Partial<UILocalScheduleDay>[] = [], revision = 0) {
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    calendar,
    weekStartDate: '2025-01-06',
    votingRoundId: null,
    weekOffset: 0,
    groceryListVersion: '1',
    locked: false,
    status: 0,
    revision,
    days: days.map((d, i) => ({
      date: d.date ?? `2025-01-0${i + 6}`,
      day: d.day ?? dayNames[i % 7],
      plan:
        d.plan ??
        (d.recipe
          ? { kind: 'meal', dishes: [{ role: 'main', recipe: d.recipe }] }
          : { kind: 'empty' }),
      ...(d.status !== undefined ? { status: d.status } : {}),
      ...(d.occurrenceId !== undefined ? { occurrenceId: d.occurrenceId } : {}),
    })),
  } as any;
}

// ─── Reset store before each test ────────────────────────────────────────────

export function resetWeekStoreTestState() {
  vi.clearAllMocks();
  vi.mocked(getSchedule).mockReset().mockResolvedValue(undefined);
  vi.mocked(assignRecipeToDay).mockReset().mockResolvedValue(undefined);
  vi.mocked(removeRecipeFromDay).mockReset().mockResolvedValue(undefined);
  vi.mocked(moveRecipe).mockReset().mockResolvedValue(undefined);
  vi.mocked(getSmartDefaults).mockReset().mockResolvedValue(null);
  useDiscoveryStore.setState({ session: null, sessionStatus: 'unknown' });
  useWeekStore.setState({
    calendar,
    calendarAnchor: null,
    calendarError: null,
    pendingCalendarAction: null,
    weekStartDate: '2025-01-06',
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
    authoritativeGroceryChecks: {},
    groceryExtras: [],
    pendingGroceryExtraIds: new Set(),
    status: 0,
    isLoading: false,
    lastSyncedAt: null,
  } as any);
  usePlannerStore.setState({
    groceryState: {},
    isDragActive: false,
  });
}
