import {
  absoluteMonday,
  calendarTime,
  readCalendar,
  weekOffsetFor,
} from '@/lib/deployment-calendar';
import { emptyPlan, headlineDish, mealPlan, resolveDayPlan } from '@/lib/planner/supperPlan';
import type { ScheduleDays, ScheduleRecipeDto, SmartDefaultsDto } from '@/lib/api/generated/models';
import { usePlannerStore } from '@/store/plannerStore';
import type { WeekMutationCoordinator } from './mutationCoordinator';
import {
  buildPinnedDays,
  buildScheduleDays,
  hasPendingMutationsForWeek,
  isStaleRevision,
  nextRevision,
  readRevision,
  selectTodayState,
  updateSlotInDays,
  upsertTodaySlotInPinned,
} from './projections';
import type { WeekState, WeekStoreGet, WeekStoreSet } from './types';

export function createSseActions(
  set: WeekStoreSet,
  get: WeekStoreGet,
  coord: WeekMutationCoordinator
): Pick<
  WeekState,
  | 'releaseDeferredSnapshotIfSettled'
  | 'applySnapshot'
  | 'applySlotUpdate'
  | 'applyVoteUpdate'
  | 'applySmartDefaultsUpdate'
> {
  return {
    releaseDeferredSnapshotIfSettled(validWeek = true) {
      if (!validWeek) {
        set({ deferredWeekSnapshot: null });
        return;
      }
      coord.reconcileSettledMoves();
      const current = get();
      if (
        !coord.hasMovementContext() &&
        current.deferredWeekSnapshot &&
        Object.keys(current.pendingMutations).length === 0 &&
        !usePlannerStore.getState().isDragActive
      ) {
        const deferred = current.deferredWeekSnapshot;
        set({ deferredWeekSnapshot: null });
        current.applySnapshot(deferred);
      }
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
          coord.acceptCalendarContext(incomingCal, null, null);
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

      coord.applyOwnedSession();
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
}
