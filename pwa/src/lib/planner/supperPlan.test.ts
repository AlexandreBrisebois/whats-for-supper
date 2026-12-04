import { JsonParseNodeFactory } from '@microsoft/kiota-serialization-json';
import { describe, expect, it } from 'vitest';
import {
  createScheduleDayDtoFromDiscriminatorValue,
  type ScheduleDayDto,
} from '@/lib/api/generated/models';
import {
  emptyPlan,
  headlineDish,
  mealPlan,
  mysteryPlan,
  normalizeSupperPlan,
  notCookingPlan,
  planFromNonCooking,
  type SupperPlan,
} from './supperPlan';

describe('supperPlan', () => {
  describe('headlineDish', () => {
    it('returns dishes[0] for a meal plan', () => {
      const recipe = { id: 'r-1', name: 'Lasagna', image: '/lasagna.jpg', voteCount: 2 };
      const plan = mealPlan(recipe);

      expect(headlineDish(plan)).toEqual({
        role: 'main',
        recipe,
      });
    });

    it('returns the first dish for any dish-bearing plan', () => {
      const first = { id: 'r-1', name: 'Roast Chicken', image: '/chicken.jpg' };
      const second = { id: 'r-2', name: 'Green Beans', image: '/beans.jpg' };
      const plan = {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: first },
          { role: 'side', recipe: second },
        ],
      } as SupperPlan;

      expect(headlineDish(plan)).toEqual({ role: 'main', recipe: first });
    });

    it('returns null for empty, notCooking, mystery, empty dishes, null, and undefined', () => {
      expect(headlineDish(emptyPlan())).toBeNull();
      expect(headlineDish(notCookingPlan({ kind: 'order_in', customLabel: null }))).toBeNull();
      expect(headlineDish(notCookingPlan({ kind: 'custom', customLabel: 'Leftovers' }))).toBeNull();
      expect(headlineDish(mysteryPlan())).toBeNull();
      expect(headlineDish({ kind: 'meal', dishes: [] })).toBeNull();
      expect(headlineDish(null)).toBeNull();
      expect(headlineDish(undefined)).toBeNull();
    });
  });

  describe('normalizeSupperPlan', () => {
    it('normalizes meal, notCooking, mystery, and empty plans', () => {
      const recipe = { id: 'r-1', name: 'Tacos', image: '/tacos.jpg' };
      expect(
        normalizeSupperPlan({
          kind: 'meal',
          dishes: [{ role: 'main', recipe }],
        })
      ).toEqual({
        kind: 'meal',
        dishes: [{ role: 'main', recipe }],
      });

      expect(
        normalizeSupperPlan({
          kind: 'notCooking',
          notCooking: { kind: 'custom', customLabel: 'Grandma dinner' },
        })
      ).toEqual({
        kind: 'notCooking',
        notCooking: { kind: 'custom', customLabel: 'Grandma dinner' },
      });

      expect(normalizeSupperPlan({ kind: 'mystery' })).toEqual({ kind: 'mystery' });
      expect(normalizeSupperPlan({ kind: 'empty' })).toEqual({ kind: 'empty' });
      expect(normalizeSupperPlan(null)).toEqual({ kind: 'empty' });
      expect(normalizeSupperPlan(undefined)).toEqual({ kind: 'empty' });
    });

    it('returns empty when meal plan has no valid dish recipe', () => {
      expect(
        normalizeSupperPlan({
          kind: 'meal',
          dishes: [{ role: 'main', recipe: null }],
        })
      ).toEqual({ kind: 'empty' });
    });
  });

  describe('planFromNonCooking', () => {
    it('maps mystery DTO to MysteryPlan and other kinds to NotCookingPlan', () => {
      expect(planFromNonCooking({ kind: 'mystery', customLabel: null })).toEqual({
        kind: 'mystery',
      });
      expect(planFromNonCooking({ kind: 'eating_out', customLabel: 'Bistro' })).toEqual({
        kind: 'notCooking',
        notCooking: { kind: 'eating_out', customLabel: 'Bistro' },
      });
      expect(planFromNonCooking(null)).toEqual({
        kind: 'notCooking',
        notCooking: { kind: 'order_in', customLabel: null },
      });
    });
  });

  describe('Kiota ScheduleDayDto wire deserialization', () => {
    it('deserializes empty, meal, notCooking, and mystery plans through createScheduleDayDtoFromDiscriminatorValue', () => {
      const factory = new JsonParseNodeFactory();
      const parseDay = (payload: unknown) => {
        const buffer = new TextEncoder().encode(JSON.stringify(payload));
        const node = factory.getRootParseNode('application/json', buffer.buffer);
        return node.getObjectValue<ScheduleDayDto>(createScheduleDayDtoFromDiscriminatorValue);
      };

      const mealDay = parseDay({
        day: 'Tue',
        date: '2026-05-12',
        status: 0,
        plan: {
          kind: 'meal',
          dishes: [
            {
              role: 'main',
              recipe: {
                id: '11111111-1111-1111-1111-111111111111',
                name: 'Chicken',
                image: '/api/recipes/11111111-1111-1111-1111-111111111111/hero',
              },
            },
          ],
        },
      });
      expect(mealDay?.plan?.kind).toBe('meal');
      expect(normalizeSupperPlan(mealDay?.plan)).toEqual({
        kind: 'meal',
        dishes: [
          {
            role: 'main',
            recipe: {
              id: '11111111-1111-1111-1111-111111111111',
              name: 'Chicken',
              image: '/api/recipes/11111111-1111-1111-1111-111111111111/hero',
            },
          },
        ],
      });

      const notCookingDay = parseDay({
        day: 'Wed',
        date: '2026-05-13',
        status: 3,
        plan: {
          kind: 'notCooking',
          notCooking: { kind: 'eating_out', customLabel: 'Bistro' },
        },
      });
      expect(notCookingDay?.plan?.kind).toBe('notCooking');
      expect(normalizeSupperPlan(notCookingDay?.plan)).toEqual({
        kind: 'notCooking',
        notCooking: { kind: 'eating_out', customLabel: 'Bistro' },
      });

      const mysteryDay = parseDay({
        day: 'Thu',
        date: '2026-05-14',
        status: 3,
        plan: { kind: 'mystery' },
      });
      expect(mysteryDay?.plan?.kind).toBe('mystery');
      expect(normalizeSupperPlan(mysteryDay?.plan)).toEqual({ kind: 'mystery' });

      const emptyDay = parseDay({
        day: 'Fri',
        date: '2026-05-15',
        status: 0,
        plan: { kind: 'empty' },
      });
      expect(emptyDay?.plan?.kind).toBe('empty');
      expect(normalizeSupperPlan(emptyDay?.plan)).toEqual({ kind: 'empty' });
    });
  });
});
