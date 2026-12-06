import {
  absoluteMonday,
  calendarIdentity,
  calendarTime,
  readCalendar,
  type CalendarAnchor,
  type CalendarContext,
} from '@/lib/deployment-calendar';
import { getSchedule, type ScheduleDay } from '@/lib/api/planner';
import {
  headlineDish,
  resolveDayPlan,
  type HostingPlan,
  type MealPlan,
} from '@/lib/planner/supperPlan';
import type { ScheduleDays } from '@/lib/api/generated/models';
import { t } from '@/locales';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { usePlannerStore } from '@/store/plannerStore';
import { useUiStore } from '@/store/uiStore';
import {
  buildPinnedDays,
  buildScheduleDays,
  hasPendingMutationsForWeek,
  nextRevision,
  readRevision,
  removeRecipeFromGroceryItems,
  updateSlotInDays,
} from './projections';
import type {
  PendingScheduleMutation,
  PinnedCurrentWeek,
  WeekStoreGet,
  WeekStoreSet,
} from './types';

export function createWeekMutationCoordinator(set: WeekStoreSet, get: WeekStoreGet) {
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

  const beginMove = (
    weekStartDate: string | null,
    weekOffset: number,
    referenceWeekStartDate?: string
  ): string => {
    const mutationId = beginMutation('move', weekStartDate);
    outstandingMoves++;
    ++moveReadGeneration;
    moveReadInFlight = false;
    movementContext = { weekOffset, weekStartDate, referenceWeekStartDate };
    stopWatchingMovement ??= usePlannerStore.subscribe((planner, previous) => {
      if (planner.isDragActive && !previous.isDragActive) {
        ++moveReadGeneration;
        moveReadInFlight = false;
      }
      if (planner.isDragActive !== previous.isDragActive) reconcileSettledMoves();
    });
    return mutationId;
  };

  return {
    nextLoadingFrame: () => ++loadingFrame,
    isLoadingFrame: (frame: number) => loadingFrame === frame,
    getCalendarRefresh: () => calendarRefresh,
    setCalendarRefresh: (p: Promise<CalendarContext> | null) => {
      calendarRefresh = p;
    },
    hasMovementContext: () => Boolean(movementContext),
    beginMove,
    reconcileSettledMoves,
    finishMovement,
    beginMutation,
    settleMutation,
    beginSlotWrite,
    finishSlotWrite,
    applyAuthoritativeWeekSnapshot,
    runDishMutation,
    applyOwnedSession,
    acceptCalendarContext,
  };
}

export type WeekMutationCoordinator = ReturnType<typeof createWeekMutationCoordinator>;
