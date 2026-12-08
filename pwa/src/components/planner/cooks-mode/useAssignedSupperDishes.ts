import { useEffect, useState } from 'react';
import { planDishes, type SupperDish } from '@/lib/planner/supperPlan';
import type { IngredientContext } from '@/lib/api/recipes';
import { useWeekStore } from '@/store/weekStore';

function readLiveSupperDishes(ingredientContext?: IngredientContext): SupperDish[] | null {
  if (ingredientContext?.context !== 'assigned') return null;
  const state = useWeekStore.getState?.();
  if (!state) return null;
  const match =
    state.schedule?.find(
      (d) =>
        d.date === ingredientContext.supperDate && d.occurrenceId === ingredientContext.occurrenceId
    ) ??
    state.pinnedCurrentWeek?.days?.find(
      (d) =>
        d.date === ingredientContext.supperDate && d.occurrenceId === ingredientContext.occurrenceId
    );
  return planDishes(match?.plan);
}

/**
 * Subscribes to `useWeekStore` for live dish updates when cooking an assigned supper,
 * falling back to `propDishes` when the store does not yet hold the day.
 */
export function useAssignedSupperDishes(
  ingredientContext: IngredientContext | undefined,
  propDishes: SupperDish[] | undefined
): SupperDish[] {
  const [, setWeekStoreTick] = useState(0);

  useEffect(() => {
    if (typeof useWeekStore.subscribe !== 'function') return;
    return useWeekStore.subscribe(() => {
      setWeekStoreTick((tick) => tick + 1);
    });
  }, []);

  const liveSupperDishes = readLiveSupperDishes(ingredientContext);
  return ingredientContext?.context === 'assigned' ? (liveSupperDishes ?? propDishes ?? []) : [];
}
