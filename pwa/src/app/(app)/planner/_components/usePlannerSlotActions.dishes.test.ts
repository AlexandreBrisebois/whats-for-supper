import { renderHook, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UILocalScheduleDay } from '@/store/weekStore';

const mocks = vi.hoisted(() => ({
  getRecipe: vi.fn(),
  weekState: {
    calendar: { referenceWeekStartDate: '2026-05-04', today: '2026-05-04' },
    assignRecipe: vi.fn(),
    init: vi.fn(),
    openVoting: vi.fn(),
    closeVoting: vi.fn(),
    removeRecipe: vi.fn(),
    syncToday: vi.fn(),
  },
}));

vi.mock('@/lib/api/recipes', () => ({
  getRecipe: (...args: unknown[]) => mocks.getRecipe(...args),
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: { getState: () => mocks.weekState },
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: { getState: () => ({ addToast: vi.fn() }) },
}));

import { usePlannerSlotActions } from './usePlannerSlotActions';

const saturdayDay: UILocalScheduleDay = {
  _uiId: 'sat',
  day: 'Sat',
  date: '2026-05-09',
  status: 0,
  occurrenceId: 'occ-sat',
  removalToken: 'tok-sat',
  plan: {
    kind: 'meal',
    dishes: [{ role: 'main', recipe: { id: 'lasagna', name: 'Lasagna', image: '' } }],
  },
  recipe: { id: 'lasagna', name: 'Lasagna', image: '' },
};

describe('usePlannerSlotActions role-smart QuickFind selection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setup() {
    const openReplaceRecovery = vi.fn();
    const openAddOrReplace = vi.fn();
    const schedule = [saturdayDay];
    const { result } = renderHook(() =>
      usePlannerSlotActions({
        currentWeekOffset: 0,
        referenceWeekStartDate: '2026-05-04',
        schedule,
        pivotDayIndex: null,
        quickFindDayIndex: 0,
        openReplaceRecovery,
        openAddOrReplace,
        openCookedDefer: vi.fn(),
        closeOverlay: vi.fn(),
        closeIfCurrent: vi.fn(),
        router: { push: vi.fn() } as unknown as ReturnType<
          typeof import('next/navigation').useRouter
        >,
      })
    );
    return { result, openReplaceRecovery, openAddOrReplace };
  }

  it('sends a main recipe (Roast Chicken) straight to replacement recovery with zero extra sheet', async () => {
    const { result, openReplaceRecovery, openAddOrReplace } = setup();

    await act(async () => {
      await result.current.handleQuickFindSelect({
        id: 'chicken',
        name: 'Roast Chicken',
        image: '',
        mealTypes: ['Supper'],
      });
    });

    expect(openReplaceRecovery).toHaveBeenCalledTimes(1);
    expect(openAddOrReplace).not.toHaveBeenCalled();
  });

  it('opens Add-primary choice for a side recipe (Caesar Salad) on an occupied day', async () => {
    const { result, openReplaceRecovery, openAddOrReplace } = setup();

    await act(async () => {
      await result.current.handleQuickFindSelect({
        id: 'caesar',
        name: 'Caesar Salad',
        image: '',
        mealTypes: ['Sides'],
      });
    });

    expect(openAddOrReplace).toHaveBeenCalledTimes(1);
    expect(openAddOrReplace).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-05-09', occurrenceId: 'occ-sat' }),
      expect.objectContaining({ id: 'caesar', name: 'Caesar Salad' }),
      expect.objectContaining({ primary: 'add', alreadyInMeal: false })
    );
    expect(openReplaceRecovery).not.toHaveBeenCalled();
  });

  it('opens already-in-meal state and saves nothing when picking a recipe already on that day', async () => {
    const { result, openReplaceRecovery, openAddOrReplace } = setup();

    await act(async () => {
      await result.current.handleQuickFindSelect({
        id: 'lasagna',
        name: 'Lasagna',
        image: '',
      });
    });

    expect(openAddOrReplace).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-05-09' }),
      expect.objectContaining({ id: 'lasagna' }),
      expect.objectContaining({ alreadyInMeal: true })
    );
    expect(openReplaceRecovery).not.toHaveBeenCalled();
    expect(mocks.weekState.assignRecipe).not.toHaveBeenCalled();
  });
});
