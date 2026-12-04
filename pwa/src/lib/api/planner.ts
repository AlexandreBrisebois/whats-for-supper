import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { DateOnly, type Guid } from '@microsoft/kiota-abstractions';
import { normalizeGroceryItems } from './grocery-quantities';
import { normalizeSupperPreparation } from './supper-servings';
import { normalizeDishPreparation, normalizeSupperPlan } from '@/lib/planner/supperPlan';
import { apiClient } from './api-client';
import { useDiscoveryStore } from '@/store/discoveryStore';
import type {
  NonCookingPlanDto,
  ScheduleDays,
  ScheduleDayDto,
  ScheduleRecipeDto,
  SmartDefaultsDto,
} from './generated/models';

export { normalizeDishPreparation };

export type ScheduleDay = ScheduleDayDto;
export type ScheduleResponse = ScheduleDays;
export type SmartDefaultsResponse = SmartDefaultsDto;

function readRecord(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export function normalizeScheduleRecipe(recipe: unknown): ScheduleRecipeDto | null {
  const raw = readRecord(recipe);
  if (!raw) return null;

  const directId = raw.id;
  if (typeof directId === 'string' && directId.length > 0) {
    return raw as ScheduleRecipeDto;
  }

  const nestedData = readRecord(raw.data);
  if (nestedData && typeof nestedData.id === 'string' && nestedData.id.length > 0) {
    return nestedData as ScheduleRecipeDto;
  }

  const additionalData = readRecord(raw.additionalData);
  if (additionalData && typeof additionalData.id === 'string' && additionalData.id.length > 0) {
    return additionalData as ScheduleRecipeDto;
  }

  return null;
}

export function referenceRequest(referenceWeekStartDate?: string) {
  return referenceWeekStartDate
    ? {
        queryParameters: { referenceWeekStartDate: DateOnly.parse(referenceWeekStartDate)! },
      }
    : undefined;
}

function normalizeScheduleDay(day: ScheduleDayDto): ScheduleDay {
  return {
    ...day,
    ...(day.plan !== undefined ? { plan: normalizeSupperPlan(day.plan) } : {}),
    preparation: normalizeSupperPreparation(day.preparation),
  };
}

export const getSchedule = async (
  weekOffset: number,
  referenceWeekStartDate?: string,
  noRetry = false
): Promise<ScheduleResponse | undefined> => {
  const result = await apiClient.api.schedule.get({
    ...(noRetry ? { options: [new RetryHandlerOptions({ maxRetries: 0 })] } : {}),
    queryParameters: {
      weekOffset,
      ...(referenceWeekStartDate
        ? { referenceWeekStartDate: DateOnly.parse(referenceWeekStartDate)! }
        : {}),
    },
  });
  const data = result?.data;
  return data?.weekOffset !== undefined
    ? {
        ...data,
        groceryItems: normalizeGroceryItems(data.groceryItems),
        days: data.days?.map(normalizeScheduleDay),
      }
    : undefined;
};

export const lockSchedule = async (
  weekOffset: number,
  referenceWeekStartDate?: string,
  votingRoundId?: string
) => {
  const result = await apiClient.api.schedule.lock.post({
    queryParameters: {
      weekOffset,
      ...referenceRequest(referenceWeekStartDate)?.queryParameters,
      ...(votingRoundId ? { votingRoundId } : {}),
    },
  });
  void useDiscoveryStore.getState().refreshSession();
  return result?.data || result;
};

export const moveRecipe = async (
  weekOffset: number,
  recipeId: string,
  toIndex: number,
  fromIndex: number,
  referenceWeekStartDate?: string
) => {
  const result = await apiClient.api.schedule.move.post(
    { weekOffset, recipeId, toIndex, fromIndex },
    referenceRequest(referenceWeekStartDate)
  );
  void useDiscoveryStore.getState().refreshSession();
  return result;
};

export const getFillTheGap = async (weekOffset = 0, referenceWeekStartDate?: string) => {
  const result = await apiClient.api.schedule.fillTheGap.get({
    queryParameters: { weekOffset, ...referenceRequest(referenceWeekStartDate)?.queryParameters },
  });
  const data = result?.data || result;
  return Array.isArray(data) ? data : [];
};

export const assignRecipeToDay = async (
  weekOffset: number,
  dayIndex: number,
  recipe: { id: string; name: string | null; image: string },
  referenceWeekStartDate?: string,
  requireEmpty = false
) => {
  const result = await apiClient.api.schedule.assign.post(
    {
      weekOffset,
      dayIndex,
      recipeId: recipe.id,
      ...(requireEmpty ? { requireEmpty: true } : {}),
    },
    referenceWeekStartDate
      ? {
          queryParameters: { referenceWeekStartDate: DateOnly.parse(referenceWeekStartDate)! },
          ...(requireEmpty ? { options: [new RetryHandlerOptions({ maxRetries: 0 })] } : {}),
        }
      : undefined
  );
  void useDiscoveryStore.getState().refreshSession();
  return result;
};

export const openVoting = async (weekOffset: number, referenceWeekStartDate?: string) => {
  const result = await apiClient.api.schedule.voting.open.post({
    queryParameters: { weekOffset, ...referenceRequest(referenceWeekStartDate)?.queryParameters },
  });
  void useDiscoveryStore.getState().refreshSession();
  return result;
};

export const removeRecipeFromDay = async (date: string) => {
  const result = await apiClient.api.schedule.day.byDate(DateOnly.parse(date)!).remove.delete();
  void useDiscoveryStore.getState().refreshSession();
  return result;
};

export const upsertSupperDish = async (
  date: string,
  recipeId: string,
  body: { occurrenceId: string; headline?: boolean }
): Promise<ScheduleDay | undefined> => {
  const parsedDate = DateOnly.parse(date);
  if (!parsedDate) throw new Error('Invalid date');
  const result = await apiClient.api.schedule.day
    .byDate(parsedDate)
    .dishes.byRecipeId(recipeId as Guid)
    .put({
      occurrenceId: body.occurrenceId as Guid,
      ...(body.headline !== undefined ? { headline: body.headline } : {}),
    });
  void useDiscoveryStore.getState().refreshSession();
  return result?.data ? normalizeScheduleDay(result.data) : undefined;
};

export const removeSupperDish = async (
  date: string,
  recipeId: string,
  occurrenceId: string
): Promise<ScheduleDay | undefined> => {
  const parsedDate = DateOnly.parse(date);
  if (!parsedDate) throw new Error('Invalid date');
  const result = await apiClient.api.schedule.day
    .byDate(parsedDate)
    .dishes.byRecipeId(recipeId as Guid)
    .delete({
      queryParameters: { occurrenceId: occurrenceId as Guid },
    });
  void useDiscoveryStore.getState().refreshSession();
  return result?.data ? normalizeScheduleDay(result.data) : undefined;
};

export const getSmartDefaults = async (
  weekOffset: number,
  referenceWeekStartDate?: string
): Promise<SmartDefaultsResponse | null> => {
  try {
    const result = await apiClient.api.schedule
      .byWeekOffset(weekOffset)
      .smartDefaults.get(referenceRequest(referenceWeekStartDate));
    const data = result?.data;
    return data?.weekOffset !== undefined ? data : null;
  } catch {
    return null;
  }
};

export async function saveNonCookingDay(
  date: string,
  plan: NonCookingPlanDto,
  options?: { replaceRecipe?: boolean }
) {
  const parsed = DateOnly.parse(date);
  if (!parsed) throw new Error('Invalid date');
  const result = await apiClient.api.schedule.day.byDate(parsed).validate.post({
    status: 3,
    nonCooking: plan,
    ...(options?.replaceRecipe ? { replaceRecipe: true } : {}),
  });
  void useDiscoveryStore.getState().refreshSession();
  return result;
}
