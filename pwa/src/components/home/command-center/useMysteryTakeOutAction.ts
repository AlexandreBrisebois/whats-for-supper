import { useRef, useState } from 'react';
import { saveNonCookingDay } from '@/lib/api/planner';
import type { CalendarContext } from '@/lib/deployment-calendar';
import { headlineDish, notCookingPlan, type SupperPlan } from '@/lib/planner/supperPlan';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import { selectTodayState, useWeekStore, type WeekState } from '@/store/weekStore';
import type { TakeOutSaveError } from './types';

interface UseMysteryTakeOutActionParams {
  calendar: CalendarContext | null | undefined;
  plan: SupperPlan;
  currentRecipe: ScheduleRecipeDto | null;
  sync: WeekState['syncToday'];
}

/** Handles single-flight replacement of a Mystery night plan with Take Out (`order_in`). */
export function useMysteryTakeOutAction({
  calendar,
  plan,
  currentRecipe,
  sync,
}: UseMysteryTakeOutActionParams) {
  const takeOutSubmission = useRef(false);
  const [takeOutPending, setTakeOutPending] = useState(false);
  const [takeOutError, setTakeOutError] = useState<TakeOutSaveError | null>(null);

  if (
    takeOutError &&
    (takeOutError.date !== calendar?.today ||
      takeOutError.recipe !== currentRecipe ||
      takeOutError.planKind !== plan.kind)
  ) {
    setTakeOutError(null);
  }

  const replaceMysteryWithTakeOut = async () => {
    if (takeOutSubmission.current) return;
    const source = selectTodayState(useWeekStore.getState());
    const sourceDate = source.calendar?.today;
    if (source.plan.kind !== 'mystery') return;
    const sameSource = () => {
      const current = selectTodayState(useWeekStore.getState());
      return current.calendar?.today === sourceDate && current.plan.kind === 'mystery';
    };
    takeOutSubmission.current = true;
    setTakeOutPending(true);
    setTakeOutError(null);
    try {
      const context = await useWeekStore.getState().ensureCalendar();
      if (context.today !== sourceDate || !sameSource()) return;
      const nextPlan = notCookingPlan({ kind: 'order_in', customLabel: null });
      await saveNonCookingDay(context.today, nextPlan.notCooking);
      // The captured date is committed. Do not replace a newer local plan or recipe.
      if (!sameSource()) return;
      useWeekStore.getState().applySlotUpdate({ date: context.today, plan: nextPlan, status: 3 });
    } catch {
      if (sameSource()) {
        // A save may have committed before a later publication failure. Reread
        // rather than claiming rollback or falling back to status-only validation.
        await sync();
        if (sameSource())
          setTakeOutError({
            date: sourceDate,
            recipe: headlineDish(source.plan)?.recipe ?? null,
            planKind: source.plan.kind,
          });
      }
    } finally {
      takeOutSubmission.current = false;
      setTakeOutPending(false);
    }
  };

  return {
    takeOutPending,
    takeOutError,
    replaceMysteryWithTakeOut,
  };
}
