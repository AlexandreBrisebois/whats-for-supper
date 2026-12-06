import { DateOnly, type Guid } from '@microsoft/kiota-abstractions';
import { useShallow } from 'zustand/react/shallow';
import { create } from 'zustand';
import { apiClient } from '@/lib/api/api-client';
import {
  CALENDAR_ERROR,
  CalendarUnavailableError,
  absoluteMonday,
  anchorCalendar,
  calendarAnchorIsFresh,
  calendarDayIndex,
  calendarIdentity,
  calendarTime,
  loadCalendarSnapshot,
  readCalendar,
  weekOffsetFor,
  type CalendarAnchor,
  type CalendarContext,
} from '@/lib/deployment-calendar';
import { groceryPresentation, retainGroceryPresentation } from '@/lib/grocery/presentation';
import {
  groceryVersion,
  overlayGroceryIntents,
  retireGroceryIntents,
} from '@/lib/grocery/rowState';
import {
  assignRecipeToDay,
  getSchedule,
  getSmartDefaults,
  lockSchedule,
  moveRecipe as moveRecipeApi,
  openVoting as openVotingApi,
  removeRecipeFromDay,
  removeSupperDish,
  upsertSupperDish,
  type ScheduleDay,
} from '@/lib/api/planner';
import {
  deriveDishRole,
  emptyPlan,
  headlineDish,
  insertDishOptimistically,
  mealPlan,
  normalizeDishPreparation,
  notCookingPlan,
  planToLegacyNonCooking,
  promoteDishOptimistically,
  removeDishOptimistically,
  resolveDayPlan,
  type HostingPlan,
  type MealPlan,
  type SupperPlan,
} from '@/lib/planner/supperPlan';
import { normalizeSupperPreparation } from '@/lib/api/supper-servings';
import type {
  GroceryExtraDto,
  GroceryLineItemDto,
  NonCookingPlanDto,
  PrepareSupperResult,
  ScheduleDays,
  ScheduleRecipeDto,
  ServingGroceryRefresh,
  SmartDefaultsDto,
  SupperPlanDto,
  SupperPreparation,
} from '@/lib/api/generated/models';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import { t } from '@/locales';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { usePlannerStore } from '@/store/plannerStore';
import { useUiStore } from '@/store/uiStore';

// Re-export the type so the planner page can import it from here
export type UILocalScheduleDay = Omit<ScheduleDay, 'recipe' | 'plan'> & {
  plan?: SupperPlan;
  recipe?: ScheduleRecipeDto | null;
  _uiId: string;
  _isPending?: boolean;
  _voteCount?: number | null;
  _unanimousVote?: boolean | null;
  _userCleared?: boolean;
  status?: number;
};

export interface PinnedCurrentWeek {
  weekStartDate: string;
  status: 0 | 1 | 2;
  locked: boolean;
  votingRoundId: string | null;
  days: UILocalScheduleDay[];
  revision: number;
}

export type PendingCalendarAction =
  | { kind: 'assign'; recipe: { id: string; name: string | null; image: string } }
  | { kind: 'order_in' }
  | null;

export interface PendingScheduleMutation {
  id: string;
  kind: 'move' | 'assign' | 'remove' | 'today_assign' | 'today_status' | 'preparation';
  weekStartDate: string | null;
  startedAt: number;
}

export interface TodayProjection {
  plan: SupperPlan;
  currentRecipe: ScheduleRecipeDto | null;
  occurrenceId: string | null;
  preparation: SupperPreparation | null;
  status: 0 | 2 | 3;
  skipCookedCelebration: boolean;
  calendar: CalendarContext | null;
  calendarAnchor: CalendarAnchor | null;
  calendarVersion: number;
  calendarError: string | null;
  pendingCalendarAction: PendingCalendarAction;
  isLoading: boolean;
}

export interface WeekState {
  /** Latest valid week hint, including a week not currently displayed by Planner. */
  ingredientProjectionUpdate?: { weekStartDate: string; sequence: number };
  calendar: CalendarContext | null;
  calendarAnchor: CalendarAnchor | null;
  calendarVersion: number;
  calendarError: string | null;
  pendingCalendarAction: PendingCalendarAction;
  weekStartDate: string | null;
  votingRoundId: string | null;
  weekOffset: number;
  schedule: UILocalScheduleDay[];
  pinnedCurrentWeek: PinnedCurrentWeek | null;
  acceptedRevision: number;
  demoGeneration: string | null;
  skipCookedCelebration: boolean;
  pendingMutations: Record<string, PendingScheduleMutation>;
  deferredWeekSnapshot: ScheduleDays | null;

  /** Pre-computed grocery items from the API, grouped by section for display */
  groceryItems: GroceryLineItemDto[];
  groceryListVersion: string | null;
  groceryVersionWeek: string | null;
  groceryPresentationEpoch: string | null;
  groceryPresentationVersion: string | null;
  authoritativeGroceryChecks: Record<string, boolean>;
  applyGrocerySnapshot: (
    snapshot: {
      presentationVersion?: string | null;
      presentationEpoch?: string | null;
      weekStartDate?: unknown;
      groceryListVersion?: string | null;
      groceryItems?: GroceryLineItemDto[] | null;
      groceryState?: unknown;
      groceryRefresh?: ServingGroceryRefresh | null;
    },
    authority?: { expectedPresentationEpoch: string | null }
  ) => boolean;
  groceryRefresh?: ServingGroceryRefresh | null;
  /** Identity-bearing household-entered rows, kept separate from recipe groceries. */
  groceryExtras: GroceryExtraDto[];
  pendingGroceryExtraIds: Set<string>;
  /** 0 = Draft, 1 = VotingOpen, 2 = Locked — seeded from WeeklyPlan.Status */
  status: 0 | 1 | 2;
  isLoading: boolean;
  lastSyncedAt: number | null;

  // Calendar actions (shared across Home & Planner)
  calendarIsFresh: () => boolean;
  ensureCalendar: (force?: boolean) => Promise<CalendarContext>;
  invalidateCalendar: () => void;
  retryCalendarAction: () => Promise<void>;

  // Bootstrap & Demo Reset
  hydrateFromBootstrap: (
    week: ScheduleDays,
    calendarStarted?: number,
    calendarReceived?: number
  ) => void;
  resetRevisionBaseline: (generation?: string | null) => void;

  // Displayed-week actions
  init: (weekOffset: number, referenceWeekStartDate?: string) => Promise<void>;
  assignRecipe: (
    dayIndex: number,
    recipe: { id: string; name: string | null; image: string },
    target?: { weekOffset: number; referenceWeekStartDate?: string }
  ) => Promise<void>;
  removeRecipe: (dayIndex: number, date: string) => void;
  addDish: (
    dayIndex: number,
    date: string,
    recipe: ScheduleRecipeDto & { mealTypes?: readonly string[] | null },
    options?: { headline?: boolean }
  ) => Promise<boolean>;
  showDishFirst: (dayIndex: number, date: string, recipeId: string) => Promise<boolean>;
  removeDish: (dayIndex: number, date: string, recipeId: string) => Promise<boolean>;
  reorderLocally: (from: number, to: number, baseSchedule?: UILocalScheduleDay[]) => void;
  commitMove: (from: number, to: number, preDragSnapshot: UILocalScheduleDay[]) => void;
  /** @deprecated Use reorderLocally (for onReorder) + commitMove (for onDragEnd) instead. */
  moveRecipe: (from: number, to: number) => void;
  openVoting: () => Promise<void>;
  closeVoting: () => Promise<void>;
  lockWeek: () => Promise<void>;
  sync: () => Promise<void>;
  syncToday: () => Promise<void>;
  refreshGroceries: () => Promise<void>;
  reclassifyGroceryItem: (normalizedKey: string, section: GrocerySection) => void;
  upsertGroceryExtra: (extra: GroceryExtraDto) => void;
  removeGroceryExtra: (id: string) => void;
  setGroceryExtraPending: (id: string, pending: boolean) => void;
  applyGroceryExtrasUpdate: (weekStartDate: string, extras: GroceryExtraDto[]) => void;
  releaseDeferredSnapshotIfSettled: (validWeek?: boolean) => void;

  // Migrated Tonight domain actions
  assignTonightRecipe: (
    recipe: { id: string; name: string | null; image: string },
    capturedCalendar?: CalendarContext
  ) => void;
  saveRecoveryRecipe: (
    recipe: { id: string; name: string | null; image: string },
    capturedCalendar: CalendarContext
  ) => Promise<void>;
  markCooked: (recipeId: string) => Promise<void>;
  confirmPreparation: (outcome: PrepareSupperResult) => void;
  markOrderedIn: (capturedCalendar?: CalendarContext) => void;

  // SSE-driven actions
  applySnapshot: (schedule: ScheduleDays) => void;
  applySlotUpdate: (update: {
    date: string;
    plan?: SupperPlan | SupperPlanDto | null;
    recipe?: any;
    status: number;
    nonCooking?: NonCookingPlanDto | null;
    occurrenceId?: string | null;
    preparation?: SupperPreparation | null;
    revision?: number;
  }) => void;
  applyVoteUpdate: (update: { recipeId: string; voteCount: number }) => void;
  applySmartDefaultsUpdate: (defaults: SmartDefaultsDto) => void;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const generateUiId = (): string =>
  typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).substring(7);

function readRevision(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isStaleRevision(revision: unknown, acceptedRevision: number): boolean {
  const rev = readRevision(revision);
  return rev !== null && rev < acceptedRevision;
}

function nextRevision(revision: unknown, acceptedRevision: number): number {
  const rev = readRevision(revision);
  return rev !== null ? Math.max(acceptedRevision, rev) : acceptedRevision;
}

function hasPendingMutationsForWeek(
  pending: Record<string, PendingScheduleMutation>,
  weekStartDate: string | null
): boolean {
  const entries = Object.values(pending);
  if (entries.length === 0) return false;
  if (!weekStartDate) return true;
  return entries.some((m) => m.weekStartDate === null || m.weekStartDate === weekStartDate);
}

function mondayOfDate(dateStr: string): string | null {
  const parsed = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  const d = new Date(parsed);
  const diff = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  return d.toISOString().slice(0, 10);
}

function buildPinnedDays(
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

function updateSlotInDays(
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

function upsertTodaySlotInPinned(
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

const reconcileExtras = (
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

const extraIsEligibleForView = (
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

const eligibleExtras = (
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
function buildScheduleDays(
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

function removeRecipeFromGroceryItems(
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

// ─── Store ──────────────────────────────────────────────────────────────────

export const useWeekStore = create<WeekState>((set, get) => {
  let loadingFrame = 0;
  let outstandingMoves = 0;
  let pendingSlotWrites = 0;
  let moveReadGeneration = 0;
  let moveReadInFlight = false;
  let mutationCounter = 0;
  let calendarRefresh: Promise<CalendarContext> | null = null;
  let movementContext: {
    weekOffset: number;
    weekStartDate: string | null;
    referenceWeekStartDate?: string;
  } | null = null;
  let stopWatchingMovement: (() => void) | undefined;

  const beginMutation = (
    kind: PendingScheduleMutation['kind'],
    weekStartDate: string | null
  ): string => {
    const id = `${kind}-${++mutationCounter}`;
    set((state) => ({
      pendingMutations: {
        ...state.pendingMutations,
        [id]: { id, kind, weekStartDate, startedAt: calendarTime.elapsed() },
      },
    }));
    return id;
  };

  const settleMutation = (id: string) => {
    set((state) => {
      if (!(id in state.pendingMutations)) return state;
      const next = { ...state.pendingMutations };
      delete next[id];
      return { pendingMutations: next };
    });
  };

  const retireMovementRead = () => {
    movementContext = null;
    moveReadInFlight = false;
    stopWatchingMovement?.();
    stopWatchingMovement = undefined;
  };

  const reconcileSettledMoves = () => {
    if (!movementContext || outstandingMoves || pendingSlotWrites || moveReadInFlight) return;
    const context = movementContext;
    const state = get();
    if (
      state.weekOffset !== context.weekOffset ||
      state.weekStartDate !== context.weekStartDate ||
      usePlannerStore.getState().currentWeekOffset !== context.weekOffset
    ) {
      retireMovementRead();
      return;
    }
    const planner = usePlannerStore.getState();
    if (planner.isDragActive || Object.keys(state.pendingMutations).length > 0) return;

    const generation = ++moveReadGeneration;
    const schedule = state.schedule;
    moveReadInFlight = true;
    set({ deferredWeekSnapshot: null });

    const ownsRead = () => {
      const current = get();
      const currentPlanner = usePlannerStore.getState();
      return (
        movementContext === context &&
        moveReadGeneration === generation &&
        current.schedule === schedule &&
        current.weekOffset === context.weekOffset &&
        current.weekStartDate === context.weekStartDate &&
        current.calendar?.referenceWeekStartDate === context.referenceWeekStartDate &&
        currentPlanner.currentWeekOffset === context.weekOffset &&
        Object.keys(current.pendingMutations).length === 0 &&
        !currentPlanner.isDragActive
      );
    };

    const refreshFailed = () => {
      if (ownsRead())
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.refreshError',
            'Could not refresh your plan. Please refresh to check your latest changes.'
          ),
        });
    };

    void getSchedule(context.weekOffset, context.referenceWeekStartDate)
      .then((fresh) => {
        if (movementContext !== context || moveReadGeneration !== generation) return;
        const canApply = ownsRead();
        if (!fresh) refreshFailed();
        retireMovementRead();
        if (fresh && canApply) get().applySnapshot(fresh);
      })
      .catch(() => {
        if (movementContext === context && moveReadGeneration === generation) {
          refreshFailed();
          retireMovementRead();
        }
      });
  };

  const finishMovement = (mutationId: string) => {
    outstandingMoves--;
    settleMutation(mutationId);
    reconcileSettledMoves();
  };

  const beginSlotWrite = (
    kind: PendingScheduleMutation['kind'],
    weekStartDate: string | null
  ): string => {
    pendingSlotWrites++;
    ++moveReadGeneration;
    moveReadInFlight = false;
    return beginMutation(kind, weekStartDate);
  };

  const finishSlotWrite = (mutationId: string) => {
    pendingSlotWrites--;
    settleMutation(mutationId);
    reconcileSettledMoves();
  };

  const applyAuthoritativeWeekSnapshot = (fresh: ScheduleDays, targetWeekStart: string | null) => {
    const current = get();
    if (targetWeekStart && current.weekStartDate !== targetWeekStart) return;
    const freshMonday = absoluteMonday(fresh.weekStartDate);
    if (freshMonday && current.weekStartDate && freshMonday !== current.weekStartDate) return;
    if (current.weekStartDate && (current.calendar || readCalendar(fresh.calendar))) {
      current.applySnapshot(fresh);
      return;
    }
    if (fresh.days) {
      set({
        acceptedRevision: nextRevision(fresh.revision, current.acceptedRevision),
        schedule: buildScheduleDays(fresh, undefined, current.schedule),
        ...(Array.isArray(fresh.groceryItems) ? { groceryItems: fresh.groceryItems } : {}),
      });
    }
  };

  const runDishMutation = async (
    dayIndex: number,
    date: string,
    kind: 'assign' | 'remove',
    optimisticPlan: MealPlan | HostingPlan,
    apiCall: () => Promise<ScheduleDay | undefined>,
    removedRecipeId?: string
  ): Promise<boolean> => {
    const { weekOffset, weekStartDate, calendar } = get();
    const reference = calendar?.referenceWeekStartDate;
    const prev = get().schedule;
    const prevPinned = get().pinnedCurrentWeek;
    const prevGroceryItems = get().groceryItems;
    const prevDay = prev[dayIndex];
    const optimisticHeadline = headlineDish(optimisticPlan)?.recipe ?? undefined;

    const next = prev.map((d, i) =>
      i === dayIndex
        ? {
            ...d,
            plan: optimisticPlan,
            recipe: optimisticHeadline,
          }
        : d
    );

    const remainingUsesRemoved =
      removedRecipeId &&
      next.some((d) => {
        const p = resolveDayPlan(d);
        return (
          (p.kind === 'meal' && p.dishes.some((dish) => dish.recipe.id === removedRecipeId)) ||
          (p.kind === 'hosting' &&
            Boolean(p.dishes?.some((dish) => dish.recipe.id === removedRecipeId)))
        );
      });
    const nextGroceryItems =
      removedRecipeId && !remainingUsesRemoved
        ? removeRecipeFromGroceryItems(prevGroceryItems, removedRecipeId)
        : prevGroceryItems;

    const mutationId = beginSlotWrite(kind, weekStartDate);
    let settled = false;
    const settle = () => {
      if (!settled) {
        settled = true;
        finishSlotWrite(mutationId);
      }
    };

    set({
      schedule: next,
      groceryItems: nextGroceryItems,
      ...(prevPinned && prevPinned.days.some((d) => String(d.date) === date)
        ? {
            pinnedCurrentWeek: {
              ...prevPinned,
              days: updateSlotInDays(prevPinned.days, {
                date,
                plan: optimisticPlan,
                recipe: optimisticHeadline,
                status: prevDay?.status ?? 0,
                occurrenceId: prevDay?.occurrenceId ? String(prevDay.occurrenceId) : null,
                preparation: prevDay?.preparation ?? null,
              }),
            },
          }
        : {}),
    });

    try {
      const returnedDay = await apiCall();
      if (returnedDay && get().weekStartDate === weekStartDate) {
        const resolvedReturned = resolveDayPlan(returnedDay);
        const returnedHeadline = headlineDish(resolvedReturned)?.recipe ?? undefined;
        set((state) => ({
          schedule: state.schedule.map((d, i) =>
            i === dayIndex && String(d.date) === date
              ? {
                  ...d,
                  ...returnedDay,
                  status: returnedDay.status ?? d.status,
                  plan: resolvedReturned,
                  recipe: returnedHeadline,
                }
              : d
          ),
          ...(state.pinnedCurrentWeek?.days.some((d) => String(d.date) === date)
            ? {
                pinnedCurrentWeek: {
                  ...state.pinnedCurrentWeek,
                  days: updateSlotInDays(state.pinnedCurrentWeek.days, {
                    date,
                    plan: resolvedReturned,
                    recipe: returnedHeadline,
                    status: returnedDay.status ?? prevDay?.status ?? 0,
                    occurrenceId: returnedDay.occurrenceId
                      ? String(returnedDay.occurrenceId)
                      : null,
                    preparation: returnedDay.preparation ?? null,
                  }),
                },
              }
            : {}),
        }));
      }

      const fresh = await getSchedule(weekOffset, reference).catch(() => undefined);
      settle();
      if (fresh) applyAuthoritativeWeekSnapshot(fresh, weekStartDate);
      return true;
    } catch (error: unknown) {
      if (get().weekStartDate === weekStartDate) {
        set({
          schedule: prev,
          groceryItems: prevGroceryItems,
          pinnedCurrentWeek: prevPinned,
        });
      }
      settle();
      const status = (error as { responseStatusCode?: number } | null | undefined)
        ?.responseStatusCode;
      if (status === 409) {
        const fresh = await getSchedule(weekOffset, reference).catch(() => undefined);
        if (fresh) applyAuthoritativeWeekSnapshot(fresh, weekStartDate);
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.savedPlanChanged',
            'The saved plan has changed. Review this day before making another change.'
          ),
        });
      } else {
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.refreshError',
            'Could not refresh your plan. Please refresh to check your latest changes.'
          ),
        });
      }
      return false;
    } finally {
      settle();
    }
  };

  const applyOwnedSession = () => {
    const session = useDiscoveryStore.getState().session;
    if (
      get().status === 1 &&
      session?.smartDefaults &&
      session.roundId === get().votingRoundId &&
      absoluteMonday(session.weekStartDate) === get().weekStartDate
    )
      get().applySmartDefaultsUpdate(session.smartDefaults);
  };

  const acceptCalendarContext = (
    next: CalendarContext,
    anchor: CalendarAnchor | null,
    scheduleSnapshot?: ScheduleDays | null
  ): boolean => {
    const state = get();
    if (state.calendar?.timeZone === next.timeZone && state.calendar.today > next.today) {
      return false;
    }
    const changed = !state.calendar || calendarIdentity(state.calendar) !== calendarIdentity(next);
    const rev = readRevision(scheduleSnapshot?.revision);
    const snapshotNotStale = rev === null || rev >= state.acceptedRevision;
    const monday = absoluteMonday(scheduleSnapshot?.weekStartDate);
    const nextPinned: PinnedCurrentWeek | null | undefined =
      scheduleSnapshot &&
      snapshotNotStale &&
      monday === next.currentWeekStartDate &&
      !hasPendingMutationsForWeek(state.pendingMutations, monday)
        ? {
            weekStartDate: monday,
            status: (scheduleSnapshot.status ?? 0) as 0 | 1 | 2,
            locked: Boolean(scheduleSnapshot.locked),
            votingRoundId: scheduleSnapshot.votingRoundId ?? null,
            days: buildPinnedDays(scheduleSnapshot, state.pinnedCurrentWeek?.days),
            revision: nextRevision(scheduleSnapshot.revision, state.acceptedRevision),
          }
        : changed && state.pinnedCurrentWeek?.weekStartDate !== next.currentWeekStartDate
          ? null
          : undefined;

    set({
      calendar: next,
      ...(anchor ? { calendarAnchor: anchor } : {}),
      calendarVersion: state.calendarVersion + (changed ? 1 : 0),
      ...(!state.pendingCalendarAction ? { calendarError: null } : {}),
      ...(changed ? { skipCookedCelebration: false } : {}),
      ...(nextPinned !== undefined ? { pinnedCurrentWeek: nextPinned } : {}),
      ...(scheduleSnapshot && snapshotNotStale
        ? { acceptedRevision: nextRevision(scheduleSnapshot.revision, state.acceptedRevision) }
        : {}),
    });
    return true;
  };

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

    applyGrocerySnapshot(snapshot, authority) {
      const week = absoluteMonday(snapshot.weekStartDate);
      const version = groceryVersion(snapshot.groceryListVersion);
      if (!week || week !== get().weekStartDate) return false;
      if (version === null && snapshot.groceryListVersion !== null) return false;
      const previous =
        get().groceryVersionWeek === week ? groceryVersion(get().groceryListVersion) : null;
      const presentation = groceryPresentation(
        snapshot.presentationVersion,
        snapshot.presentationEpoch
      );
      if (!presentation) return false;
      const current = get();
      const priorPresentation =
        current.groceryPresentationEpoch !== null
          ? groceryPresentation(
              current.groceryPresentationVersion ?? undefined,
              current.groceryPresentationEpoch ?? undefined
            )
          : null;
      const changedEpoch =
        priorPresentation !== null && priorPresentation.epoch !== presentation.epoch;
      if (
        changedEpoch &&
        (!authority || authority.expectedPresentationEpoch !== current.groceryPresentationEpoch)
      )
        return false;
      if (!changedEpoch && previous !== null && (version === null || version < previous))
        return false;
      const stalePresentation =
        priorPresentation !== null &&
        !changedEpoch &&
        presentation.version < priorPresentation.version;
      if (stalePresentation && previous === version) return false;
      const raw = snapshot.groceryState as { additionalData?: unknown } | undefined;
      const checks = (raw?.additionalData ?? raw) as Record<string, boolean> | undefined;
      if (
        !checks ||
        typeof checks !== 'object' ||
        Object.values(checks).some((value) => typeof value !== 'boolean')
      )
        return false;
      if (
        version === null &&
        ((snapshot.groceryItems?.length ?? 0) !== 0 || Object.keys(checks).length !== 0)
      )
        return false;
      const known = get().authoritativeGroceryChecks;
      if (
        !changedEpoch &&
        previous !== null &&
        previous === version &&
        (Object.keys(checks).length !== Object.keys(known).length ||
          Object.entries(checks).some(([id, checked]) => known[id] !== checked))
      )
        return false;
      if (changedEpoch) retireGroceryIntents();
      set({
        groceryItems: stalePresentation
          ? retainGroceryPresentation(snapshot.groceryItems ?? [], current.groceryItems)
          : (snapshot.groceryItems ?? []),
        groceryPresentationEpoch: stalePresentation
          ? current.groceryPresentationEpoch
          : presentation.epoch,
        groceryPresentationVersion: stalePresentation
          ? current.groceryPresentationVersion
          : presentation.version.toString(),
        groceryListVersion: snapshot.groceryListVersion ?? null,
        groceryVersionWeek: week,
        authoritativeGroceryChecks: checks,
        ...(snapshot.groceryRefresh !== undefined
          ? { groceryRefresh: snapshot.groceryRefresh }
          : {}),
      });
      usePlannerStore.getState().setGroceryState(overlayGroceryIntents(week, checks));
      return true;
    },
    groceryExtras: [],
    pendingGroceryExtraIds: new Set(),
    status: 0,
    isLoading: false,
    lastSyncedAt: null,

    // ── Shared Calendar Actions ──────────────────────────────────────────────
    calendarIsFresh: () => get().calendar !== null && calendarAnchorIsFresh(get().calendarAnchor),

    invalidateCalendar() {
      set((state) => ({ calendarAnchor: null, calendarVersion: state.calendarVersion + 1 }));
      calendarRefresh = null;
    },

    ensureCalendar(force = false) {
      if (!force && get().calendarIsFresh()) return Promise.resolve(get().calendar!);
      if (calendarRefresh) return calendarRefresh;
      const version = get().calendarVersion;
      const pending = loadCalendarSnapshot()
        .then((snapshot) => {
          if (version !== get().calendarVersion) {
            if (get().calendarIsFresh()) return get().calendar!;
            throw new CalendarUnavailableError();
          }
          if (!calendarAnchorIsFresh(snapshot.anchor)) throw new CalendarUnavailableError();
          if (!acceptCalendarContext(snapshot.calendar, snapshot.anchor, snapshot.schedule)) {
            if (get().calendarIsFresh()) return get().calendar!;
            throw new CalendarUnavailableError();
          }
          return get().calendar!;
        })
        .catch((error) => {
          set({ calendarError: CALENDAR_ERROR });
          throw error instanceof CalendarUnavailableError
            ? error
            : new CalendarUnavailableError(error);
        })
        .finally(() => {
          if (calendarRefresh === pending) calendarRefresh = null;
        });
      calendarRefresh = pending;
      return pending;
    },

    async retryCalendarAction() {
      const pending = get().pendingCalendarAction;
      if (pending?.kind === 'assign') {
        get().assignTonightRecipe(pending.recipe);
        return;
      }
      if (pending?.kind === 'order_in') {
        get().markOrderedIn();
        return;
      }
      try {
        await get().ensureCalendar();
        set({ calendarError: null });
      } catch {
        // Error notice stays visible
      }
    },

    // ── Bootstrap & Demo Reset ────────────────────────────────────────────────
    hydrateFromBootstrap(week, calendarStarted, calendarReceived) {
      const context = readCalendar(week.calendar);
      const started = calendarStarted ?? calendarTime.elapsed();
      const received = calendarReceived ?? started;
      const anchor = context ? anchorCalendar(context, started, received) : null;

      if (isStaleRevision(week.revision, get().acceptedRevision)) {
        if (context && anchor) acceptCalendarContext(context, anchor, null);
        set({ isLoading: false });
        return;
      }

      if (context && anchor) {
        acceptCalendarContext(context, anchor, week);
      }

      const monday = absoluteMonday(week.weekStartDate);
      if (monday && get().weekOffset === 0) {
        if (Array.isArray(week.groceryExtras)) {
          set({
            groceryExtras: reconcileExtras(
              get().groceryExtras,
              week.groceryExtras,
              get().pendingGroceryExtraIds,
              monday,
              context?.currentWeekStartDate ?? monday
            ),
          });
        }
        get().applySnapshot(week);
      }
      set({ isLoading: false });
    },

    resetRevisionBaseline(generation) {
      set({
        acceptedRevision: 0,
        deferredWeekSnapshot: null,
        pendingMutations: {},
        ...(generation !== undefined ? { demoGeneration: generation ?? null } : {}),
      });
    },

    // ── init ──────────────────────────────────────────────────────────────────
    async init(weekOffset, referenceWeekStartDate) {
      const expectedPresentationEpoch = get().groceryPresentationEpoch;
      const frame = ++loadingFrame;
      const initialStatus = get().status;
      const initialRound = get().votingRoundId;
      const initialSession = useDiscoveryStore.getState().session;
      set({ weekOffset, isLoading: true });
      try {
        const started = calendarTime.elapsed();
        const scheduleData = await getSchedule(weekOffset, referenceWeekStartDate);
        const received = calendarTime.elapsed();

        if (get().weekOffset !== weekOffset || loadingFrame !== frame) return;

        if (!scheduleData) {
          set({ isLoading: false });
          return;
        }

        if (isStaleRevision(scheduleData.revision, get().acceptedRevision)) {
          set({ isLoading: false });
          return;
        }

        const calendar = readCalendar(scheduleData.calendar);
        const weekStartDate = absoluteMonday(scheduleData.weekStartDate);
        if (!calendar || !weekStartDate) return;
        if (
          get().calendar?.timeZone === calendar.timeZone &&
          get().calendar!.today > calendar.today
        )
          return;
        const status = (scheduleData.status ?? 0) as 0 | 1 | 2;

        const candidateDefaults =
          status === 1 ? await getSmartDefaults(weekOffset, calendar.referenceWeekStartDate) : null;
        const defaultsData =
          candidateDefaults && absoluteMonday(candidateDefaults.weekStartDate) === weekStartDate
            ? candidateDefaults
            : null;
        if (candidateDefaults && !absoluteMonday(candidateDefaults.weekStartDate))
          void get().sync();

        if (get().weekOffset !== weekOffset || loadingFrame !== frame) return;
        if (isStaleRevision(scheduleData.revision, get().acceptedRevision)) return;

        const session = useDiscoveryStore.getState().session;
        if (
          (get().status !== initialStatus && get().status !== status) ||
          (get().votingRoundId !== initialRound &&
            get().votingRoundId !== (scheduleData.votingRoundId ?? null)) ||
          (session !== initialSession &&
            status === 1 &&
            session &&
            (session.phase === 'unowned' || session.roundId !== scheduleData.votingRoundId))
        )
          return;

        const mergedDays = buildScheduleDays(
          scheduleData,
          defaultsData ?? undefined,
          get().schedule
        );

        const nextRev = nextRevision(scheduleData.revision, get().acceptedRevision);
        const anchor = anchorCalendar(calendar, started, received);
        acceptCalendarContext(calendar, anchor, scheduleData);

        set({
          calendar,
          weekStartDate,
          acceptedRevision: nextRev,
          votingRoundId: scheduleData.votingRoundId ?? null,
          schedule: mergedDays,
          groceryExtras: reconcileExtras(
            get().groceryExtras,
            scheduleData.groceryExtras ?? [],
            get().pendingGroceryExtraIds,
            weekStartDate,
            calendar.currentWeekStartDate
          ),
          status,
          lastSyncedAt: calendarTime.instant(),
          isLoading: false,
        });
        get().applyGrocerySnapshot(scheduleData, { expectedPresentationEpoch });
      } catch {
        // Existing initialization failure leaves the current schedule available.
      } finally {
        if (loadingFrame === frame && get().weekOffset === weekOffset) set({ isLoading: false });
      }
    },

    // ── assignRecipe (Planner slot) ───────────────────────────────────────────
    async assignRecipe(dayIndex, recipe, target) {
      const { calendar } = get();
      const reference = target?.referenceWeekStartDate ?? calendar?.referenceWeekStartDate;
      if (!reference) throw new Error("Could not confirm today's date. Try again.");
      const weekOffset = target?.weekOffset ?? get().weekOffset;
      const weekStartDate = new Date(
        Date.parse(`${reference}T00:00:00Z`) + weekOffset * 7 * 86400000
      )
        .toISOString()
        .slice(0, 10);
      const mutationId = beginSlotWrite('assign', weekStartDate);
      const prev = get().schedule;
      const optimisticRecipe: ScheduleRecipeDto = {
        id: recipe.id,
        name: recipe.name ?? '',
        image: recipe.image,
      };
      const optimisticPlan = mealPlan(optimisticRecipe);
      const next = prev.map((d, i) =>
        i === dayIndex
          ? {
              ...d,
              status: 0,
              plan: optimisticPlan,
              nonCooking: null,
              recipe: optimisticRecipe,
            }
          : d
      );
      const matchesCurrentWeek = weekStartDate === get().calendar?.currentWeekStartDate;
      const targetDate = prev[dayIndex]?.date ?? get().pinnedCurrentWeek?.days[dayIndex]?.date;
      if (get().weekStartDate === weekStartDate) {
        set({ schedule: next });
      }
      if (matchesCurrentWeek && targetDate && get().pinnedCurrentWeek) {
        set((state) => ({
          pinnedCurrentWeek: upsertTodaySlotInPinned(
            state.pinnedCurrentWeek,
            weekStartDate,
            {
              date: String(targetDate),
              plan: optimisticPlan,
              recipe: optimisticRecipe,
              status: 0,
              nonCooking: null,
            },
            state.acceptedRevision
          ),
        }));
      }
      try {
        await assignRecipeToDay(weekOffset, dayIndex, recipe, reference);
        const data = await getSchedule(weekOffset, reference);
        if (!data || get().weekStartDate !== weekStartDate) return;
        if (isStaleRevision(data.revision, get().acceptedRevision)) return;

        const nextRev = nextRevision(data.revision, get().acceptedRevision);
        set({
          acceptedRevision: nextRev,
          groceryExtras: reconcileExtras(
            get().groceryExtras,
            data.groceryExtras ?? [],
            get().pendingGroceryExtraIds,
            weekStartDate,
            get().calendar?.currentWeekStartDate ?? null
          ),
          status: (data.status ?? 0) as 0 | 1 | 2,
          lastSyncedAt: calendarTime.instant(),
        });
        if (matchesCurrentWeek && absoluteMonday(data.weekStartDate) === weekStartDate) {
          set((state) => ({
            pinnedCurrentWeek: {
              weekStartDate,
              status: (data.status ?? 0) as 0 | 1 | 2,
              locked: Boolean(data.locked),
              votingRoundId: data.votingRoundId ?? null,
              days: buildPinnedDays(data, state.pinnedCurrentWeek?.days),
              revision: nextRev,
            },
          }));
        }
        get().applyGrocerySnapshot(data);
      } catch {
        if (get().weekStartDate === weekStartDate) set({ schedule: prev });
        throw new Error('Failed to assign recipe');
      } finally {
        finishSlotWrite(mutationId);
      }
    },

    // ── removeRecipe ──────────────────────────────────────────────────────────
    removeRecipe(dayIndex, date) {
      const mutationId = beginSlotWrite('remove', get().weekStartDate);
      const prev = get().schedule;
      const prevPinned = get().pinnedCurrentWeek;
      const prevGroceryItems = get().groceryItems;
      const prevDay = prev[dayIndex];
      const prevPlan = prevDay ? resolveDayPlan(prevDay) : emptyPlan();
      const next = prev.map((d, i) =>
        i === dayIndex
          ? {
              ...d,
              status: 0,
              plan: emptyPlan(),
              nonCooking: null,
              recipe: undefined,
              _isPending: false,
              _userCleared: true,
            }
          : d
      );
      const remainingRecipeIds = new Set(
        next.flatMap((d) => {
          const p = resolveDayPlan(d);
          if (p.kind === 'meal') return p.dishes.map((dish) => dish.recipe.id).filter(Boolean);
          if (p.kind === 'hosting' && p.dishes) {
            return p.dishes.map((dish) => dish.recipe.id).filter(Boolean);
          }
          return [];
        })
      );
      let nextGroceryItems = prevGroceryItems;
      if (prevPlan.kind === 'meal') {
        for (const dish of prevPlan.dishes) {
          if (dish.recipe.id && !remainingRecipeIds.has(dish.recipe.id)) {
            nextGroceryItems = removeRecipeFromGroceryItems(nextGroceryItems, dish.recipe.id);
          }
        }
      }
      set({
        schedule: next,
        groceryItems: nextGroceryItems,
        ...(prevPinned && prevPinned.days.some((d) => String(d.date) === date)
          ? {
              pinnedCurrentWeek: {
                ...prevPinned,
                days: updateSlotInDays(prevPinned.days, {
                  date,
                  plan: emptyPlan(),
                  recipe: null,
                  status: 0,
                  nonCooking: null,
                }),
              },
            }
          : {}),
      });
      removeRecipeFromDay(date)
        .catch(() =>
          set({
            schedule: prev,
            groceryItems: prevGroceryItems,
            pinnedCurrentWeek: prevPinned,
          })
        )
        .finally(() => finishSlotWrite(mutationId));
    },

    // ── Dish mutations (add / Show first / remove) ───────────────────────────
    async addDish(dayIndex, date, recipe, options) {
      const prev = get().schedule;
      const prevDay = prev[dayIndex];
      const prevPlan = prevDay ? resolveDayPlan(prevDay) : null;
      const isMeal = prevPlan?.kind === 'meal';
      const isChosenHosting = prevPlan?.kind === 'hosting' && prevPlan.status === 'chosen';
      if (!prevDay || String(prevDay.date) !== date || (!isMeal && !isChosenHosting)) {
        return false;
      }
      const currentDishes = prevPlan.kind === 'meal' ? prevPlan.dishes : (prevPlan.dishes ?? []);
      const nextDishes = insertDishOptimistically(
        currentDishes,
        { role: deriveDishRole(recipe.mealTypes), recipe },
        isChosenHosting ? false : options?.headline
      );
      if (
        isChosenHosting &&
        currentDishes.length > 0 &&
        nextDishes[0]?.recipe.id !== currentDishes[0]!.recipe.id
      ) {
        // Keep Slot 1 protected even if a main dish is added as a side on a Chosen hosting day.
        const addedDish = nextDishes.find((d) => d.recipe.id === recipe.id);
        if (addedDish) {
          nextDishes.splice(
            0,
            nextDishes.length,
            currentDishes[0]!,
            ...nextDishes.filter((d) => d.recipe.id !== currentDishes[0]!.recipe.id)
          );
        }
      }
      if (nextDishes === currentDishes) return true;
      const occurrenceId = prevDay.occurrenceId ? String(prevDay.occurrenceId) : '';
      if (!occurrenceId) {
        await get().sync();
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.savedPlanChanged',
            'The saved plan has changed. Review this day before making another change.'
          ),
        });
        return false;
      }
      const optimisticPlan: MealPlan | HostingPlan =
        prevPlan.kind === 'hosting'
          ? { ...prevPlan, dishes: nextDishes }
          : { kind: 'meal', dishes: nextDishes };
      return runDishMutation(dayIndex, date, 'assign', optimisticPlan, () =>
        upsertSupperDish(date, recipe.id!, {
          occurrenceId,
          ...(!isChosenHosting && options?.headline !== undefined
            ? { headline: options.headline }
            : {}),
        })
      );
    },

    async showDishFirst(dayIndex, date, recipeId) {
      const prev = get().schedule;
      const prevDay = prev[dayIndex];
      const prevPlan = prevDay ? resolveDayPlan(prevDay) : null;
      if (!prevDay || String(prevDay.date) !== date || prevPlan?.kind !== 'meal') {
        return false;
      }
      const nextDishes = promoteDishOptimistically(prevPlan.dishes, recipeId);
      if (nextDishes === prevPlan.dishes) return true;
      const occurrenceId = prevDay.occurrenceId ? String(prevDay.occurrenceId) : '';
      if (!occurrenceId) {
        await get().sync();
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.savedPlanChanged',
            'The saved plan has changed. Review this day before making another change.'
          ),
        });
        return false;
      }
      return runDishMutation(dayIndex, date, 'assign', { kind: 'meal', dishes: nextDishes }, () =>
        upsertSupperDish(date, recipeId, { occurrenceId, headline: true })
      );
    },

    async removeDish(dayIndex, date, recipeId) {
      const prev = get().schedule;
      const prevDay = prev[dayIndex];
      const prevPlan = prevDay ? resolveDayPlan(prevDay) : null;
      const isMeal = prevPlan?.kind === 'meal';
      const isChosenHosting = prevPlan?.kind === 'hosting' && prevPlan.status === 'chosen';
      const currentDishes =
        prevPlan?.kind === 'meal'
          ? prevPlan.dishes
          : prevPlan?.kind === 'hosting'
            ? (prevPlan.dishes ?? [])
            : [];
      if (
        !prevDay ||
        String(prevDay.date) !== date ||
        (!isMeal && !isChosenHosting) ||
        currentDishes.length <= 1
      ) {
        return false;
      }
      if (isChosenHosting && currentDishes[0]?.recipe.id === recipeId) {
        return false;
      }
      const nextDishes = removeDishOptimistically(currentDishes, recipeId);
      if (nextDishes === currentDishes) return false;
      const occurrenceId = prevDay.occurrenceId ? String(prevDay.occurrenceId) : '';
      if (!occurrenceId) {
        await get().sync();
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.savedPlanChanged',
            'The saved plan has changed. Review this day before making another change.'
          ),
        });
        return false;
      }
      const optimisticPlan: MealPlan | HostingPlan =
        prevPlan!.kind === 'hosting'
          ? { ...prevPlan!, dishes: nextDishes }
          : { kind: 'meal', dishes: nextDishes };
      return runDishMutation(
        dayIndex,
        date,
        'remove',
        optimisticPlan,
        () => removeSupperDish(date, recipeId, occurrenceId),
        recipeId
      );
    },

    // ── reorderLocally ────────────────────────────────────────────────────────
    reorderLocally(from, to, baseSchedule) {
      const prev = baseSchedule ?? get().schedule;
      if (from < 0 || to < 0) return;

      if (from === to) {
        if (baseSchedule) {
          set({ schedule: [...baseSchedule] });
        }
        return;
      }

      const fromSlot = prev[from];
      const toSlot = prev[to];
      if (!fromSlot || !toSlot) return;

      const fromPlan = fromSlot.plan ?? resolveDayPlan(fromSlot);
      const toPlan = toSlot.plan ?? resolveDayPlan(toSlot);
      if (fromPlan.kind === 'hosting' || toPlan.kind === 'hosting') return;

      const reconciled = [...prev];
      reconciled[from] = {
        ...toSlot,
        day: fromSlot.day,
        date: fromSlot.date,
      };
      reconciled[to] = {
        ...fromSlot,
        day: toSlot.day,
        date: toSlot.date,
      };

      set({ schedule: reconciled });
    },

    // ── commitMove ────────────────────────────────────────────────────────────
    commitMove(from, to, preDragSnapshot) {
      if (from === to || from < 0 || to < 0) return;

      const fromDay = preDragSnapshot[from];
      const toDay = preDragSnapshot[to];
      const fromPlan = fromDay ? (fromDay.plan ?? resolveDayPlan(fromDay)) : null;
      const toPlan = toDay ? (toDay.plan ?? resolveDayPlan(toDay)) : null;
      if (fromPlan?.kind === 'hosting' || toPlan?.kind === 'hosting') return;

      const recipeToMove = fromDay
        ? headlineDish(fromPlan ?? resolveDayPlan(fromDay))?.recipe
        : undefined;
      if (!recipeToMove?.id) return;

      const { weekOffset, weekStartDate, calendar, schedule: ownedPreview } = get();
      const mutationId = beginMutation('move', weekStartDate);
      outstandingMoves++;
      ++moveReadGeneration;
      moveReadInFlight = false;
      movementContext = {
        weekOffset,
        weekStartDate,
        referenceWeekStartDate: calendar?.referenceWeekStartDate,
      };
      stopWatchingMovement ??= usePlannerStore.subscribe((planner, previous) => {
        if (planner.isDragActive && !previous.isDragActive) {
          ++moveReadGeneration;
          moveReadInFlight = false;
        }
        if (planner.isDragActive !== previous.isDragActive) reconcileSettledMoves();
      });
      moveRecipeApi(weekOffset, recipeToMove.id, to, from, calendar?.referenceWeekStartDate).then(
        () => finishMovement(mutationId),
        () => {
          const current = get();
          if (
            current.weekOffset === weekOffset &&
            current.weekStartDate === weekStartDate &&
            current.schedule === ownedPreview &&
            usePlannerStore.getState().currentWeekOffset === weekOffset &&
            !usePlannerStore.getState().isDragActive
          )
            set({ schedule: preDragSnapshot });
          finishMovement(mutationId);
        }
      );
    },

    releaseDeferredSnapshotIfSettled(validWeek = true) {
      if (!validWeek) {
        set({ deferredWeekSnapshot: null });
        return;
      }
      reconcileSettledMoves();
      const current = get();
      if (
        !movementContext &&
        current.deferredWeekSnapshot &&
        Object.keys(current.pendingMutations).length === 0 &&
        !usePlannerStore.getState().isDragActive
      ) {
        const deferred = current.deferredWeekSnapshot;
        set({ deferredWeekSnapshot: null });
        current.applySnapshot(deferred);
      }
    },

    // ── moveRecipe ────────────────────────────────────────────────────────────
    moveRecipe(from, to) {
      const prev = get().schedule;
      if (from === to || from < 0 || to < 0) return;

      const fromDay = prev[from];
      const recipeToMove = fromDay ? headlineDish(resolveDayPlan(fromDay))?.recipe : undefined;
      if (!recipeToMove?.id) return;

      get().reorderLocally(from, to, prev);

      moveRecipeApi(
        get().weekOffset,
        recipeToMove.id,
        to,
        from,
        get().calendar?.referenceWeekStartDate
      ).catch(() => set({ schedule: prev }));
    },

    // ── openVoting ────────────────────────────────────────────────────────────
    async openVoting() {
      const { weekOffset, calendar, weekStartDate } = get();
      if (!calendar) throw new Error("Could not confirm today's date. Try again.");
      const reference = calendar.referenceWeekStartDate;
      try {
        await openVotingApi(weekOffset, reference);
        const operationRound = get().votingRoundId;
        const operationStatus = get().status;
        const operationSession = useDiscoveryStore.getState().session;

        const [scheduleData, defaultsData] = await Promise.all([
          getSchedule(weekOffset, reference),
          getSmartDefaults(weekOffset, reference),
        ]);
        if (
          scheduleData &&
          !isStaleRevision(scheduleData.revision, get().acceptedRevision) &&
          absoluteMonday(scheduleData.weekStartDate) === weekStartDate &&
          get().weekStartDate === weekStartDate &&
          (get().votingRoundId === operationRound ||
            get().votingRoundId === (scheduleData.votingRoundId ?? null)) &&
          (get().status === operationStatus || get().status === scheduleData.status)
        ) {
          const session = useDiscoveryStore.getState().session;
          if (
            session !== operationSession &&
            session &&
            (session.phase === 'unowned' || session.roundId !== scheduleData.votingRoundId)
          )
            return;
          if (scheduleData.status !== 1) {
            get().applySnapshot(scheduleData);
            return;
          }
          const defaults =
            absoluteMonday(defaultsData?.weekStartDate) === weekStartDate
              ? defaultsData
              : undefined;
          set({
            status: 1,
            acceptedRevision: nextRevision(scheduleData.revision, get().acceptedRevision),
            votingRoundId: scheduleData.votingRoundId ?? null,
            schedule: buildScheduleDays(scheduleData, defaults, get().schedule),
          });
        }
      } catch (error: unknown) {
        void useDiscoveryStore.getState().refreshSession();
        const status = (error as { responseStatusCode?: number } | null | undefined)
          ?.responseStatusCode;
        throw Object.assign(new Error('Failed to open voting'), {
          ...(status !== undefined ? { responseStatusCode: status } : {}),
        });
      }
    },

    // ── closeVoting ───────────────────────────────────────────────────────────
    async closeVoting() {
      const { weekOffset, calendar, weekStartDate, votingRoundId } = get();
      if (!calendar) throw new Error("Could not confirm today's date. Try again.");
      const reference = calendar.referenceWeekStartDate;
      const prevStatus = get().status;
      const schedule = get().schedule;

      const pendingSlots = schedule
        .map((slot, index) => ({ slot, index }))
        .filter(({ slot }) => {
          const slotPlan = resolveDayPlan(slot);
          const dish = headlineDish(slotPlan);
          return (
            slotPlan.kind === 'meal' &&
            slot.status !== 3 &&
            slot._isPending &&
            dish?.recipe.id &&
            (!calendar.today || !slot.date || slot.date >= calendar.today)
          );
        });

      set({ status: 2 });

      try {
        for (const { slot, index } of pendingSlots) {
          const dish = headlineDish(resolveDayPlan(slot))!;
          await assignRecipeToDay(
            weekOffset,
            index,
            {
              id: dish.recipe.id!,
              name: dish.recipe.name ?? null,
              image: dish.recipe.image ?? '',
            },
            reference,
            true
          );
        }

        await lockSchedule(weekOffset, reference, ...(votingRoundId ? [votingRoundId] : []));
        const confirmed = pendingSlots.length
          ? await getSchedule(weekOffset, reference).catch(() => undefined)
          : undefined;
        if (
          get().weekOffset === weekOffset &&
          get().weekStartDate === weekStartDate &&
          get().votingRoundId === votingRoundId
        ) {
          const saved =
            confirmed?.status === 2 &&
            confirmed.votingRoundId === votingRoundId &&
            absoluteMonday(confirmed.weekStartDate) === weekStartDate &&
            !isStaleRevision(confirmed.revision, get().acceptedRevision)
              ? confirmed
              : undefined;
          set({
            ...(saved
              ? { acceptedRevision: nextRevision(saved.revision, get().acceptedRevision) }
              : {}),
            schedule: saved
              ? buildScheduleDays(saved, undefined, get().schedule)
              : get().schedule.map((day) => (day._isPending ? { ...day, _isPending: false } : day)),
          });
        }
      } catch {
        const confirmed = await getSchedule(weekOffset, reference).catch(() => undefined);
        void useDiscoveryStore.getState().refreshSession();
        if (
          votingRoundId &&
          confirmed?.votingRoundId === votingRoundId &&
          confirmed.status === 2 &&
          absoluteMonday(confirmed.weekStartDate) === weekStartDate &&
          !isStaleRevision(confirmed.revision, get().acceptedRevision)
        ) {
          if (get().weekStartDate === weekStartDate && get().votingRoundId === votingRoundId)
            set({
              status: 2,
              acceptedRevision: nextRevision(confirmed.revision, get().acceptedRevision),
              schedule: buildScheduleDays(confirmed, undefined, get().schedule),
            });
          return;
        }
        if (get().weekStartDate === weekStartDate && get().votingRoundId === votingRoundId) {
          set({
            status: prevStatus,
            ...(confirmed && !isStaleRevision(confirmed.revision, get().acceptedRevision)
              ? {
                  acceptedRevision: nextRevision(confirmed.revision, get().acceptedRevision),
                  schedule: buildScheduleDays(confirmed, undefined, get().schedule),
                }
              : {}),
          });
          applyOwnedSession();
        }
        throw new Error('Failed to close voting');
      }
    },

    // ── lockWeek ──────────────────────────────────────────────────────────────
    async lockWeek() {
      const { weekOffset, calendar, weekStartDate, votingRoundId } = get();
      if (!calendar) throw new Error("Could not confirm today's date. Try again.");
      const reference = calendar.referenceWeekStartDate;
      const prev = get().status;
      set({ status: 2 });
      try {
        await lockSchedule(weekOffset, reference, ...(votingRoundId ? [votingRoundId] : []));
      } catch {
        const confirmed = await getSchedule(weekOffset, reference).catch(() => undefined);
        void useDiscoveryStore.getState().refreshSession();
        if (
          votingRoundId &&
          confirmed?.votingRoundId === votingRoundId &&
          confirmed.status === 2 &&
          absoluteMonday(confirmed.weekStartDate) === weekStartDate &&
          !isStaleRevision(confirmed.revision, get().acceptedRevision)
        ) {
          if (get().weekStartDate === weekStartDate && get().votingRoundId === votingRoundId)
            set({
              status: 2,
              acceptedRevision: nextRevision(confirmed.revision, get().acceptedRevision),
              schedule: buildScheduleDays(confirmed, undefined, get().schedule),
            });
          return;
        }
        if (get().weekStartDate === weekStartDate && get().votingRoundId === votingRoundId)
          set({ status: prev });
        throw new Error('Failed to lock week');
      }
    },

    /** Authoritative grocery-entry/event/poll read, scoped to the displayed state. */
    async refreshGroceries() {
      const {
        weekOffset,
        weekStartDate,
        calendar,
        groceryRefresh,
        groceryExtras,
        pendingGroceryExtraIds,
      } = get();
      const expectedPresentationEpoch = get().groceryPresentationEpoch;
      const reference = calendar?.referenceWeekStartDate;
      const checks = usePlannerStore.getState().groceryState;
      if (!weekStartDate || !reference) return;
      try {
        const snapshot = await getSchedule(weekOffset, reference);
        const current = get();
        if (
          !snapshot ||
          isStaleRevision(snapshot.revision, current.acceptedRevision) ||
          current.weekOffset !== weekOffset ||
          current.weekStartDate !== weekStartDate ||
          current.calendar?.referenceWeekStartDate !== reference ||
          current.groceryRefresh !== groceryRefresh ||
          current.groceryExtras !== groceryExtras ||
          current.pendingGroceryExtraIds !== pendingGroceryExtraIds ||
          usePlannerStore.getState().groceryState !== checks
        )
          return;
        if (absoluteMonday(snapshot.weekStartDate) !== weekStartDate) return;
        set({
          acceptedRevision: nextRevision(snapshot.revision, current.acceptedRevision),
          groceryExtras: reconcileExtras(
            current.groceryExtras,
            snapshot.groceryExtras ?? [],
            current.pendingGroceryExtraIds,
            weekStartDate,
            current.calendar?.currentWeekStartDate ?? null
          ),
        });
        get().applyGrocerySnapshot(snapshot, { expectedPresentationEpoch });
      } catch {
        // Keep durable pending/failed state visible; the next event, open or poll can retry.
      }
    },

    // ── sync (displayed week) ─────────────────────────────────────────────────
    async sync() {
      const expectedPresentationEpoch = get().groceryPresentationEpoch;
      const { weekOffset, calendar, weekStartDate } = get();
      const initialStatus = get().status;
      const initialSession = useDiscoveryStore.getState().session;
      const initialRound = get().votingRoundId;
      set({ isLoading: true });
      try {
        const started = calendarTime.elapsed();
        const data = await getSchedule(weekOffset, calendar?.referenceWeekStartDate);
        const received = calendarTime.elapsed();
        if (
          !data ||
          isStaleRevision(data.revision, get().acceptedRevision) ||
          get().weekOffset !== weekOffset ||
          get().weekStartDate !== weekStartDate ||
          (get().status !== initialStatus && get().status !== data.status) ||
          (get().votingRoundId !== initialRound &&
            get().votingRoundId !== (data.votingRoundId ?? null))
        )
          return;
        const monday = absoluteMonday(data.weekStartDate);
        const context = readCalendar(data.calendar);
        if (!monday || !context || (weekStartDate && monday !== weekStartDate)) return;
        if (get().calendar?.timeZone === context.timeZone && get().calendar!.today > context.today)
          return;

        const nextRev = nextRevision(data.revision, get().acceptedRevision);
        const anchor = anchorCalendar(context, started, received);
        acceptCalendarContext(context, anchor, null);

        set({
          calendar: context,
          calendarAnchor: anchor,
          weekStartDate: monday,
          acceptedRevision: nextRev,
          votingRoundId: data.votingRoundId ?? null,
          groceryExtras: reconcileExtras(
            get().groceryExtras,
            data.groceryExtras ?? [],
            get().pendingGroceryExtraIds,
            monday,
            context.currentWeekStartDate
          ),
        });
        get().applyGrocerySnapshot(data, { expectedPresentationEpoch });

        const hasPendingForMonday = hasPendingMutationsForWeek(get().pendingMutations, monday);
        const status = ((data as any).status ?? 0) as 0 | 1 | 2;

        if (!hasPendingForMonday) {
          const defaultsData =
            status === 1
              ? await getSmartDefaults(weekOffset, context.referenceWeekStartDate)
              : undefined;
          const session = useDiscoveryStore.getState().session;
          if (
            isStaleRevision(data.revision, get().acceptedRevision) ||
            get().weekStartDate !== monday ||
            get().votingRoundId !== (data.votingRoundId ?? null) ||
            (get().status !== initialStatus && get().status !== status) ||
            (session !== initialSession &&
              status === 1 &&
              session &&
              (session.phase === 'unowned' || session.roundId !== data.votingRoundId))
          )
            return;
          const defaults =
            defaultsData && absoluteMonday(defaultsData.weekStartDate) === monday
              ? defaultsData
              : undefined;
          const isCurrentWeek = monday === context.currentWeekStartDate;
          set((state) => ({
            schedule: buildScheduleDays(data, defaults, state.schedule),
            status,
            lastSyncedAt: calendarTime.instant(),
            ...(isCurrentWeek
              ? {
                  pinnedCurrentWeek: {
                    weekStartDate: monday,
                    status,
                    locked: Boolean(data.locked),
                    votingRoundId: data.votingRoundId ?? null,
                    days: buildPinnedDays(data, state.pinnedCurrentWeek?.days),
                    revision: nextRevision(data.revision, state.acceptedRevision),
                  },
                }
              : {}),
          }));
        } else {
          set({
            status,
            lastSyncedAt: calendarTime.instant(),
          });
        }
      } catch {
        // silent
      } finally {
        set({ isLoading: false });
      }
    },

    // ── syncToday (reconciles week 0 / pinnedCurrentWeek without shifting Planner offset) ─
    async syncToday() {
      if (get().weekOffset === 0) {
        await get().sync();
        return;
      }
      set({ isLoading: true });
      const version = get().calendarVersion;
      try {
        const snapshot = await loadCalendarSnapshot();
        if (version !== get().calendarVersion) return;
        const schedule = snapshot.schedule;
        if (schedule && isStaleRevision(schedule.revision, get().acceptedRevision)) return;
        if (!acceptCalendarContext(snapshot.calendar, snapshot.anchor, schedule ?? null)) return;
        const nextCal = snapshot.calendar;
        let todaysEntry = schedule?.days?.find((day) => day.date === nextCal.today);
        let winningSchedule = schedule;
        if (schedule && todaysEntry === undefined) {
          for (const offset of [-1, 1] as const) {
            const adjacent = await getSchedule(offset, nextCal.referenceWeekStartDate);
            if (!adjacent) continue;
            if (isStaleRevision(adjacent.revision, get().acceptedRevision)) continue;
            const match = adjacent.days?.find((day) => day.date === nextCal.today);
            if (match !== undefined) {
              todaysEntry = match;
              winningSchedule = adjacent;
              break;
            }
          }
        }
        if (version !== get().calendarVersion) return;
        const targetMonday =
          absoluteMonday(winningSchedule?.weekStartDate) ?? nextCal.currentWeekStartDate;
        if (
          winningSchedule &&
          !isStaleRevision(winningSchedule.revision, get().acceptedRevision) &&
          !hasPendingMutationsForWeek(get().pendingMutations, targetMonday)
        ) {
          const nextRev = nextRevision(winningSchedule.revision, get().acceptedRevision);
          set((state) => ({
            acceptedRevision: nextRev,
            lastSyncedAt: calendarTime.instant(),
            pinnedCurrentWeek: {
              weekStartDate: targetMonday,
              status: (winningSchedule!.status ?? 0) as 0 | 1 | 2,
              locked: Boolean(winningSchedule!.locked),
              votingRoundId: winningSchedule!.votingRoundId ?? null,
              days: buildPinnedDays(winningSchedule!, state.pinnedCurrentWeek?.days),
              revision: nextRev,
            },
          }));
        }
      } catch {
        // silent
      } finally {
        set({ isLoading: false });
      }
    },

    // ── Migrated Tonight domain actions ───────────────────────────────────────
    assignTonightRecipe(recipe, capturedCalendar) {
      const calendar = capturedCalendar ?? (get().calendarIsFresh() ? get().calendar : null);
      if (!calendar) {
        set({ pendingCalendarAction: { kind: 'assign', recipe } });
        void get()
          .ensureCalendar()
          .then((context) => get().assignTonightRecipe(recipe, context))
          .catch(() => {});
        return;
      }
      const actionDate = calendar.today;
      const weekMonday = calendar.currentWeekStartDate;
      const showOptimistic = get().calendar?.today === actionDate;
      set({ calendarError: null, pendingCalendarAction: null, skipCookedCelebration: false });

      const optimistic: ScheduleRecipeDto = {
        id: recipe.id,
        name: recipe.name ?? '',
        image: recipe.image,
      };
      const optimisticPlan = mealPlan(optimistic);
      const prevPinned = get().pinnedCurrentWeek;
      const prevSchedule = get().schedule;
      const mutationId = beginMutation('today_assign', weekMonday);

      if (showOptimistic) {
        set((state) => ({
          pinnedCurrentWeek: upsertTodaySlotInPinned(
            state.pinnedCurrentWeek,
            weekMonday,
            {
              date: actionDate,
              plan: optimisticPlan,
              recipe: optimistic,
              status: 0,
              nonCooking: null,
              occurrenceId: null,
              preparation: null,
            },
            state.acceptedRevision
          ),
          ...(state.weekStartDate === weekMonday
            ? {
                schedule: updateSlotInDays(state.schedule, {
                  date: actionDate,
                  plan: optimisticPlan,
                  recipe: optimistic,
                  status: 0,
                  nonCooking: null,
                  occurrenceId: null,
                  preparation: null,
                }),
              }
            : {}),
        }));
      }

      const dayIndex = calendarDayIndex(calendar);
      assignRecipeToDay(0, dayIndex, recipe, calendar.referenceWeekStartDate)
        .catch((err) => {
          console.error('[weekStore] assignTonightRecipe failed:', err);
          if (get().calendar?.today === actionDate) {
            set({
              pinnedCurrentWeek: prevPinned,
              ...(get().weekStartDate === weekMonday ? { schedule: prevSchedule } : {}),
            });
          }
        })
        .finally(() => settleMutation(mutationId));

      // Eager hydration (Invariant 4) — apply only if today & recipe ID still match
      apiClient.api.recipes
        .byId(recipe.id as any)
        .get()
        .then((res) => {
          const full = res?.recipe;
          if (!full) return;
          const current = get();
          const currentToday = selectTodayState(current);
          const currentRecipe = headlineDish(currentToday.plan)?.recipe ?? null;
          if (currentRecipe?.id === recipe.id && current.calendar?.today === actionDate) {
            const hydrated: ScheduleRecipeDto = {
              ...currentRecipe,
              description: full.description,
              ingredients: full.ingredients,
              totalTime: full.totalTime,
            };
            const hydratedPlan = mealPlan(hydrated);
            set((state) => ({
              pinnedCurrentWeek: upsertTodaySlotInPinned(
                state.pinnedCurrentWeek,
                weekMonday,
                {
                  date: actionDate,
                  plan: hydratedPlan,
                  recipe: hydrated,
                  status: currentToday.status,
                  occurrenceId: currentToday.occurrenceId,
                  preparation: currentToday.preparation,
                },
                state.acceptedRevision
              ),
              ...(state.weekStartDate === weekMonday
                ? {
                    schedule: updateSlotInDays(state.schedule, {
                      date: actionDate,
                      plan: hydratedPlan,
                      recipe: hydrated,
                      status: currentToday.status,
                      occurrenceId: currentToday.occurrenceId,
                      preparation: currentToday.preparation,
                    }),
                  }
                : {}),
            }));
          }
        })
        .catch((err) => console.warn('[weekStore] eager hydration failed:', err));
    },

    async saveRecoveryRecipe(recipe, capturedCalendar) {
      const mutationId = beginMutation('today_assign', capturedCalendar.currentWeekStartDate);
      try {
        await assignRecipeToDay(
          0,
          calendarDayIndex(capturedCalendar),
          recipe,
          capturedCalendar.referenceWeekStartDate,
          true
        );
      } finally {
        settleMutation(mutationId);
      }
    },

    async markCooked(recipeId) {
      const calendar = await get().ensureCalendar(true);
      const todayDate = DateOnly.parse(calendar.today);
      if (!todayDate || !recipeId) throw new Error('A recipe and date are required');

      const mutationId = beginMutation('today_status', calendar.currentWeekStartDate);
      try {
        const result = await apiClient.api.schedule.day
          .byDate(todayDate)
          .validate.post({ status: 2, recipeId: recipeId as Guid });

        const latestToday = selectTodayState(get());
        const latestRecipe = headlineDish(latestToday.plan)?.recipe ?? null;
        if (
          result?.data?.mealMarkedCooked &&
          latestRecipe?.id === recipeId &&
          get().calendar?.today === calendar.today
        ) {
          set((state) => ({
            skipCookedCelebration: false,
            pinnedCurrentWeek: upsertTodaySlotInPinned(
              state.pinnedCurrentWeek,
              calendar.currentWeekStartDate,
              {
                date: calendar.today,
                plan: latestToday.plan,
                recipe: latestRecipe,
                status: 2,
                nonCooking: null,
                occurrenceId: latestToday.occurrenceId,
                preparation: latestToday.preparation,
              },
              state.acceptedRevision
            ),
            ...(state.weekStartDate === calendar.currentWeekStartDate
              ? {
                  schedule: updateSlotInDays(state.schedule, {
                    date: calendar.today,
                    plan: latestToday.plan,
                    recipe: latestRecipe,
                    status: 2,
                    nonCooking: null,
                    occurrenceId: latestToday.occurrenceId,
                    preparation: latestToday.preparation,
                  }),
                }
              : {}),
          }));
        }
      } finally {
        settleMutation(mutationId);
      }
    },

    confirmPreparation(outcome) {
      const state = get();
      const supperDate = outcome.supperDate?.toString() ?? '';
      const occId = outcome.occurrenceId ? String(outcome.occurrenceId) : '';
      const recipeId = outcome.recipeId ? String(outcome.recipeId) : '';
      const dishPrep =
        normalizeDishPreparation(outcome.dishPreparation) ??
        (outcome.dishPreparation?.preparedOn ? outcome.dishPreparation : null);
      const supperPrep =
        normalizeSupperPreparation(outcome.preparation) ??
        (outcome.preparation?.preparedOn ? outcome.preparation : null);
      if (!supperDate || !occId || !recipeId || (!dishPrep && !supperPrep)) return;

      const applyDishPreparation = (plan: SupperPlan): SupperPlan => {
        if (plan.kind !== 'meal' && plan.kind !== 'hosting') return plan;
        const effectiveDishPrep =
          dishPrep ??
          (supperPrep
            ? { preparedOn: supperPrep.preparedOn, preparedAtUtc: supperPrep.preparedAtUtc }
            : null);
        const currentDishes = plan.dishes ?? [];
        const nextDishes = currentDishes.map((dish) =>
          dish.recipe.id === recipeId
            ? { ...dish, preparation: effectiveDishPrep ?? dish.preparation ?? null }
            : dish
        );
        return {
          ...plan,
          dishes: nextDishes,
        };
      };

      const isToday = state.calendar?.today === supperDate;
      const weekMonday = state.calendar?.currentWeekStartDate ?? null;
      const today = isToday ? selectTodayState(state) : null;
      const todayMatches =
        isToday &&
        weekMonday &&
        today &&
        today.occurrenceId === occId &&
        (today.plan.kind === 'meal' || today.plan.kind === 'hosting') &&
        Boolean(today.plan.dishes?.some((d) => d.recipe.id === recipeId));

      set((latest) => {
        const nextSchedule = latest.schedule.map((slot) => {
          if (slot.date !== supperDate || slot.occurrenceId !== occId) return slot;
          const slotPlan = slot.plan;
          if (
            (slotPlan?.kind !== 'meal' && slotPlan?.kind !== 'hosting') ||
            !slotPlan.dishes?.some((d) => d.recipe.id === recipeId)
          )
            return slot;
          const nextPlan = applyDishPreparation(slotPlan);
          const nextHeadline = headlineDish(nextPlan)?.recipe ?? slot.recipe;
          return {
            ...slot,
            plan: nextPlan,
            recipe: nextHeadline,
            status: supperPrep ? 2 : slot.status,
            preparation: supperPrep ?? slot.preparation,
          };
        });

        let nextPinned = latest.pinnedCurrentWeek;
        if (todayMatches && weekMonday && today) {
          const nextPlan = applyDishPreparation(today.plan);
          const nextHeadline = headlineDish(nextPlan)?.recipe ?? null;
          nextPinned = upsertTodaySlotInPinned(
            latest.pinnedCurrentWeek,
            weekMonday,
            {
              date: supperDate,
              plan: nextPlan,
              recipe: nextHeadline,
              status: supperPrep ? 2 : today.status,
              nonCooking: null,
              occurrenceId: today.occurrenceId,
              preparation: supperPrep ?? today.preparation,
            },
            latest.acceptedRevision
          );
        } else if (nextPinned && (!weekMonday || nextPinned.weekStartDate === weekMonday)) {
          const matchingPinned = nextPinned.days.find(
            (slot) => slot.date === supperDate && slot.occurrenceId === occId
          );
          const pinnedPlan = matchingPinned?.plan;
          if (
            matchingPinned &&
            (pinnedPlan?.kind === 'meal' || pinnedPlan?.kind === 'hosting') &&
            pinnedPlan.dishes?.some((d) => d.recipe.id === recipeId)
          ) {
            const nextPlan = applyDishPreparation(pinnedPlan);
            const nextHeadline = headlineDish(nextPlan)?.recipe ?? matchingPinned.recipe;
            nextPinned = {
              ...nextPinned,
              days: nextPinned.days.map((slot) =>
                slot.date === supperDate && slot.occurrenceId === occId
                  ? {
                      ...slot,
                      plan: nextPlan,
                      recipe: nextHeadline,
                      status: supperPrep ? 2 : slot.status,
                      preparation: supperPrep ?? slot.preparation,
                    }
                  : slot
              ),
            };
          }
        }

        return {
          ...(todayMatches && supperPrep ? { skipCookedCelebration: false } : {}),
          pinnedCurrentWeek: nextPinned,
          schedule: nextSchedule,
        };
      });
    },

    markOrderedIn(capturedCalendar) {
      const calendar = capturedCalendar ?? (get().calendarIsFresh() ? get().calendar : null);
      if (!calendar) {
        set({ pendingCalendarAction: { kind: 'order_in' } });
        void get()
          .ensureCalendar()
          .then((context) => get().markOrderedIn(context))
          .catch(() => {});
        return;
      }
      set({ calendarError: null, pendingCalendarAction: null, skipCookedCelebration: false });
      const currentToday = selectTodayState(get());
      const nextSupperPlan =
        currentToday.plan.kind === 'notCooking' || currentToday.plan.kind === 'mystery'
          ? currentToday.plan
          : notCookingPlan({ kind: 'order_in', customLabel: null });
      const nextPlan = planToLegacyNonCooking(nextSupperPlan);
      if (get().calendar?.today === calendar.today) {
        set((state) => ({
          pinnedCurrentWeek: upsertTodaySlotInPinned(
            state.pinnedCurrentWeek,
            calendar.currentWeekStartDate,
            {
              date: calendar.today,
              plan: nextSupperPlan,
              recipe: null,
              status: 3,
              nonCooking: nextPlan,
              occurrenceId: null,
              preparation: null,
            },
            state.acceptedRevision
          ),
          ...(state.weekStartDate === calendar.currentWeekStartDate
            ? {
                schedule: updateSlotInDays(state.schedule, {
                  date: calendar.today,
                  plan: nextSupperPlan,
                  recipe: null,
                  status: 3,
                  nonCooking: nextPlan,
                  occurrenceId: null,
                  preparation: null,
                }),
              }
            : {}),
        }));
      }

      const todayDate = DateOnly.parse(calendar.today);
      if (!todayDate) return;

      const mutationId = beginMutation('today_status', calendar.currentWeekStartDate);
      apiClient.api.schedule.day
        .byDate(todayDate)
        .validate.post({ status: 3 })
        .catch((err) => console.error('[weekStore] markOrderedIn failed:', err))
        .finally(() => settleMutation(mutationId));
    },

    // ── Grocery & Extra actions ──────────────────────────────────────────────
    reclassifyGroceryItem(normalizedKey, section) {
      set((state) => ({
        groceryItems: state.groceryItems.map((item) =>
          item.normalizedKey === normalizedKey && item.section !== section
            ? { ...item, section }
            : item
        ),
      }));
    },

    upsertGroceryExtra(extra) {
      if (!extra.id) return;
      set((state) => {
        if (
          !extraIsEligibleForView(
            extra,
            state.weekStartDate,
            state.calendar?.currentWeekStartDate ?? null
          )
        )
          return state;
        const existing = state.groceryExtras.find((item) => item.id === extra.id);
        if ((existing?.version ?? -1) > (extra.version ?? -1)) return state;
        return {
          groceryExtras: existing
            ? state.groceryExtras.map((item) => (item.id === extra.id ? extra : item))
            : [...state.groceryExtras, extra],
        };
      });
    },

    removeGroceryExtra(id) {
      set((state) => ({ groceryExtras: state.groceryExtras.filter((item) => item.id !== id) }));
    },

    setGroceryExtraPending(id, pending) {
      set((state) => {
        const next = new Set(state.pendingGroceryExtraIds);
        if (pending) next.add(id);
        else next.delete(id);
        return { pendingGroceryExtraIds: next };
      });
    },

    applyGroceryExtrasUpdate(occurrenceWeek, extras) {
      const state = get();
      const selected = absoluteMonday(state.weekStartDate);
      const current = absoluteMonday(state.calendar?.currentWeekStartDate);
      if (!selected || !current || !absoluteMonday(occurrenceWeek)) {
        void state.sync();
        return;
      }
      const eligible = occurrenceWeek === current && selected >= current;
      if (!eligible) return;
      if (
        extras.some(
          (extra) =>
            !extra.id ||
            !absoluteMonday(String(extra.occurrenceWeekStartDate ?? '')) ||
            absoluteMonday(String(extra.occurrenceWeekStartDate ?? '')) !== occurrenceWeek
        )
      ) {
        void state.sync();
        return;
      }
      set((latest) => ({
        groceryExtras: reconcileExtras(
          latest.groceryExtras,
          extras,
          latest.pendingGroceryExtraIds,
          selected,
          current
        ),
      }));
    },

    // ── applySnapshot ─────────────────────────────────────────────────────────
    applySnapshot(schedule: ScheduleDays) {
      if (isStaleRevision(schedule.revision, get().acceptedRevision)) return;

      const monday = absoluteMonday(schedule.weekStartDate);
      if (!monday) {
        void get().sync();
        return;
      }

      const incomingCal = readCalendar(schedule.calendar);
      if (incomingCal) {
        const currentCal = get().calendar;
        if (currentCal?.timeZone === incomingCal.timeZone && currentCal.today > incomingCal.today) {
          return;
        }
        if (
          !currentCal ||
          (currentCal.timeZone === incomingCal.timeZone && incomingCal.today > currentCal.today)
        ) {
          acceptCalendarContext(incomingCal, null, null);
        }
      }

      const nextRev = nextRevision(schedule.revision, get().acceptedRevision);
      set({ acceptedRevision: nextRev });

      const effectiveCal = get().calendar ?? incomingCal;
      const isCurrentWeek = effectiveCal
        ? monday === effectiveCal.currentWeekStartDate
        : get().weekOffset === 0 && monday === get().weekStartDate;

      if (isCurrentWeek) {
        const currentState = get();
        const blockedPinned =
          hasPendingMutationsForWeek(currentState.pendingMutations, monday) ||
          (monday === currentState.weekStartDate && usePlannerStore.getState().isDragActive);
        if (!blockedPinned) {
          const prevTodayStatus = selectTodayState(currentState).status;
          const todayEntry = effectiveCal
            ? schedule.days?.find((day) => String(day.date) === effectiveCal.today)
            : undefined;
          const nextTodayStatus = todayEntry?.status === 2 ? 2 : todayEntry?.status === 3 ? 3 : 0;
          set((state) => ({
            pinnedCurrentWeek: {
              weekStartDate: monday,
              status: (schedule.status ?? 0) as 0 | 1 | 2,
              locked: Boolean(schedule.locked),
              votingRoundId: schedule.votingRoundId ?? null,
              days: buildPinnedDays(schedule, state.pinnedCurrentWeek?.days),
              revision: nextRev,
            },
            ...(todayEntry !== undefined
              ? nextTodayStatus === 2 && prevTodayStatus !== 2
                ? { skipCookedCelebration: true }
                : nextTodayStatus !== 2
                  ? { skipCookedCelebration: false }
                  : {}
              : {}),
          }));
        }
      }

      if (!get().weekStartDate) {
        if (
          !effectiveCal ||
          weekOffsetFor(monday, effectiveCal.referenceWeekStartDate) !== get().weekOffset
        )
          return;
        set({ calendar: effectiveCal, weekStartDate: monday });
      }
      if (
        monday !== get().weekStartDate ||
        (effectiveCal &&
          weekOffsetFor(monday, effectiveCal.referenceWeekStartDate) !== get().weekOffset)
      )
        return;

      const plannerStore = usePlannerStore.getState();
      const knownGroceries = get().groceryRefresh;
      const incomingGroceries = schedule.groceryRefresh;
      const incomingGroceryState = (schedule.groceryState?.additionalData ??
        schedule.groceryState) as Record<string, boolean> | undefined;
      const disputedGroceries =
        !!knownGroceries &&
        (knownGroceries.version !== incomingGroceries?.version ||
          knownGroceries.workflowId !== incomingGroceries?.workflowId ||
          JSON.stringify(get().groceryItems) !== JSON.stringify(schedule.groceryItems ?? []) ||
          JSON.stringify(plannerStore.groceryState) !== JSON.stringify(incomingGroceryState));
      const disputedExtras =
        JSON.stringify(get().groceryExtras) !== JSON.stringify(schedule.groceryExtras ?? []);
      if (disputedGroceries) {
        if (incomingGroceries && incomingGroceries.status !== 'current')
          set({ groceryRefresh: incomingGroceries });
      }

      const hasPendingWork =
        hasPendingMutationsForWeek(get().pendingMutations, monday) || plannerStore.isDragActive;

      const nextStatus = (schedule.status ?? 0) as 0 | 1 | 2;
      const previousRound = get().votingRoundId;
      set({ votingRoundId: schedule.votingRoundId ?? null });

      if (hasPendingWork) {
        const prevDeferred = get().deferredWeekSnapshot;
        const incomingRev = readRevision(schedule.revision);
        const prevDeferredRev = prevDeferred ? readRevision(prevDeferred.revision) : null;
        const shouldReplaceDeferred =
          !prevDeferred ||
          incomingRev === null ||
          prevDeferredRev === null ||
          incomingRev >= prevDeferredRev;
        set({
          ...(shouldReplaceDeferred ? { deferredWeekSnapshot: schedule } : {}),
          status: nextStatus,
          lastSyncedAt: calendarTime.instant(),
        });
        if (disputedGroceries || disputedExtras) void get().refreshGroceries();
        return;
      }

      if (get().deferredWeekSnapshot) {
        set({ deferredWeekSnapshot: null });
      }

      const mergedDays = buildScheduleDays(schedule, undefined, get().schedule);
      const prev = get().schedule;

      const preserved = mergedDays.map((day) => {
        const dayPlan = resolveDayPlan(day);
        if (dayPlan.kind !== 'empty') return day;
        const prevDay = prev.find((p) => p.date === day.date);
        if (
          prevDay?._isPending &&
          nextStatus !== 2 &&
          previousRound === (schedule.votingRoundId ?? null)
        ) {
          return {
            ...day,
            plan: prevDay.plan,
            recipe: prevDay.recipe,
            _isPending: prevDay._isPending,
            _voteCount: prevDay._voteCount,
            _unanimousVote: prevDay._unanimousVote,
          };
        }
        return day;
      });

      set({
        schedule: preserved,
        status: nextStatus,
        lastSyncedAt: calendarTime.instant(),
      });

      applyOwnedSession();
      get().applyGrocerySnapshot(schedule);
      if (disputedGroceries || disputedExtras) void get().refreshGroceries();
    },

    // ── applySlotUpdate ───────────────────────────────────────────────────────
    applySlotUpdate({
      date,
      plan,
      recipe,
      status,
      nonCooking,
      occurrenceId,
      preparation,
      revision,
    }) {
      if (isStaleRevision(revision, get().acceptedRevision)) return;

      const state = get();
      const nextRev = nextRevision(revision, state.acceptedRevision);
      const prevTodayStatus = selectTodayState(state).status;
      const today = state.calendar?.today;
      const isToday = Boolean(today && date === today);

      const resolvedPlan = resolveDayPlan({ plan, recipe, status, nonCooking });

      const inDisplayedWeek = state.schedule.some((d) => String(d.date) === date);
      const inPinnedWeek = Boolean(
        state.pinnedCurrentWeek?.days.some((d) => String(d.date) === date)
      );

      let nextPinned = state.pinnedCurrentWeek;
      if (inPinnedWeek || isToday) {
        nextPinned = upsertTodaySlotInPinned(
          state.pinnedCurrentWeek,
          state.calendar?.currentWeekStartDate ?? state.weekStartDate,
          { date, plan: resolvedPlan, recipe, status, nonCooking, occurrenceId, preparation },
          nextRev
        );
      }

      const celebrationPatch = isToday
        ? status === 2 && prevTodayStatus !== 2
          ? { skipCookedCelebration: true }
          : status !== 2
            ? { skipCookedCelebration: false }
            : {}
        : {};

      set({
        acceptedRevision: nextRev,
        ...(inDisplayedWeek
          ? {
              schedule: updateSlotInDays(state.schedule, {
                date,
                plan: resolvedPlan,
                recipe,
                status,
                nonCooking,
                occurrenceId,
                preparation,
              }),
            }
          : {}),
        ...(nextPinned !== state.pinnedCurrentWeek ? { pinnedCurrentWeek: nextPinned } : {}),
        ...celebrationPatch,
      });
    },

    // ── applyVoteUpdate ───────────────────────────────────────────────────────
    applyVoteUpdate({ recipeId, voteCount }) {
      const prev = get().schedule;
      const next = prev.map((d) => {
        const currentPlan = d.plan;
        const nextPlan =
          currentPlan?.kind === 'meal'
            ? {
                ...currentPlan,
                dishes: currentPlan.dishes.map((dish) =>
                  dish.recipe.id === recipeId
                    ? { ...dish, recipe: { ...dish.recipe, voteCount } }
                    : dish
                ),
              }
            : currentPlan?.kind === 'hosting' && currentPlan.dishes
              ? {
                  ...currentPlan,
                  dishes: currentPlan.dishes.map((dish) =>
                    dish.recipe.id === recipeId
                      ? { ...dish, recipe: { ...dish.recipe, voteCount } }
                      : dish
                  ),
                }
              : currentPlan;
        const headline = nextPlan ? headlineDish(nextPlan)?.recipe : undefined;
        if (nextPlan !== currentPlan || d.recipe?.id === recipeId) {
          return {
            ...d,
            ...(nextPlan !== undefined ? { plan: nextPlan } : {}),
            ...(d.recipe?.id === recipeId
              ? { recipe: { ...d.recipe, voteCount } }
              : headline
                ? { recipe: headline }
                : {}),
          };
        }
        return d;
      });
      set({ schedule: next });
    },

    // ── applySmartDefaultsUpdate ──────────────────────────────────────────────
    applySmartDefaultsUpdate(defaults: SmartDefaultsDto) {
      const monday = absoluteMonday(defaults.weekStartDate);
      if (!monday) {
        void get().sync();
        return;
      }
      if (
        monday !== get().weekStartDate ||
        weekOffsetFor(monday, get().calendar?.referenceWeekStartDate) !== get().weekOffset
      )
        return;

      const prev = get().schedule;
      const defaultsByDayIndex = new Map(
        defaults.preSelectedRecipes?.map((r) => [r.dayIndex, r]) ?? []
      );

      const next = prev.map((d, index) => {
        const currentPlan = resolveDayPlan(d);
        if (
          currentPlan.kind === 'notCooking' ||
          currentPlan.kind === 'mystery' ||
          currentPlan.kind === 'hosting' ||
          (currentPlan.kind === 'meal' && !d._isPending)
        )
          return d;

        const smartDefault = defaultsByDayIndex.get(index);
        if (smartDefault) {
          const defaultRecipe: ScheduleRecipeDto = {
            id: smartDefault.recipeId ?? '',
            name: smartDefault.name ?? '',
            image: smartDefault.heroImageUrl ?? '',
            voteCount: smartDefault.voteCount ?? 0,
          };
          return {
            ...d,
            plan: mealPlan(defaultRecipe),
            recipe: defaultRecipe,
            _isPending: true,
            _voteCount: smartDefault.voteCount,
            _unanimousVote: smartDefault.unanimousVote,
            _isLocked: smartDefault.isLocked,
          };
        }

        if (d._isPending) {
          return {
            ...d,
            plan: emptyPlan(),
            recipe: undefined,
            _isPending: false,
            _voteCount: null,
            _unanimousVote: null,
          };
        }

        return d;
      });

      set({ schedule: next });
    },
  };
});

export function useTodayPlan(): TodayProjection {
  return useWeekStore(useShallow(selectTodayState));
}

if (typeof window !== 'undefined') {
  (window as any).__weekStore = useWeekStore;
  (window as any).__selectTodayState = selectTodayState;
}
