import { absoluteMonday, civilDate } from '@/lib/deployment-calendar';
import { useWeekStore } from '@/store/weekStore';

/**
 * Syncs the active Planner week and, when Planner is viewing another week
 * (`weekOffset !== 0`), reconciles `pinnedCurrentWeek` whenever a hosting
 * mutation touches Today, a date in the pinned current week, or an occasion
 * currently shown in the pinned current week.
 */
export async function syncHostingWeek(
  affectedDates: Array<unknown> = [],
  occasionId?: string | null
): Promise<void> {
  const weekState = useWeekStore.getState();
  await weekState.sync?.();
  const normalizedDates = affectedDates
    .map((date) => civilDate(date))
    .filter((date): date is string => Boolean(date));
  const firstMonday =
    normalizedDates.map((date) => absoluteMonday(date)).find(Boolean) ??
    weekState.weekStartDate ??
    null;
  if (firstMonday && typeof useWeekStore.setState === 'function') {
    const previous = useWeekStore.getState().ingredientProjectionUpdate;
    useWeekStore.setState({
      ingredientProjectionUpdate: {
        weekStartDate: firstMonday,
        sequence: (previous?.sequence ?? 0) + 1,
      },
    });
  }
  if (weekState.weekOffset === 0 || !weekState.syncToday) {
    return;
  }
  const today = weekState.calendar?.today ?? null;
  const pinnedDays = weekState.pinnedCurrentWeek?.days ?? [];
  const touchesToday = Boolean(today && normalizedDates.includes(today));
  const touchesPinnedDate =
    normalizedDates.length > 0 &&
    pinnedDays.some((day) => Boolean(day.date && normalizedDates.includes(String(day.date))));
  const touchesPinnedOccasion = Boolean(
    occasionId &&
    pinnedDays.some(
      (day) => day.plan?.kind === 'hosting' && String(day.plan.occasionId) === String(occasionId)
    )
  );
  if (touchesToday || touchesPinnedDate || touchesPinnedOccasion) {
    await weekState.syncToday();
  }
}
