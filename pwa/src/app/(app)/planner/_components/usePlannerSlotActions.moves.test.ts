import { DateOnly } from '@microsoft/kiota-abstractions';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UILocalScheduleDay } from '@/store/weekStore';

const mocks = vi.hoisted(() => ({
  deferToFollowingWeek: vi.fn(),
  weekState: {
    calendar: { referenceWeekStartDate: '2026-05-04', today: '2026-05-06' },
    assignRecipe: vi.fn(),
    init: vi.fn(),
    openVoting: vi.fn(),
    closeVoting: vi.fn(),
    removeRecipe: vi.fn(),
    syncToday: vi.fn(),
  },
  addToast: vi.fn(),
}));

vi.mock('@/lib/planner/slotAssignment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/planner/slotAssignment')>();
  return {
    ...actual,
    deferToFollowingWeek: (...args: unknown[]) => mocks.deferToFollowingWeek(...args),
  };
});

vi.mock('@/store/weekStore', () => ({
  useWeekStore: { getState: () => mocks.weekState },
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: { getState: () => ({ addToast: mocks.addToast }) },
}));

import { usePlannerSlotActions } from './usePlannerSlotActions';

const partlyPreparedSaturday: UILocalScheduleDay = {
  _uiId: 'sat',
  day: 'Sat',
  date: '2026-05-09',
  status: 0,
  occurrenceId: 'occ-sat',
  removalToken: 'tok-sat',
  plan: {
    kind: 'meal',
    dishes: [
      { role: 'main', recipe: { id: 'lasagna', name: 'Lasagna', image: '' }, preparation: null },
      {
        role: 'dessert',
        recipe: { id: 'tiramisu', name: 'Tiramisu', image: '' },
        preparation: {
          preparedOn: DateOnly.parse('2026-05-08')!,
          preparedAtUtc: new Date('2026-05-08T18:00:00Z'),
        },
      },
    ],
  },
  recipe: { id: 'lasagna', name: 'Lasagna', image: '' },
};

const unpreparedSaturday: UILocalScheduleDay = {
  _uiId: 'sat-unprepared',
  day: 'Sat',
  date: '2026-05-09',
  status: 0,
  occurrenceId: 'occ-sat-2',
  removalToken: 'tok-sat-2',
  plan: {
    kind: 'meal',
    dishes: [
      { role: 'main', recipe: { id: 'lasagna', name: 'Lasagna', image: '' }, preparation: null },
      {
        role: 'side',
        recipe: { id: 'caesar', name: 'Caesar Salad', image: '' },
        preparation: null,
      },
    ],
  },
  recipe: { id: 'lasagna', name: 'Lasagna', image: '' },
};

describe('usePlannerSlotActions Save for Next Week with prepared dishes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.deferToFollowingWeek.mockResolvedValue({
      data: { message: 'Moved Lasagna + 1 dish to Monday.', refreshComplete: true },
    });
  });

  function setup(schedule: UILocalScheduleDay[]) {
    const openCookedDefer = vi.fn();
    const { result } = renderHook(() =>
      usePlannerSlotActions({
        currentWeekOffset: 0,
        referenceWeekStartDate: '2026-05-04',
        schedule,
        pivotDayIndex: 0,
        quickFindDayIndex: null,
        openReplaceRecovery: vi.fn(),
        openCookedDefer,
        closeOverlay: vi.fn(),
        closeIfCurrent: vi.fn(),
        router: { push: vi.fn() } as unknown as ReturnType<
          typeof import('next/navigation').useRouter
        >,
      })
    );
    return { result, openCookedDefer };
  }

  it('opens CookedDeferConfirmSheet when any dish is prepared even if the whole supper is not yet cooked', async () => {
    const { result, openCookedDefer } = setup([partlyPreparedSaturday]);

    await act(async () => {
      await result.current.handlePlanLater(0);
    });

    expect(openCookedDefer).toHaveBeenCalledTimes(1);
    expect(openCookedDefer).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2026-05-09',
        plan: partlyPreparedSaturday.plan,
      })
    );
    expect(mocks.deferToFollowingWeek).not.toHaveBeenCalled();
  });

  it('defers directly without confirmation when no dish is prepared', async () => {
    const { result, openCookedDefer } = setup([unpreparedSaturday]);

    await act(async () => {
      await result.current.handlePlanLater(0);
    });

    expect(openCookedDefer).not.toHaveBeenCalled();
    expect(mocks.deferToFollowingWeek).toHaveBeenCalledTimes(1);
  });
});
