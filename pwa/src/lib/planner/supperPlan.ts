import { normalizeScheduleRecipe } from '@/lib/api/planner';
import type {
  DishPreparationDto,
  NonCookingPlanDto,
  ScheduleRecipeDto,
  SupperDishDto_role,
  SupperPlanDto,
} from '@/lib/api/generated/models';

export type SupperDishRole = SupperDishDto_role;

export interface SupperDish {
  role: SupperDishRole;
  recipe: ScheduleRecipeDto;
  preparation?: DishPreparationDto | null;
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

export type HostingPlanStatus = 'open' | 'chosen';

export interface HostingPlan {
  kind: 'hosting';
  occasionId: string;
  title: string;
  status: HostingPlanStatus;
  canShare: boolean;
  votedCount: number;
  voterCount: number;
  headcount: number;
  dishes?: SupperDish[];
}

export type SupperPlan = EmptyPlan | MealPlan | NotCookingPlan | MysteryPlan | HostingPlan;

const VALID_DISH_ROLES = new Set<SupperDishRole>([
  'main',
  'side',
  'dessert',
  'appetizer',
  'beverage',
]);

const DISH_COURSE_RANK: Record<SupperDishRole, number> = {
  appetizer: 1,
  main: 2,
  side: 3,
  dessert: 4,
  beverage: 5,
};

export function dishCourseRank(role: SupperDishRole): number {
  return DISH_COURSE_RANK[role] ?? 2;
}

export function deriveDishRole(mealTypes?: readonly string[] | null): SupperDishRole {
  if (!Array.isArray(mealTypes)) return 'main';
  if (mealTypes.includes('Sides')) return 'side';
  if (mealTypes.includes('Dessert')) return 'dessert';
  if (mealTypes.includes('Appetizer')) return 'appetizer';
  if (mealTypes.includes('Beverage')) return 'beverage';
  return 'main';
}

export function sortRemainingDishesByCourse(dishes: readonly SupperDish[]): SupperDish[] {
  return [...dishes].sort((a, b) => dishCourseRank(a.role) - dishCourseRank(b.role));
}

export function insertDishOptimistically(
  dishes: SupperDish[],
  newDish: SupperDish,
  headline?: boolean
): SupperDish[] {
  const existingIndex = dishes.findIndex((d) => d.recipe.id === newDish.recipe.id);
  if (existingIndex >= 0) {
    if (!headline || existingIndex === 0) return dishes;
    return promoteDishOptimistically(dishes, newDish.recipe.id!);
  }
  if (dishes.length === 0) return [newDish];
  if (headline || (dishes[0]!.role !== 'main' && newDish.role === 'main')) {
    return [newDish, ...sortRemainingDishesByCourse(dishes)];
  }
  return [dishes[0]!, ...sortRemainingDishesByCourse([...dishes.slice(1), newDish])];
}

export function promoteDishOptimistically(dishes: SupperDish[], recipeId: string): SupperDish[] {
  const index = dishes.findIndex((d) => d.recipe.id === recipeId);
  if (index <= 0) return dishes;
  const target = dishes[index]!;
  const remaining = dishes.filter((_, i) => i !== index);
  return [target, ...sortRemainingDishesByCourse(remaining)];
}

export function removeDishOptimistically(dishes: SupperDish[], recipeId: string): SupperDish[] {
  if (dishes.length <= 1) return dishes;
  const index = dishes.findIndex((d) => d.recipe.id === recipeId);
  if (index < 0) return dishes;
  const remaining = dishes.filter((_, i) => i !== index);
  if (index > 0) {
    return [remaining[0]!, ...sortRemainingDishesByCourse(remaining.slice(1))];
  }
  const nextMainIndex = remaining.findIndex((d) => d.role === 'main');
  if (nextMainIndex >= 0) {
    const headline = remaining[nextMainIndex]!;
    const rest = remaining.filter((_, i) => i !== nextMainIndex);
    return [headline, ...sortRemainingDishesByCourse(rest)];
  }
  return sortRemainingDishesByCourse(remaining);
}

// Kiota's nullable object reader can produce an empty object for JSON null.
export function normalizeDishPreparation(
  preparation: DishPreparationDto | null | undefined
): DishPreparationDto | null {
  if (!preparation || typeof preparation !== 'object') return null;
  return preparation.preparedOn && preparation.preparedAtUtc ? preparation : null;
}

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

export function hostingPlan(input: {
  occasionId: string;
  title: string;
  status?: HostingPlanStatus;
  canShare?: boolean;
  votedCount?: number;
  voterCount?: number;
  headcount?: number;
  dishes?: SupperDish[];
}): HostingPlan {
  return {
    kind: 'hosting',
    occasionId: input.occasionId,
    title: input.title,
    status: input.status === 'chosen' ? 'chosen' : 'open',
    canShare: Boolean(input.canShare),
    votedCount: input.votedCount ?? 0,
    voterCount: input.voterCount ?? 0,
    headcount: Math.max(1, input.headcount ?? 1),
    ...(input.dishes && input.dishes.length > 0 ? { dishes: input.dishes } : {}),
  };
}

function normalizeDishes(rawDishes: unknown): SupperDish[] {
  if (!Array.isArray(rawDishes)) return [];
  const dishes: SupperDish[] = [];
  for (const item of rawDishes) {
    if (!item || typeof item !== 'object') continue;
    const dish = item as { role?: unknown; recipe?: unknown; preparation?: unknown };
    const recipe = normalizeScheduleRecipe(dish.recipe);
    if (!recipe) continue;
    const preparation =
      dish.preparation !== undefined
        ? normalizeDishPreparation(dish.preparation as DishPreparationDto | null)
        : undefined;
    dishes.push({
      role: normalizeDishRole(dish.role),
      recipe,
      ...(preparation !== undefined ? { preparation } : {}),
    });
  }
  return dishes;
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

export function planDishes(plan?: SupperPlan | null): SupperDish[] | null {
  if (!plan) return null;
  if (plan.kind === 'meal') return plan.dishes;
  if (plan.kind === 'hosting' && plan.status === 'chosen') return plan.dishes ?? [];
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
  const preparation =
    'preparation' in first && first.preparation !== undefined
      ? normalizeDishPreparation(first.preparation as DishPreparationDto | null)
      : undefined;
  return {
    role: normalizeDishRole(first.role),
    recipe,
    ...(preparation !== undefined ? { preparation } : {}),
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
    const dishes = normalizeDishes(raw.dishes);
    return dishes.length > 0 ? { kind: 'meal', dishes } : emptyPlan();
  }
  if (raw.kind === 'hosting') {
    const occasionId = typeof raw.occasionId === 'string' ? raw.occasionId : '';
    if (!occasionId) return emptyPlan();
    const title =
      typeof raw.title === 'string' && raw.title.trim().length > 0 ? raw.title : "We're hosting";
    const status: HostingPlanStatus = raw.status === 'chosen' ? 'chosen' : 'open';
    const canShare = Boolean(raw.canShare);
    const votedCount =
      typeof raw.votedCount === 'number' && Number.isFinite(raw.votedCount) ? raw.votedCount : 0;
    const voterCount =
      typeof raw.voterCount === 'number' && Number.isFinite(raw.voterCount) ? raw.voterCount : 0;
    const headcount =
      typeof raw.headcount === 'number' && Number.isFinite(raw.headcount)
        ? Math.max(1, raw.headcount)
        : 1;
    const dishes = normalizeDishes(raw.dishes);
    return hostingPlan({
      occasionId,
      title,
      status,
      canShare,
      votedCount,
      voterCount,
      headcount,
      ...(dishes.length > 0 ? { dishes } : {}),
    });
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
