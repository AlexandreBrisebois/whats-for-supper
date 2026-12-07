import type { ScheduleRecipeDto, SupperPlanDto } from '../../src/lib/api/generated/models/index';
import { deriveSupperPlan } from '../../src/testing/builders';

export function planHeadlineRecipe(plan?: SupperPlanDto | null): ScheduleRecipeDto | null {
  if (
    !plan ||
    (plan.kind !== 'meal' && plan.kind !== 'hosting') ||
    !('dishes' in plan) ||
    !Array.isArray(plan.dishes)
  )
    return null;
  return plan.dishes[0]?.recipe ?? null;
}

export function dayRecipe(
  day?: { plan?: SupperPlanDto | null; recipe?: ScheduleRecipeDto | null } | null
): ScheduleRecipeDto | null {
  if (!day) return null;
  return day.recipe ?? planHeadlineRecipe(day.plan);
}

export function dayAllRecipes(
  day?: { plan?: SupperPlanDto | null; recipe?: ScheduleRecipeDto | null } | null
): ScheduleRecipeDto[] {
  if (!day) return [];
  if (
    (day.plan?.kind === 'meal' || day.plan?.kind === 'hosting') &&
    'dishes' in day.plan &&
    Array.isArray(day.plan.dishes)
  ) {
    return day.plan.dishes
      .map((dish) => dish.recipe)
      .filter((recipe): recipe is ScheduleRecipeDto => Boolean(recipe));
  }
  const single = dayRecipe(day);
  return single ? [single] : [];
}

export type MockDishRole = 'main' | 'side' | 'dessert' | 'appetizer' | 'beverage';

const MOCK_DISH_COURSE_RANK: Record<MockDishRole, number> = {
  appetizer: 1,
  main: 2,
  side: 3,
  dessert: 4,
  beverage: 5,
};

export function deriveMockDishRole(mealTypes?: readonly string[] | null): MockDishRole {
  if (!Array.isArray(mealTypes)) return 'main';
  if (mealTypes.includes('Sides')) return 'side';
  if (mealTypes.includes('Dessert')) return 'dessert';
  if (mealTypes.includes('Appetizer')) return 'appetizer';
  if (mealTypes.includes('Beverage')) return 'beverage';
  return 'main';
}

export function sortMockDishesByCourse<T extends { role?: string | null }>(
  dishes: readonly T[]
): T[] {
  return [...dishes].sort(
    (a, b) =>
      (MOCK_DISH_COURSE_RANK[(a.role as MockDishRole) ?? 'main'] ?? 2) -
      (MOCK_DISH_COURSE_RANK[(b.role as MockDishRole) ?? 'main'] ?? 2)
  );
}

export function planNonCooking(
  plan?: SupperPlanDto | null
): { kind: string; customLabel?: string | null } | null {
  if (!plan || plan.kind !== 'notCooking') return null;
  const nc = (plan as { notCooking?: { kind?: string | null; customLabel?: string | null } | null })
    .notCooking;
  if (!nc) return null;
  return {
    kind: nc.kind ?? 'order_in',
    customLabel: nc.customLabel ?? null,
  };
}

export function syncDayPlan<
  T extends {
    plan?: SupperPlanDto | null;
    recipe?: ScheduleRecipeDto | null;
    status?: number | null;
    nonCooking?: { kind?: string | null; customLabel?: string | null } | null;
  },
>(day: T): T {
  let nextPlan = day.plan;
  if (day.recipe != null) {
    if (day.plan?.kind !== 'meal' || planHeadlineRecipe(day.plan) !== day.recipe) {
      nextPlan = deriveSupperPlan({
        recipe: day.recipe,
        status: day.status,
        nonCooking: day.nonCooking,
      });
    }
  } else if (day.status === 3) {
    if (day.nonCooking != null) {
      nextPlan = deriveSupperPlan({
        recipe: null,
        status: 3,
        nonCooking: day.nonCooking,
      });
    } else if (!day.plan || day.plan.kind === 'empty' || day.plan.kind === 'meal') {
      nextPlan = deriveSupperPlan({ recipe: null, status: 3, nonCooking: null });
    }
  } else if (!day.plan) {
    nextPlan = deriveSupperPlan({
      recipe: null,
      status: day.status,
      nonCooking: day.nonCooking,
    });
  }
  const { recipe: legacyRecipe, nonCooking: legacyNonCooking, ...rest } = day;
  if (legacyRecipe === undefined && legacyNonCooking === undefined && nextPlan === day.plan) {
    return day;
  }
  return { ...rest, plan: nextPlan } as T;
}

export function syncSchedulePlans<T extends { days?: any[] | null }>(schedule: T): T {
  if (!Array.isArray(schedule.days)) return schedule;
  return {
    ...schedule,
    days: schedule.days.map((day) => (day && typeof day === 'object' ? syncDayPlan(day) : day)),
  };
}

export const FIXED_E2E_TIMESTAMP = '2026-05-04T12:00:00.000Z';

export const FILTER_MAIN_IDS = {
  BEEF: 'beef',
  POULTRY: 'poultry',
  PORK: 'pork',
  FISH: 'fish',
  PASTA: 'pasta',
  VEGETARIAN: 'vegetarian',
} as const;

const ACTIVE_SEARCH_BOOLEAN_FILTERS = [
  'newRecipes',
  'neverCooked',
  'familyFavorite',
  'quickOnly',
  'vegetarianOnly',
  'notCookedInLongTime',
  'reportedOnly',
  'readyToReviewOnly',
  'discoverableOnly',
  'gotoOnly',
] as const;

export function mockSearchMode(requestBody: unknown): 'discovery' | 'explicit' | 'similar' {
  const request = (requestBody ?? {}) as Record<string, unknown>;
  if (request.similarToRecipeId) return 'similar';
  if (typeof request.query === 'string' && request.query.trim()) return 'explicit';

  const preferences = (request.preferences ?? {}) as Record<string, unknown>;
  if (
    Array.isArray(preferences.concepts) &&
    preferences.concepts.some((concept) => typeof concept === 'string' && concept.trim())
  ) {
    return 'explicit';
  }

  const filters = (request.filters ?? {}) as Record<string, unknown>;
  const hasSelection = ['cuisines', 'mealTypes'].some(
    (key) =>
      Array.isArray(filters[key]) &&
      filters[key].some((value) => typeof value === 'string' && value.trim())
  );
  const hasTrueFlag = ACTIVE_SEARCH_BOOLEAN_FILTERS.some((key) => filters[key] === true);
  return hasSelection || hasTrueFlag ? 'explicit' : 'discovery';
}
