import { deriveDishRole, headlineDish, type SupperPlan } from '@/lib/planner/supperPlan';
import { getLocale, tWithVars } from '@/locales';
import type { Locale } from '@/lib/i18n';

export type AddOrReplacePrimary = 'add' | 'replace';
export type OccupiedMealOrigin = 'dayChoice' | 'plannerPick';

export type OccupiedMealDecision =
  | { kind: 'alreadyInMeal' }
  | { kind: 'replaceDirect' }
  | { kind: 'choose'; primary: AddOrReplacePrimary };

export function addOrReplacePrimary(mealTypes?: readonly string[] | null): AddOrReplacePrimary {
  return deriveDishRole(mealTypes) === 'main' ? 'replace' : 'add';
}

export function mealIncludesRecipe(
  plan: SupperPlan | null | undefined,
  recipeId: string | null | undefined
): boolean {
  if (!recipeId) return false;
  if (plan?.kind === 'meal') {
    return plan.dishes.some((dish) => dish.recipe.id === recipeId);
  }
  if (plan?.kind === 'hosting' && plan.status === 'chosen') {
    return (plan.dishes ?? []).some((dish) => dish.recipe.id === recipeId);
  }
  return false;
}

export function isMealFullyPrepared(slot: {
  status?: number;
  preparation?: unknown;
  plan?: SupperPlan;
}): boolean {
  if (slot.status === 2 || Boolean(slot.preparation)) return true;
  if (slot.plan?.kind === 'meal') {
    if (slot.plan.dishes.length === 0) return false;
    return slot.plan.dishes.every((dish) => Boolean(dish.preparation));
  }
  if (slot.plan?.kind === 'hosting' && slot.plan.status === 'chosen') {
    const dishes = slot.plan.dishes ?? [];
    if (dishes.length === 0) return false;
    return dishes.every((dish) => Boolean(dish.preparation));
  }
  return false;
}

export function mealAcceptsAddedDish(
  slot: {
    date?: string;
    status?: number;
    isPast?: boolean;
    preparation?: unknown;
    plan?: SupperPlan;
  },
  today?: string | null
): boolean {
  const isMeal = slot.plan?.kind === 'meal' && slot.plan.dishes.length > 0;
  const isChosenHosting =
    slot.plan?.kind === 'hosting' &&
    slot.plan.status === 'chosen' &&
    (slot.plan.dishes?.length ?? 0) > 0;
  if (!isMeal && !isChosenHosting) return false;
  if (slot.isPast) return false;
  if (today && slot.date && slot.date < today) return false;
  if (slot.status !== undefined && slot.status !== 0 && slot.status !== 1) return false;
  if (isMealFullyPrepared(slot)) return false;
  return true;
}

export function decideOccupiedMealPlanning(params: {
  slot: {
    date?: string;
    status?: number;
    isPast?: boolean;
    preparation?: unknown;
    plan?: SupperPlan;
  };
  recipeId: string;
  mealTypes?: readonly string[] | null;
  origin: OccupiedMealOrigin;
  today?: string | null;
}): OccupiedMealDecision {
  const { slot, recipeId, mealTypes, origin, today } = params;
  if (mealIncludesRecipe(slot.plan, recipeId)) {
    return { kind: 'alreadyInMeal' };
  }
  if (slot.plan?.kind === 'hosting') {
    return { kind: 'choose', primary: 'add' };
  }
  if (!mealAcceptsAddedDish(slot, today)) {
    return { kind: 'replaceDirect' };
  }
  const primary = addOrReplacePrimary(mealTypes);
  if (origin === 'plannerPick' && primary === 'replace') {
    return { kind: 'replaceDirect' };
  }
  return { kind: 'choose', primary };
}

export function formatMealDishLine(plan: SupperPlan | null | undefined, locale?: Locale): string {
  const dishes =
    plan?.kind === 'meal'
      ? plan.dishes
      : plan?.kind === 'hosting' && plan.status === 'chosen'
        ? (plan.dishes ?? [])
        : null;
  if (!dishes) return '';
  const headline = headlineDish(plan)?.recipe.name?.trim();
  if (!headline) return '';
  const extraNames = dishes
    .slice(1)
    .map((dish) => dish.recipe.name?.trim())
    .filter((name): name is string => Boolean(name));
  if (extraNames.length === 0) return headline;
  const withText = tWithVars(
    'planner.withDishes',
    'with {{dishes}}',
    {
      dishes: extraNames.join(', '),
    },
    locale
  );
  return `${headline} · ${withText}`;
}

export function formatWeekdayForSupper(date: string, locale?: Locale): string {
  const activeLocale = locale ?? getLocale();
  const formatted = new Intl.DateTimeFormat(activeLocale === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(new Date(`${date}T12:00:00Z`));
  return activeLocale === 'fr' ? formatted.toLocaleLowerCase('fr-CA') : formatted;
}
