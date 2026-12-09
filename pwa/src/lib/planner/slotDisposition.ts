import { DateOnly } from '@microsoft/kiota-abstractions';
import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { apiClient } from '@/lib/api/api-client';
import { civilDate } from '@/lib/deployment-calendar';
import { nonCookingLabel } from './nonCooking';
import type { OriginalDisposition, ReplacementAction } from './replacementSession';
import { deferToFollowingWeek, moveTomorrow } from './slotMoves';
import type { PlannerSlot } from './slotQueries';
import { headlineDish, resolveDayPlan } from './supperPlan';

export async function resolveOccupiedSlot(
  slot: Pick<
    PlannerSlot,
    'weekOffset' | 'dayIndex' | 'date' | 'recipe' | 'referenceWeekStartDate' | 'removalToken'
  >,
  action: 'tomorrow' | 'next_week' | 'drop'
) {
  if (action === 'drop') {
    const date = DateOnly.parse(slot.date);
    if (!date || !slot.removalToken)
      throw new Error('Refresh your plan to confirm this supper before removing it.');
    await apiClient.api.schedule.day.byDate(date).remove.delete({
      queryParameters: { expectedPlanToken: slot.removalToken },
      options: [new RetryHandlerOptions({ maxRetries: 0 })],
    });
    return;
  }

  if (action === 'tomorrow') return moveTomorrow(slot);
  return deferToFollowingWeek(slot);
}

export async function disposeReplacementOriginal(
  slot: PlannerSlot,
  action: ReplacementAction
): Promise<OriginalDisposition> {
  const plan = slot.plan ?? resolveDayPlan(slot);
  const recipe = headlineDish(plan)?.recipe ?? slot.recipe;
  const base = {
    action,
    recipeName:
      recipe?.name ??
      (plan.kind === 'notCooking' || plan.kind === 'mystery' ? nonCookingLabel(plan) : ''),
    sourceDate: slot.date,
  };
  if (action === 'drop') {
    await resolveOccupiedSlot(slot, action);
    return base;
  }
  if (action === 'tomorrow') {
    const result = await moveTomorrow(slot);
    return {
      ...base,
      destinationDate:
        civilDate(result.destinationDate?.toString()) ?? result.destinationDate?.toString(),
    };
  }
  const result = await deferToFollowingWeek(slot);
  return {
    ...base,
    destinationDate: result.data.destinationDate?.toString(),
    spillover: (result.data.scheduledWeekOffset ?? 0) > slot.weekOffset + 1,
  };
}
