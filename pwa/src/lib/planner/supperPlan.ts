import { normalizeScheduleRecipe } from '@/lib/api/planner';
import type {
  NonCookingPlanDto,
  ScheduleRecipeDto,
  SupperDishDto_role,
  SupperPlanDto,
} from '@/lib/api/generated/models';

export type SupperDishRole = SupperDishDto_role;

export interface SupperDish {
  role: SupperDishRole;
  recipe: ScheduleRecipeDto;
}

export interface EmptyPlan {
  kind: 'empty';
}

export interface MealPlan {
  kind: 'meal';
  dishes: SupperDish[];
}

export type NotCookingKind = 'order_in' | 'eating_out' | 'custom';

export interface NotCookingContent {
  kind: NotCookingKind;
  customLabel?: string | null;
}

export interface NotCookingPlan {
  kind: 'notCooking';
  notCooking: NotCookingContent;
}

export interface MysteryPlan {
  kind: 'mystery';
}

export type SupperPlan = EmptyPlan | MealPlan | NotCookingPlan | MysteryPlan;

const VALID_DISH_ROLES = new Set<SupperDishRole>([
  'main',
  'side',
  'dessert',
  'appetizer',
  'beverage',
]);

function normalizeDishRole(role: unknown): SupperDishRole {
  return typeof role === 'string' && VALID_DISH_ROLES.has(role as SupperDishRole)
    ? (role as SupperDishRole)
    : 'main';
}

function normalizeNotCookingKind(kind: unknown): NotCookingKind {
  if (kind === 'eating_out' || kind === 'custom' || kind === 'order_in') return kind;
  return 'order_in';
}

const EMPTY_PLAN: EmptyPlan = Object.freeze({ kind: 'empty' });
const MYSTERY_PLAN: MysteryPlan = Object.freeze({ kind: 'mystery' });

export function emptyPlan(): EmptyPlan {
  return EMPTY_PLAN;
}

export function mealPlan(
  recipe: ScheduleRecipeDto | { id: string; name?: string | null; image?: string | null },
  role: SupperDishRole = 'main'
): MealPlan {
  return {
    kind: 'meal',
    dishes: [{ role, recipe: recipe as ScheduleRecipeDto }],
  };
}

export function notCookingPlan(
  nc?: { kind?: string | null; customLabel?: string | null } | null
): NotCookingPlan {
  return {
    kind: 'notCooking',
    notCooking: {
      kind: normalizeNotCookingKind(nc?.kind),
      customLabel: nc?.customLabel ?? null,
    },
  };
}

export function mysteryPlan(): MysteryPlan {
  return MYSTERY_PLAN;
}

export function planFromNonCooking(
  nc?: NonCookingPlanDto | NotCookingContent | null
): NotCookingPlan | MysteryPlan {
  if (nc?.kind === 'mystery') return mysteryPlan();
  return notCookingPlan(nc);
}

/**
 * Transitional helper for Slice 2 compatibility fields on UILocalScheduleDay, TodayProjection,
 * and PlannerSlot until the consumer wave removes legacy `nonCooking` reads.
 */
export function planToLegacyNonCooking(plan?: SupperPlan | null): NonCookingPlanDto | null {
  if (!plan) return null;
  if (plan.kind === 'mystery') return { kind: 'mystery', customLabel: null };
  if (plan.kind === 'notCooking') {
    return {
      kind: plan.notCooking.kind,
      customLabel: plan.notCooking.customLabel ?? null,
    };
  }
  return null;
}

/**
 * Returns the headline (first) dish of any dish-bearing SupperPlan, or null otherwise.
 * This is the single place in the PWA allowed to index `dishes[0]`.
 */
export function headlineDish(plan?: SupperPlan | SupperPlanDto | null): SupperDish | null {
  if (!plan || !('dishes' in plan) || !Array.isArray(plan.dishes)) return null;
  const first = plan.dishes[0];
  if (!first) return null;
  const recipe = normalizeScheduleRecipe(first.recipe);
  if (!recipe) return null;
  return {
    role: normalizeDishRole(first.role),
    recipe,
  };
}

export function normalizeSupperPlan(plan: unknown): SupperPlan {
  if (!plan || typeof plan !== 'object') return emptyPlan();
  const raw = plan as Record<string, unknown>;
  if (raw.kind === 'empty') return emptyPlan();
  if (raw.kind === 'mystery') return mysteryPlan();
  if (raw.kind === 'notCooking') {
    const nc =
      raw.notCooking && typeof raw.notCooking === 'object'
        ? (raw.notCooking as { kind?: string | null; customLabel?: string | null })
        : null;
    return notCookingPlan(nc);
  }
  if (raw.kind === 'meal') {
    const rawDishes = Array.isArray(raw.dishes) ? raw.dishes : [];
    const dishes: SupperDish[] = [];
    for (const item of rawDishes) {
      if (!item || typeof item !== 'object') continue;
      const dish = item as { role?: unknown; recipe?: unknown };
      const recipe = normalizeScheduleRecipe(dish.recipe);
      if (!recipe) continue;
      dishes.push({ role: normalizeDishRole(dish.role), recipe });
    }
    return dishes.length > 0 ? { kind: 'meal', dishes } : emptyPlan();
  }
  return emptyPlan();
}

/**
 * Transitional resolver for Slice 2 before consumer mocks & Slice 3 remove legacy fields.
 * Always prefers an explicit `plan` when present; derives from legacy fields only when `plan == null`.
 */
export function resolveDayPlan(day: {
  plan?: unknown;
  recipe?: unknown;
  status?: number | null;
  nonCooking?: NonCookingPlanDto | null;
}): SupperPlan {
  if (day.plan !== undefined && day.plan !== null) {
    return normalizeSupperPlan(day.plan);
  }
  const recipe = normalizeScheduleRecipe(day.recipe);
  if (recipe) return mealPlan(recipe);
  if (day.status === 3 || day.nonCooking?.kind) return planFromNonCooking(day.nonCooking);
  return emptyPlan();
}
