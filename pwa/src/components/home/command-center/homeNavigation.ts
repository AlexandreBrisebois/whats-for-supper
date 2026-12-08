import { ROUTES } from '@/lib/constants/routes';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import { planDishes, type SupperPlan } from '@/lib/planner/supperPlan';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';

/** Builds the `/recipes` search URL pre-targeted to today's planner slot. */
export function buildTodaySearchUrl(context: CalendarContext): string {
  const params = new URLSearchParams({
    focus: 'search',
    addToDay: String(calendarDayIndex(context)),
    weekOffset: '0',
    referenceWeekStartDate: context.referenceWeekStartDate,
  });
  return `/recipes?${params}`;
}

/** Builds the `/planner` edit URL for the active week and optional today date. */
export function buildPlannerEditUrl(
  calendar?: Pick<CalendarContext, 'referenceWeekStartDate' | 'today'> | null,
  options: { includePlanDate?: boolean } = {}
): string {
  const referenceWeekStartDate = calendar?.referenceWeekStartDate ?? '';
  if (options.includePlanDate === false) {
    return `${ROUTES.PLANNER}?weekOffset=0&referenceWeekStartDate=${referenceWeekStartDate}`;
  }
  return `${ROUTES.PLANNER}?weekOffset=0&referenceWeekStartDate=${referenceWeekStartDate}&planDate=${calendar?.today ?? ''}`;
}

/** Selects the dish recipe to open in Cook Mode from today's plan. */
export function selectCookModeTarget(
  plan: SupperPlan,
  currentRecipe: ScheduleRecipeDto | null,
  targetRecipeId?: string
): ScheduleRecipeDto | null {
  const dishes = planDishes(plan) ?? [];
  const targetDish =
    (targetRecipeId ? dishes.find((d) => d.recipe.id === targetRecipeId) : undefined) ??
    dishes.find((d) => !d.preparation) ??
    dishes[0];
  return targetDish?.recipe ?? currentRecipe;
}
