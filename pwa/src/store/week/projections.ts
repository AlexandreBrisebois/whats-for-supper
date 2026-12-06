import { absoluteMonday } from '@/lib/deployment-calendar';
import { getSchedule, getSmartDefaults, type ScheduleDay } from '@/lib/api/planner';
import {
  emptyPlan,
  headlineDish,
  mealPlan,
  resolveDayPlan,
  type SupperPlan,
} from '@/lib/planner/supperPlan';
import type {
  GroceryExtraDto,
  GroceryLineItemDto,
  NonCookingPlanDto,
  ScheduleRecipeDto,
  SupperPlanDto,
  SupperPreparation,
} from '@/lib/api/generated/models';
import { useDiscoveryStore } from '@/store/discoveryStore';
import type {
  PendingScheduleMutation,
  PinnedCurrentWeek,
  TodayProjection,
  UILocalScheduleDay,
  WeekState,
} from './types';

export const generateUiId = (): string =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).substring(7);

export function readRevision(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function isStaleRevision(revision: unknown, acceptedRevision: number): boolean {
  const rev = readRevision(revision);
  return rev !== null && rev < acceptedRevision;
}

export function nextRevision(revision: unknown, acceptedRevision: number): number {
  const rev = readRevision(revision);
  return rev !== null ? Math.max(acceptedRevision, rev) : acceptedRevision;
}

export function hasPendingMutationsForWeek(
  pending: Record<string, PendingScheduleMutation>,
  weekStartDate: string | null
): boolean {
  const entries = Object.values(pending);
  if (entries.length === 0) return false;
  if (!weekStartDate) return true;
  return entries.some((m) => m.weekStartDate === null || m.weekStartDate === weekStartDate);
}

export function mondayOfDate(dateStr: string): string | null {
  const parsed = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  const d = new Date(parsed);
  const diff = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}

export function buildPinnedDays(
  scheduleData: { days?: ScheduleDay[] | null },
  existingDays?: UILocalScheduleDay[]
): UILocalScheduleDay[] {
  if (!scheduleData.days) return [];
  return scheduleData.days.map((day: any, index: number) => {
    const stableUiId = existingDays?.[index]?._uiId ?? generateUiId();
    const plan = resolveDayPlan(day);
    const recipe = headlineDish(plan)?.recipe ?? undefined;
    return {
      ...day,
      plan,
      recipe,
      _uiId: stableUiId,
      _isPending: false,
    };
  });
}

export function updateSlotInDays(
  days: UILocalScheduleDay[],
  update: {
    date: string;
    plan?: SupperPlan | SupperPlanDto | null;
    recipe?: any;
    status: number;
    nonCooking?: NonCookingPlanDto | null;
    occurrenceId?: string | null;
    preparation?: SupperPreparation | null;
  }
): UILocalScheduleDay[] {
  const { date, occurrenceId, preparation, status } = update;
  const plan = resolveDayPlan(update);
  const recipe = headlineDish(plan)?.recipe ?? undefined;
  return days.map((d) =>
    String(d.date) === date
      ? {
          ...d,
          plan,
          recipe,
          occurrenceId: (occurrenceId as any) ?? null,
          preparation: preparation ?? null,
          status,
          _isPending: false,
        }
      : d
  );
}

export function upsertTodaySlotInPinned(
  pinned: PinnedCurrentWeek | null,
  weekStartDate: string | null,
  update: {
    date: string;
    plan?: SupperPlan | SupperPlanDto | null;
    recipe?: any;
    status: number;
    nonCooking?: NonCookingPlanDto | null;
    occurrenceId?: string | null;
    preparation?: SupperPreparation | null;
  },
  revision: number
): PinnedCurrentWeek | null {
  const monday = pinned?.weekStartDate ?? weekStartDate ?? mondayOfDate(update.date);
  if (!monday) return pinned;
  const plan = resolveDayPlan(update);
  const recipe = headlineDish(plan)?.recipe ?? undefined;
  const existing = pinned?.days ?? [];
  const hasDate = existing.some((d) => String(d.date) === update.date);
  const nextDays = hasDate
    ? updateSlotInDays(existing, { ...update, plan })
    : [
        ...existing,
        {
          date: update.date as any,
          day: '',
          _uiId: generateUiId(),
          plan,
          recipe,
          occurrenceId: (update.occurrenceId as any) ?? null,
          preparation: update.preparation ?? null,
          status: update.status,
          _isPending: false,
        } as UILocalScheduleDay,
      ];
  return {
    weekStartDate: monday,
    status: pinned?.status ?? 0,
    locked: pinned?.locked ?? false,
    votingRoundId: pinned?.votingRoundId ?? null,
    days: nextDays,
    revision,
  };
}

const fallbackTodayPlanCache = new WeakMap<
  UILocalScheduleDay,
  { plan: SupperPlan; currentRecipe: ScheduleRecipeDto | null }
>();

export function selectTodayState(state: WeekState): TodayProjection {
  const today = state.calendar?.today ?? null;
  let todayDay: UILocalScheduleDay | undefined;
  if (today) {
    if (state.pinnedCurrentWeek?.days?.length) {
      todayDay = state.pinnedCurrentWeek.days.find((d) => String(d.date) === today);
    } else if (
      state.schedule.length > 0 &&
      (!state.calendar?.currentWeekStartDate ||
        !state.weekStartDate ||
        state.weekStartDate === state.calendar.currentWeekStartDate)
    ) {
      todayDay = state.schedule.find((d) => String(d.date) === today);
    }
  }
  const status: 0 | 2 | 3 = todayDay?.status === 2 ? 2 : todayDay?.status === 3 ? 3 : 0;
  let plan: SupperPlan = emptyPlan();
  let currentRecipe: ScheduleRecipeDto | null = null;
  if (todayDay && !todayDay._isPending) {
    if (todayDay.plan) {
      plan = todayDay.plan;
      currentRecipe = todayDay.recipe ?? headlineDish(todayDay.plan)?.recipe ?? null;
    } else {
      let cached = fallbackTodayPlanCache.get(todayDay);
      if (!cached) {
        const resolved = resolveDayPlan(todayDay);
        cached = {
          plan: resolved,
          currentRecipe: headlineDish(resolved)?.recipe ?? null,
        };
        fallbackTodayPlanCache.set(todayDay, cached);
      }
      plan = cached.plan;
      currentRecipe = cached.currentRecipe;
    }
  }

  return {
    plan,
    currentRecipe,
    occurrenceId: todayDay?.occurrenceId ? String(todayDay.occurrenceId) : null,
    preparation: todayDay?.preparation ?? null,
    status,
    skipCookedCelebration: state.skipCookedCelebration,
    calendar: state.calendar,
    calendarAnchor: state.calendarAnchor,
    calendarVersion: state.calendarVersion,
    calendarError: state.calendarError,
    pendingCalendarAction: state.pendingCalendarAction,
    isLoading: state.isLoading,
  };
}

export const reconcileExtras = (
  existing: GroceryExtraDto[],
  incoming: GroceryExtraDto[],
  pending: Set<string>,
  selectedWeek: string | null,
  currentWeek: string | null
) => {
  // Checked incoming rows still carry a version that can lose to a newer unchecked row.
  const eligibleIncoming = eligibleExtras(incoming, selectedWeek, currentWeek, true).filter(
    (item) => !item.id || !pending.has(item.id)
  );
  const byId = new Map(eligibleIncoming.filter((item) => item.id).map((item) => [item.id!, item]));
  const preserved = eligibleExtras(existing, selectedWeek, currentWeek).filter((item) => {
    if (!item.id) return true;
    if (pending.has(item.id)) return true;
    const next = byId.get(item.id);
    return next !== undefined && (item.version ?? 0) > (next.version ?? 0);
  });
  const ids = new Set(preserved.map((item) => item.id));
  return eligibleExtras(
    [...preserved, ...eligibleIncoming.filter((item) => !ids.has(item.id))],
    selectedWeek,
    currentWeek
  );
};

export const extraIsEligibleForView = (
  extra: GroceryExtraDto,
  selectedWeek: string | null,
  currentWeek: string | null,
  includeChecked = false
) => {
  const selected = absoluteMonday(selectedWeek);
  const current = absoluteMonday(currentWeek);
  const occurrence = absoluteMonday(String(extra.occurrenceWeekStartDate ?? ''));
  if (!selected || !current || !occurrence) return false;
  if (occurrence === selected && selected <= current) return true;
  return selected > current && occurrence === current && (includeChecked || !extra.checked);
};

export const eligibleExtras = (
  extras: GroceryExtraDto[],
  selectedWeek: string | null,
  currentWeek: string | null,
  includeChecked = false
) =>
  extras.filter((extra) =>
    extraIsEligibleForView(extra, selectedWeek, currentWeek, includeChecked)
  );

/**
 * Merges schedule data with optional smart defaults into UILocalScheduleDay[].
 */
export function buildScheduleDays(
  scheduleData: NonNullable<Awaited<ReturnType<typeof getSchedule>>>,
  defaultsData?: Awaited<ReturnType<typeof getSmartDefaults>>,
  existingDays?: UILocalScheduleDay[]
): UILocalScheduleDay[] {
  if (!scheduleData.days) return [];
  const session = useDiscoveryStore.getState().session;
  if (
    session?.smartDefaults &&
    absoluteMonday(session.weekStartDate) === absoluteMonday(scheduleData.weekStartDate)
  )
    defaultsData =
      scheduleData.status === 1 && session.roundId === scheduleData.votingRoundId
        ? session.smartDefaults
        : undefined;

  const defaultsByDayIndex = new Map(
    defaultsData?.preSelectedRecipes?.map((r) => [r.dayIndex, r]) ?? []
  );

  return scheduleData.days.map((day: any, index: number) => {
    const stableUiId = existingDays?.[index]?._uiId ?? generateUiId();
    const plan = resolveDayPlan(day);
    const dish = headlineDish(plan);

    if (dish) {
      return { ...day, plan, recipe: dish.recipe, _uiId: stableUiId };
    }

    if (plan.kind === 'notCooking' || plan.kind === 'mystery' || plan.kind === 'hosting') {
      return {
        ...day,
        plan,
        recipe: undefined,
        _isPending: false,
        _uiId: stableUiId,
      };
    }

    const smartDefault = defaultsByDayIndex.get(index);
    if (smartDefault) {
      const defaultRecipe: ScheduleRecipeDto = {
        id: smartDefault.recipeId ?? '',
        name: smartDefault.name ?? '',
        image: smartDefault.heroImageUrl ?? '',
        voteCount: smartDefault.voteCount ?? 0,
      };
      return {
        ...day,
        plan: mealPlan(defaultRecipe),
        recipe: defaultRecipe,
        _uiId: stableUiId,
        _isPending: true,
        _voteCount: smartDefault.voteCount,
        _unanimousVote: smartDefault.unanimousVote,
      };
    }

    return { ...day, plan: emptyPlan(), recipe: undefined, _uiId: stableUiId };
  });
}

export function removeRecipeFromGroceryItems(
  groceryItems: GroceryLineItemDto[],
  recipeId: string | undefined
): GroceryLineItemDto[] {
  if (!recipeId) return groceryItems;

  return groceryItems
    .map((item) => {
      const remainingRecipeIds = (item.recipeIds ?? []).filter((id) => id !== recipeId);
      return {
        ...item,
        recipeIds: remainingRecipeIds,
      };
    })
    .filter((item) => (item.recipeIds ?? []).length > 0);
}
