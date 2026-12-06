import { absoluteMonday, calendarTime } from '@/lib/deployment-calendar';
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
} from '@/lib/api/planner';
import {
  deriveDishRole,
  emptyPlan,
  headlineDish,
  insertDishOptimistically,
  mealPlan,
  promoteDishOptimistically,
  removeDishOptimistically,
  resolveDayPlan,
  type HostingPlan,
  type MealPlan,
} from '@/lib/planner/supperPlan';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models';
import { t } from '@/locales';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { usePlannerStore } from '@/store/plannerStore';
import { useUiStore } from '@/store/uiStore';
import type { WeekMutationCoordinator } from './mutationCoordinator';
import {
  buildPinnedDays,
  buildScheduleDays,
  isStaleRevision,
  nextRevision,
  reconcileExtras,
  removeRecipeFromGroceryItems,
  updateSlotInDays,
  upsertTodaySlotInPinned,
} from './projections';
import type { WeekState, WeekStoreGet, WeekStoreSet } from './types';

export function createScheduleActions(
  set: WeekStoreSet,
  get: WeekStoreGet,
  coord: WeekMutationCoordinator
): Pick<
  WeekState,
  | 'assignRecipe'
  | 'removeRecipe'
  | 'addDish'
  | 'showDishFirst'
  | 'removeDish'
  | 'reorderLocally'
  | 'commitMove'
  | 'moveRecipe'
  | 'openVoting'
  | 'closeVoting'
  | 'lockWeek'
> {
  return {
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
      const mutationId = coord.beginSlotWrite('assign', weekStartDate);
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
        coord.finishSlotWrite(mutationId);
      }
    },

    // ── removeRecipe ──────────────────────────────────────────────────────────
    removeRecipe(dayIndex, date) {
      const mutationId = coord.beginSlotWrite('remove', get().weekStartDate);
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
        .finally(() => coord.finishSlotWrite(mutationId));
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
      return coord.runDishMutation(dayIndex, date, 'assign', optimisticPlan, () =>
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
      return coord.runDishMutation(
        dayIndex,
        date,
        'assign',
        { kind: 'meal', dishes: nextDishes },
        () => upsertSupperDish(date, recipeId, { occurrenceId, headline: true })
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
      return coord.runDishMutation(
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
      const mutationId = coord.beginMove(
        weekStartDate,
        weekOffset,
        calendar?.referenceWeekStartDate
      );
      moveRecipeApi(weekOffset, recipeToMove.id, to, from, calendar?.referenceWeekStartDate).then(
        () => coord.finishMovement(mutationId),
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
          coord.finishMovement(mutationId);
        }
      );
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
          coord.applyOwnedSession();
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
  };
}
