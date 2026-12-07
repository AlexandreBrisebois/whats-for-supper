import type { IngredientContext } from '@/lib/api/recipes';
import { selectTodayState, useWeekStore } from '@/store/weekStore';

/** Existing schedule and resume signals invalidate a captured dated ingredient read. */
export function subscribeIngredientProjectionInvalidation(
  context: IngredientContext | undefined,
  invalidate: () => void
): () => void {
  const unsubscribeWeek = useWeekStore.subscribe((state, before) => {
    const hint = state.ingredientProjectionUpdate;
    if (hint && hint !== before.ingredientProjectionUpdate) {
      // Defaults and unassigned recipe corrections can affect any proposed date.
      // The reader compares the returned semantic version before announcing a change.
      invalidate();
      return;
    }
    if (state.groceryRefresh !== before.groceryRefresh || state.schedule !== before.schedule) {
      invalidate();
      return;
    }
    const today = selectTodayState(state);
    const prevToday = selectTodayState(before);
    const todayHeadcount = today.plan.kind === 'hosting' ? today.plan.headcount : null;
    const prevTodayHeadcount = prevToday.plan.kind === 'hosting' ? prevToday.plan.headcount : null;
    if (
      (!context || today.calendar?.today === context.supperDate) &&
      (today.currentRecipe !== prevToday.currentRecipe ||
        today.occurrenceId !== prevToday.occurrenceId ||
        today.status !== prevToday.status ||
        today.calendarVersion !== prevToday.calendarVersion ||
        todayHeadcount !== prevTodayHeadcount)
    ) {
      invalidate();
    }
  });
  const resume = () => {
    if (document.visibilityState !== 'hidden') invalidate();
  };
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', resume);
  return () => {
    unsubscribeWeek();
    window.removeEventListener('focus', resume);
    document.removeEventListener('visibilitychange', resume);
  };
}
