import { getLocale, t, type Locale } from '@/locales';
import {
  addCivilDays,
  assertValidScheduleWeek,
  CALENDAR_ERROR,
  readCalendar,
} from '@/lib/deployment-calendar';
import { assignRecipeToDay, getSchedule, normalizeScheduleRecipe } from '@/lib/api/planner';
import type { SupperPreparation } from '@/lib/api/generated/models/index';
import { headlineDish, resolveDayPlan, type SupperPlan } from './supperPlan';

export type AssignmentRecipe = {
  id: string;
  name: string | null;
  image: string;
};

export type PlannerSlot = {
  referenceWeekStartDate?: string;
  weekOffset: number;
  dayIndex: number;
  date: string;
  plan?: SupperPlan;
  occurrenceId?: string | null;
  recipe: ReturnType<typeof normalizeScheduleRecipe>;
  status?: number;
  isPast?: boolean;
  preparation?: SupperPreparation | null;
  removalToken?: string | null;
};

export function slotHeadlineRecipe(slot: Pick<PlannerSlot, 'plan' | 'recipe'>) {
  return slot.plan
    ? (headlineDish(slot.plan)?.recipe ?? null)
    : normalizeScheduleRecipe(slot.recipe);
}

export async function getPlannerSlot(
  weekOffset: number,
  dayIndex: number,
  referenceWeekStartDate?: string,
  locale?: Locale
): Promise<PlannerSlot | null> {
  const resolvedLocale = locale ?? getLocale();
  const schedule = await getSchedule(weekOffset, referenceWeekStartDate);
  const calendar = readCalendar(schedule?.calendar);
  if (!calendar) throw new Error(CALENDAR_ERROR);
  if (referenceWeekStartDate && referenceWeekStartDate !== calendar.referenceWeekStartDate)
    throw new Error(
      t(
        'recipes.selectedWeekInvalid',
        'Could not confirm the selected week. Refresh your plan.',
        resolvedLocale
      )
    );
  const day = schedule?.days?.[dayIndex];
  if (!day?.date) return null;
  if (day.date !== addCivilDays(calendar.referenceWeekStartDate, weekOffset * 7 + dayIndex))
    throw new Error(
      t(
        'recipes.selectedDateInvalid',
        'Could not confirm the selected date. Refresh your plan.',
        resolvedLocale
      )
    );

  const plan = resolveDayPlan(day);
  const recipe = headlineDish(plan)?.recipe ?? null;

  return {
    referenceWeekStartDate: calendar.referenceWeekStartDate,
    weekOffset,
    dayIndex,
    date: day.date,
    plan,
    occurrenceId: day.occurrenceId ? String(day.occurrenceId) : null,
    recipe,
    status: day.status ?? undefined,
    isPast: day.date < calendar.today,
    preparation: day.preparation ?? null,
    removalToken: day.removalToken,
  };
}

export async function assignRecipeToEmptySlot(
  weekOffset: number,
  dayIndex: number,
  recipe: AssignmentRecipe,
  referenceWeekStartDate?: string
) {
  if (!referenceWeekStartDate) throw new Error(CALENDAR_ERROR);
  await assignRecipeToDay(weekOffset, dayIndex, recipe, referenceWeekStartDate, true);
}

export const MAX_OPEN_SLOT_SCAN_WEEKS = 12;

export async function findFirstOpenPlannerSlot(
  startWeekOffset = 0,
  startDayIndex = 0,
  maxWeeksToScan = MAX_OPEN_SLOT_SCAN_WEEKS,
  referenceWeekStartDate?: string
) {
  const boundedWeeks = Math.min(Math.max(0, Math.trunc(maxWeeksToScan)), MAX_OPEN_SLOT_SCAN_WEEKS);
  for (
    let weekOffset = startWeekOffset;
    weekOffset < startWeekOffset + boundedWeeks;
    weekOffset++
  ) {
    const schedule = await getSchedule(weekOffset, referenceWeekStartDate);
    const validated = assertValidScheduleWeek(schedule, weekOffset, referenceWeekStartDate);
    referenceWeekStartDate ??= validated.referenceWeekStartDate;

    const startIndex = weekOffset === startWeekOffset ? startDayIndex : 0;
    const dayIndex = validated.days.findIndex((day, index) => {
      const plan = resolveDayPlan(day);
      return (
        index >= startIndex &&
        day.date! >= validated.calendar.today &&
        day.status === 0 &&
        !day.removalToken &&
        plan.kind === 'empty'
      );
    });

    if (dayIndex >= 0) {
      return { weekOffset, dayIndex, referenceWeekStartDate };
    }
  }

  return null;
}
