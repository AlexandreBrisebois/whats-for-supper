import { describe, expect, it } from 'vitest';
import {
  addOrReplacePrimary,
  decideOccupiedMealPlanning,
  mealAcceptsAddedDish,
  mealIncludesRecipe,
} from './addOrReplace';
import type { MealPlan } from '@/lib/planner/supperPlan';

const lasagnaWithSalad: MealPlan = {
  kind: 'meal',
  dishes: [
    { role: 'main', recipe: { id: 'lasagna', name: 'Lasagna', image: '' } },
    { role: 'side', recipe: { id: 'salad', name: 'Caesar Salad', image: '' } },
  ],
};

describe('addOrReplacePrimary', () => {
  it('makes Add primary for side, dessert, appetizer and beverage recipes', () => {
    expect(addOrReplacePrimary(['Sides'])).toBe('add');
    expect(addOrReplacePrimary(['Dessert'])).toBe('add');
    expect(addOrReplacePrimary(['Appetizer'])).toBe('add');
    expect(addOrReplacePrimary(['Beverage'])).toBe('add');
    expect(addOrReplacePrimary(['Supper', 'Sides'])).toBe('add');
  });

  it('makes Replace primary for main-role recipes (Supper, Breakfast, untagged)', () => {
    expect(addOrReplacePrimary(['Supper'])).toBe('replace');
    expect(addOrReplacePrimary(['Breakfast', 'Brunch'])).toBe('replace');
    expect(addOrReplacePrimary([])).toBe('replace');
    expect(addOrReplacePrimary(null)).toBe('replace');
  });
});

describe('mealIncludesRecipe', () => {
  it('matches headline and extra dishes', () => {
    expect(mealIncludesRecipe(lasagnaWithSalad, 'lasagna')).toBe(true);
    expect(mealIncludesRecipe(lasagnaWithSalad, 'salad')).toBe(true);
    expect(mealIncludesRecipe(lasagnaWithSalad, 'tiramisu')).toBe(false);
    expect(mealIncludesRecipe({ kind: 'empty' }, 'salad')).toBe(false);
  });
});

describe('mealAcceptsAddedDish', () => {
  const slot = { date: '2026-05-09', plan: lasagnaWithSalad, status: 0 };
  it('accepts an editable current or future meal day', () => {
    expect(mealAcceptsAddedDish(slot, '2026-05-04')).toBe(true);
    expect(mealAcceptsAddedDish({ ...slot, status: 1 }, '2026-05-09')).toBe(true);
  });

  it('refuses past, cooked, fully prepared and non-meal days', () => {
    expect(mealAcceptsAddedDish(slot, '2026-05-10')).toBe(false);
    expect(mealAcceptsAddedDish({ ...slot, isPast: true })).toBe(false);
    expect(mealAcceptsAddedDish({ ...slot, status: 2 }, '2026-05-04')).toBe(false);
    expect(
      mealAcceptsAddedDish(
        {
          ...slot,
          plan: {
            kind: 'meal',
            dishes: lasagnaWithSalad.dishes.map((dish) => ({
              ...dish,
              preparation: { preparedOn: '2026-05-04', preparedAtUtc: '2026-05-04T18:00:00Z' },
            })),
          } as unknown as MealPlan,
        },
        '2026-05-04'
      )
    ).toBe(false);
    expect(mealAcceptsAddedDish({ ...slot, plan: { kind: 'empty' } }, '2026-05-04')).toBe(false);
  });

  it('still accepts a partly prepared meal', () => {
    const partly = {
      ...slot,
      plan: {
        kind: 'meal',
        dishes: [
          {
            ...lasagnaWithSalad.dishes[0]!,
            preparation: { preparedOn: '2026-05-04', preparedAtUtc: '2026-05-04T18:00:00Z' },
          },
          lasagnaWithSalad.dishes[1]!,
        ],
      } as unknown as MealPlan,
    };
    expect(mealAcceptsAddedDish(partly, '2026-05-04')).toBe(true);
  });
});

describe('decideOccupiedMealPlanning', () => {
  const slot = { date: '2026-05-09', plan: lasagnaWithSalad, status: 0 };

  it('sends a main picked from Planner Search or Suggestions straight to replacement recovery', () => {
    expect(
      decideOccupiedMealPlanning({
        slot,
        recipeId: 'chicken',
        mealTypes: ['Supper'],
        origin: 'plannerPick',
        today: '2026-05-04',
      })
    ).toEqual({ kind: 'replaceDirect' });
  });

  it('offers Add primary for a side picked from Planner Search or Suggestions', () => {
    expect(
      decideOccupiedMealPlanning({
        slot: { ...slot, plan: { kind: 'meal', dishes: [lasagnaWithSalad.dishes[0]!] } },
        recipeId: 'caesar',
        mealTypes: ['Sides'],
        origin: 'plannerPick',
        today: '2026-05-04',
      })
    ).toEqual({ kind: 'choose', primary: 'add' });
  });

  it('offers Replace primary for a main and Add primary for a dessert from Recipe Detail / chooser', () => {
    expect(
      decideOccupiedMealPlanning({
        slot,
        recipeId: 'chicken',
        mealTypes: ['Supper'],
        origin: 'dayChoice',
        today: '2026-05-04',
      })
    ).toEqual({ kind: 'choose', primary: 'replace' });
    expect(
      decideOccupiedMealPlanning({
        slot,
        recipeId: 'tiramisu',
        mealTypes: ['Dessert'],
        origin: 'dayChoice',
        today: '2026-05-04',
      })
    ).toEqual({ kind: 'choose', primary: 'add' });
  });

  it('reports a recipe already in the meal so nothing is saved', () => {
    expect(
      decideOccupiedMealPlanning({
        slot,
        recipeId: 'salad',
        mealTypes: ['Sides'],
        origin: 'dayChoice',
        today: '2026-05-04',
      })
    ).toEqual({ kind: 'alreadyInMeal' });
  });

  it('never offers Add on a past or fully prepared meal day', () => {
    expect(
      decideOccupiedMealPlanning({
        slot: { ...slot, isPast: true },
        recipeId: 'tiramisu',
        mealTypes: ['Dessert'],
        origin: 'dayChoice',
      })
    ).toEqual({ kind: 'replaceDirect' });
  });
});
