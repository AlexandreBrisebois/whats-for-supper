import type { SupperPlan } from '@/lib/planner/supperPlan';
import { DateOnly, type Guid } from '@microsoft/kiota-abstractions';
import { apiClient } from '@/lib/api/api-client';
import { calendarDayIndex } from '@/lib/deployment-calendar';
import { assignRecipeToDay } from '@/lib/api/planner';
import {
  headlineDish,
  mealPlan,
  normalizeDishPreparation,
  notCookingPlan,
  planToLegacyNonCooking,
} from '@/lib/planner/supperPlan';
import { normalizeSupperPreparation } from '@/lib/api/supper-servings';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models';
import type { WeekMutationCoordinator } from './mutationCoordinator';
import { selectTodayState, updateSlotInDays, upsertTodaySlotInPinned } from './projections';
import type { WeekState, WeekStoreGet, WeekStoreSet } from './types';

export function createTonightActions(
  set: WeekStoreSet,
  get: WeekStoreGet,
  coord: WeekMutationCoordinator
): Pick<
  WeekState,
  | 'assignTonightRecipe'
  | 'saveRecoveryRecipe'
  | 'markCooked'
  | 'confirmPreparation'
  | 'markOrderedIn'
> {
  return {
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
      const mutationId = coord.beginMutation('today_assign', weekMonday);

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
      assignRecipeToDay(0, dayIndex, recipe, calendar.referenceWeekStartDate).then(
        () => {
          coord.settleMutation(mutationId);
          void get().syncToday({ silent: true });
        },
        (err) => {
          coord.settleMutation(mutationId);
          console.error('[weekStore] assignTonightRecipe failed:', err);
          if (get().calendar?.today === actionDate) {
            set({
              pinnedCurrentWeek: prevPinned,
              ...(get().weekStartDate === weekMonday ? { schedule: prevSchedule } : {}),
            });
          }
        }
      );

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
      const mutationId = coord.beginMutation('today_assign', capturedCalendar.currentWeekStartDate);
      let succeeded = false;
      try {
        await assignRecipeToDay(
          0,
          calendarDayIndex(capturedCalendar),
          recipe,
          capturedCalendar.referenceWeekStartDate,
          true
        );
        succeeded = true;
      } finally {
        coord.settleMutation(mutationId);
      }
      if (succeeded) {
        await get().syncToday({ silent: true });
      }
    },

    async markCooked(recipeId) {
      const calendar = await get().ensureCalendar(true);
      const todayDate = DateOnly.parse(calendar.today);
      if (!todayDate || !recipeId) throw new Error('A recipe and date are required');

      const mutationId = coord.beginMutation('today_status', calendar.currentWeekStartDate);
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
        coord.settleMutation(mutationId);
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

      const mutationId = coord.beginMutation('today_status', calendar.currentWeekStartDate);
      apiClient.api.schedule.day
        .byDate(todayDate)
        .validate.post({ status: 3 })
        .catch((err) => console.error('[weekStore] markOrderedIn failed:', err))
        .finally(() => coord.settleMutation(mutationId));
    },
  };
}
