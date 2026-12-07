import { describe, expect, it } from 'vitest';
import type { GroceryLineItemDto } from '@/lib/api/generated/models';
import {
  isStaleRevision,
  mondayOfDate,
  nextRevision,
  removeRecipeFromGroceryItems,
  selectTodayState,
} from './projections';
import type { WeekState } from './types';

describe('week store projections', () => {
  it('computes Monday week start for civil dates and rejects invalid inputs', () => {
    expect(mondayOfDate('2026-05-06')).toBe('2026-05-04');
    expect(mondayOfDate('2026-05-04')).toBe('2026-05-04');
    expect(mondayOfDate('not-a-date')).toBeNull();
  });

  it('compares and advances numeric revisions monotonically', () => {
    expect(isStaleRevision(3, 5)).toBe(true);
    expect(isStaleRevision(5, 5)).toBe(false);
    expect(isStaleRevision(undefined, 5)).toBe(false);
    expect(nextRevision(7, 5)).toBe(7);
    expect(nextRevision(2, 5)).toBe(5);
  });

  it('removes a recipe ID from grocery items and drops items with no remaining recipes', () => {
    const items: GroceryLineItemDto[] = [
      { displayName: 'Garlic', recipeIds: ['r1', 'r2'] as any },
      { displayName: 'Basil', recipeIds: ['r1'] as any },
    ];
    expect(removeRecipeFromGroceryItems(items, 'r1')).toEqual([
      { displayName: 'Garlic', recipeIds: ['r2'] },
    ]);
  });

  it('projects today from pinnedCurrentWeek before displayed schedule', () => {
    const state = {
      calendar: {
        today: '2026-05-04',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        timeZone: 'America/Toronto',
        todayIndex: 0,
      },
      pinnedCurrentWeek: {
        weekStartDate: '2026-05-04',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [
          {
            date: '2026-05-04',
            status: 2,
            plan: {
              kind: 'meal',
              dishes: [{ role: 'main', recipe: { id: 'r1', name: 'Lasagna' } as any }],
            },
          },
        ],
      },
      schedule: [],
    } as unknown as WeekState;

    const projection = selectTodayState(state);
    expect(projection.status).toBe(2);
    expect(projection.currentRecipe?.name).toBe('Lasagna');
  });
});
