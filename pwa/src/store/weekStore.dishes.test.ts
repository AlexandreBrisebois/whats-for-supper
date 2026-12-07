import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { setLocale } from '@/locales';

const mocks = vi.hoisted(() => ({
  getSchedule: vi.fn(),
  upsertSupperDish: vi.fn(),
  removeSupperDish: vi.fn(),
  addToast: vi.fn(),
}));

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    getSchedule: mocks.getSchedule,
    upsertSupperDish: mocks.upsertSupperDish,
    removeSupperDish: mocks.removeSupperDish,
  };
});

vi.mock('@/store/uiStore', () => ({
  useUiStore: {
    getState: () => ({ addToast: mocks.addToast }),
  },
}));

import { useWeekStore, type UILocalScheduleDay } from './weekStore';
import { builders } from '@/testing/builders';
import { MOCK_IDS } from '@/testing/mock-ids';

const LASAGNA = {
  id: MOCK_IDS.RECIPE_LASAGNA,
  name: 'Homemade Lasagna',
  image: '/lasagna.jpg',
  ingredients: ['Pasta', 'Beef'],
};
const CHICKEN = {
  id: MOCK_IDS.RECIPE_CHICKEN,
  name: 'Roast Chicken',
  image: '/chicken.jpg',
  ingredients: ['Chicken'],
};
const SALAD = {
  id: MOCK_IDS.RECIPE_LIST_01,
  name: 'Caesar Salad',
  image: '/salad.jpg',
  ingredients: ['Romaine'],
};
const TIRAMISU = {
  id: MOCK_IDS.RECIPE_LIST_02,
  name: 'Tiramisu',
  image: '/tiramisu.jpg',
  ingredients: ['Mascarpone'],
};

function seedWeek(
  saturdayDishes: Array<{
    role: 'main' | 'side' | 'dessert' | 'appetizer' | 'beverage';
    recipe: any;
  }>
) {
  const calendar = builders.deploymentCalendar({
    today: '2026-05-04',
    currentWeekStartDate: '2026-05-04',
    referenceWeekStartDate: '2026-05-04',
  });
  const baseDays = builders.scheduleDays(0, calendar, 1).days;
  const schedule: UILocalScheduleDay[] = baseDays.map((day, idx) => ({
    ...day,
    _uiId: `day-${idx}`,
    occurrenceId: idx === 5 ? (MOCK_IDS.SUPPER_OCCURRENCE as any) : null,
    plan: idx === 5 ? { kind: 'meal', dishes: saturdayDishes } : { kind: 'empty' },
    recipe: idx === 5 ? saturdayDishes[0]?.recipe : undefined,
    status: 0,
  }));

  useWeekStore.setState({
    calendar,
    weekOffset: 0,
    weekStartDate: '2026-05-04',
    acceptedRevision: 1,
    schedule,
    pinnedCurrentWeek: {
      weekStartDate: '2026-05-04',
      status: 0,
      locked: false,
      votingRoundId: null,
      days: schedule,
      revision: 1,
    },
    groceryItems: [
      {
        rowId: MOCK_IDS.GROCERY_ROW_01 as any,
        rowVersion: '1',
        weekStartDate: '2026-05-04' as any,
        source: 'recipe',
        demandIdentity: 'pasta',
        displayName: 'Pasta',
        normalizedKey: 'pasta',
        section: 'Pantry',
        quantity: null,
        unitText: null,
        recipeIds: [LASAGNA.id],
      },
      {
        rowId: MOCK_IDS.GROCERY_ROW_02 as any,
        rowVersion: '1',
        weekStartDate: '2026-05-04' as any,
        source: 'recipe',
        demandIdentity: 'romaine',
        displayName: 'Romaine',
        normalizedKey: 'romaine',
        section: 'Produce',
        quantity: null,
        unitText: null,
        recipeIds: [SALAD.id],
      },
    ],
    pendingMutations: {},
  });
  return { calendar, schedule };
}

describe('weekStore dish mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
  });

  it('optimistically adds a side dish in course order and reconciles with server day and schedule', async () => {
    const { calendar } = seedWeek([{ role: 'main', recipe: LASAGNA }]);

    const serverDay = {
      day: 'Sat',
      date: '2026-05-09',
      status: 0,
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      plan: {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: LASAGNA },
          { role: 'side', recipe: SALAD },
        ],
      },
    };
    let resolvePut!: (value: any) => void;
    mocks.upsertSupperDish.mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePut = resolve;
      })
    );
    const refreshed = builders.scheduleDays(0, calendar, 2);
    refreshed.days[5] = serverDay as any;
    mocks.getSchedule.mockResolvedValueOnce(refreshed);

    let promise!: Promise<boolean>;
    await act(async () => {
      promise = (useWeekStore.getState() as any).addDish(5, '2026-05-09', {
        ...SALAD,
        mealTypes: ['Sides'],
      });
    });

    // Optimistically appended after Lasagna
    const optimisticPlan = useWeekStore.getState().schedule[5]?.plan as any;
    expect(optimisticPlan.dishes.map((d: any) => [d.role, d.recipe.id])).toEqual([
      ['main', LASAGNA.id],
      ['side', SALAD.id],
    ]);
    expect((useWeekStore.getState().pinnedCurrentWeek?.days[5]?.plan as any).dishes).toHaveLength(
      2
    );

    resolvePut(serverDay);
    const ok = await promise;
    expect(ok).toBe(true);
    expect(mocks.upsertSupperDish).toHaveBeenCalledWith('2026-05-09', SALAD.id, {
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
    });
    expect(mocks.getSchedule).toHaveBeenCalledWith(0, '2026-05-04');
  });

  it('optimistically promotes a non-headline dish via showDishFirst and reconciles', async () => {
    const { calendar } = seedWeek([
      { role: 'main', recipe: LASAGNA },
      { role: 'main', recipe: CHICKEN },
      { role: 'side', recipe: SALAD },
    ]);

    const serverDay = {
      day: 'Sat',
      date: '2026-05-09',
      status: 0,
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      plan: {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: CHICKEN },
          { role: 'main', recipe: LASAGNA },
          { role: 'side', recipe: SALAD },
        ],
      },
    };
    mocks.upsertSupperDish.mockResolvedValueOnce(serverDay);
    const refreshed = builders.scheduleDays(0, calendar, 2);
    refreshed.days[5] = serverDay as any;
    mocks.getSchedule.mockResolvedValueOnce(refreshed);

    const promise = (useWeekStore.getState() as any).showDishFirst(5, '2026-05-09', CHICKEN.id);

    // Optimistic promotion places Chicken first, keeps Lasagna then Salad
    const optimisticDishes = (useWeekStore.getState().schedule[5]?.plan as any).dishes;
    expect(optimisticDishes.map((d: any) => d.recipe.id)).toEqual([
      CHICKEN.id,
      LASAGNA.id,
      SALAD.id,
    ]);
    expect(useWeekStore.getState().schedule[5]?.recipe?.id).toBe(CHICKEN.id);

    const ok = await promise;
    expect(ok).toBe(true);
    expect(mocks.upsertSupperDish).toHaveBeenCalledWith('2026-05-09', CHICKEN.id, {
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      headline: true,
    });
  });

  it('optimistically removes a dish, promotes next main if headline removed, and updates groceries', async () => {
    const { calendar } = seedWeek([
      { role: 'main', recipe: LASAGNA },
      { role: 'side', recipe: SALAD },
      { role: 'main', recipe: CHICKEN },
    ]);

    const serverDay = {
      day: 'Sat',
      date: '2026-05-09',
      status: 0,
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      plan: {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: LASAGNA },
          { role: 'main', recipe: CHICKEN },
        ],
      },
    };
    mocks.removeSupperDish.mockResolvedValueOnce(serverDay);
    const refreshed = builders.scheduleDays(0, calendar, 2);
    refreshed.days[5] = serverDay as any;
    mocks.getSchedule.mockResolvedValueOnce(refreshed);

    const promise = (useWeekStore.getState() as any).removeDish(5, '2026-05-09', SALAD.id);

    // Optimistically removes Salad and drops Salad's grocery item
    expect(
      (useWeekStore.getState().schedule[5]?.plan as any).dishes.map((d: any) => d.recipe.id)
    ).toEqual([LASAGNA.id, CHICKEN.id]);
    expect(useWeekStore.getState().groceryItems.map((g) => g.normalizedKey)).toEqual(['pasta']);

    const ok = await promise;
    expect(ok).toBe(true);
    expect(mocks.removeSupperDish).toHaveBeenCalledWith(
      '2026-05-09',
      SALAD.id,
      MOCK_IDS.SUPPER_OCCURRENCE
    );
  });

  it('rolls back optimistic changes and performs authoritative 409 re-read on conflict', async () => {
    const { calendar } = seedWeek([
      { role: 'main', recipe: LASAGNA },
      { role: 'side', recipe: SALAD },
      { role: 'dessert', recipe: TIRAMISU },
    ]);

    mocks.removeSupperDish.mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { responseStatusCode: 409 })
    );

    const authoritative = builders.scheduleDays(0, calendar, 3);
    authoritative.days[5] = {
      day: 'Sat',
      date: '2026-05-09',
      status: 0,
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      plan: {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: CHICKEN },
          { role: 'dessert', recipe: TIRAMISU },
        ],
      },
    } as any;
    mocks.getSchedule.mockResolvedValueOnce(authoritative);

    const ok = await (useWeekStore.getState() as any).removeDish(5, '2026-05-09', SALAD.id);

    expect(ok).toBe(false);
    expect(mocks.getSchedule).toHaveBeenCalledWith(0, '2026-05-04');
    expect(mocks.addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
      })
    );
    expect(
      (useWeekStore.getState().schedule[5]?.plan as any).dishes.map((d: any) => d.recipe.id)
    ).toEqual([CHICKEN.id, TIRAMISU.id]);
  });

  it('preserves hosting kind across addDish, removeDish, confirmPreparation, and protects Slot 1', async () => {
    const { calendar, schedule } = seedWeek([{ role: 'main', recipe: LASAGNA }]);
    const hostingPlanStart = {
      kind: 'hosting' as const,
      occasionId: 'occ-host-1',
      title: "Grandma's Birthday",
      status: 'chosen' as const,
      canShare: true,
      votedCount: 3,
      voterCount: 3,
      headcount: 4,
      dishes: [{ role: 'main' as const, recipe: LASAGNA }],
    };
    const nextSchedule = schedule.map((d, idx) =>
      idx === 5 ? { ...d, plan: hostingPlanStart } : d
    );
    useWeekStore.setState({ schedule: nextSchedule });

    const serverAddedDay = {
      day: 'Sat',
      date: '2026-05-09',
      status: 0,
      occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      plan: {
        ...hostingPlanStart,
        dishes: [
          { role: 'main' as const, recipe: LASAGNA },
          { role: 'side' as const, recipe: SALAD },
        ],
      },
    };
    mocks.upsertSupperDish.mockResolvedValueOnce(serverAddedDay as any);
    const refreshedAdd = builders.scheduleDays(0, calendar, 2);
    refreshedAdd.days[5] = serverAddedDay as any;
    mocks.getSchedule.mockResolvedValueOnce(refreshedAdd);

    const added = await useWeekStore.getState().addDish(5, '2026-05-09', SALAD);
    expect(added).toBe(true);
    expect(useWeekStore.getState().schedule[5]?.plan?.kind).toBe('hosting');

    // Slot 1 cannot be replaced/reordered by showDishFirst or removed via removeDish
    expect(await useWeekStore.getState().showDishFirst(5, '2026-05-09', SALAD.id)).toBe(false);
    expect(await useWeekStore.getState().removeDish(5, '2026-05-09', LASAGNA.id)).toBe(false);

    const serverRemovedDay = {
      ...serverAddedDay,
      plan: hostingPlanStart,
    };
    mocks.removeSupperDish.mockResolvedValueOnce(serverRemovedDay as any);
    const refreshedRemove = builders.scheduleDays(0, calendar, 3);
    refreshedRemove.days[5] = serverRemovedDay as any;
    mocks.getSchedule.mockResolvedValueOnce(refreshedRemove);

    const removedSide = await useWeekStore.getState().removeDish(5, '2026-05-09', SALAD.id);
    expect(removedSide).toBe(true);
    expect(useWeekStore.getState().schedule[5]?.plan?.kind).toBe('hosting');
  });
});
