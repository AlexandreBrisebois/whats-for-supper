import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UILocalScheduleDay } from '@/store/weekStore';
import { usePlannerDetailVerification } from './usePlannerDetailVerification';

const mocks = vi.hoisted(() => ({
  getSchedule: vi.fn(),
}));

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    getSchedule: mocks.getSchedule,
  };
});

const hostingDay: UILocalScheduleDay = {
  _uiId: 'ui-sat',
  day: 'Sat',
  date: '2026-12-19',
  status: 0,
  occurrenceId: 'occ-1',
  plan: {
    kind: 'hosting',
    occasionId: 'host-1',
    title: "Grandma's Birthday",
    status: 'chosen',
    canShare: true,
    votedCount: 2,
    voterCount: 2,
    headcount: 4,
    dishes: [
      {
        role: 'main',
        recipe: {
          id: 'r-main',
          name: 'Roast Chicken',
          image: '',
        },
      },
      {
        role: 'side',
        recipe: {
          id: 'r-side',
          name: 'Caesar Salad',
          image: '',
        },
      },
    ],
  },
};

describe('usePlannerDetailVerification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('verifies main and added dishes on a chosen hosting day without triggering plan-changed review', async () => {
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'America/Toronto',
        today: '2026-12-14',
        currentWeekStartDate: '2026-12-14',
        referenceWeekStartDate: '2026-12-14',
        capturedAtUtc: '2026-12-14T12:00:00Z',
        nextDayAtUtc: '2026-12-15T05:00:00Z',
      },
      days: [
        { day: 'Mon', date: '2026-12-14', status: 0, plan: { kind: 'empty' } },
        { day: 'Tue', date: '2026-12-15', status: 0, plan: { kind: 'empty' } },
        { day: 'Wed', date: '2026-12-16', status: 0, plan: { kind: 'empty' } },
        { day: 'Thu', date: '2026-12-17', status: 0, plan: { kind: 'empty' } },
        { day: 'Fri', date: '2026-12-18', status: 0, plan: { kind: 'empty' } },
        hostingDay,
        { day: 'Sun', date: '2026-12-20', status: 0, plan: { kind: 'empty' } },
      ],
    });

    const schedule = [
      { day: 'Mon', date: '2026-12-14', status: 0, plan: { kind: 'empty' } },
      { day: 'Tue', date: '2026-12-15', status: 0, plan: { kind: 'empty' } },
      { day: 'Wed', date: '2026-12-16', status: 0, plan: { kind: 'empty' } },
      { day: 'Thu', date: '2026-12-17', status: 0, plan: { kind: 'empty' } },
      { day: 'Fri', date: '2026-12-18', status: 0, plan: { kind: 'empty' } },
      hostingDay,
      { day: 'Sun', date: '2026-12-20', status: 0, plan: { kind: 'empty' } },
    ] as UILocalScheduleDay[];

    const { result } = renderHook(() =>
      usePlannerDetailVerification({
        openDetailRecipeId: 'r-main',
        detailSource: {
          context: 'assigned',
          dayIndex: 5,
          weekOffset: 0,
          reference: '2026-12-14',
          date: '2026-12-19',
          occurrenceId: 'occ-1',
        },
        schedule,
        calendarVersion: 1,
        referenceWeekStartDate: '2026-12-14',
        closeIfCurrent: vi.fn(),
        openChooseDay: vi.fn(),
        router: { push: vi.fn() } as unknown as ReturnType<
          typeof import('next/navigation').useRouter
        >,
      })
    );

    await waitFor(() => expect(result.current.verifiedDetail).toBe(result.current.detailIdentity));
    expect(result.current.detailReview).toBeNull();
  });

  it('opens the planned day via openPlannedDay for Chosen hosting headline/side dishes and multi-dish meal sides without triggering plan-changed review', async () => {
    const mealWithSide: UILocalScheduleDay = {
      _uiId: 'ui-thu',
      day: 'Thu',
      date: '2026-12-17',
      status: 0,
      occurrenceId: 'occ-meal-thu',
      plan: {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: { id: 'r-pasta', name: 'Pasta', image: '' } },
          { role: 'side', recipe: { id: 'r-bread', name: 'Garlic Bread', image: '' } },
        ],
      },
    };
    const days = [
      { day: 'Mon', date: '2026-12-14', status: 0, plan: { kind: 'empty' } },
      { day: 'Tue', date: '2026-12-15', status: 0, plan: { kind: 'empty' } },
      { day: 'Wed', date: '2026-12-16', status: 0, plan: { kind: 'empty' } },
      mealWithSide,
      { day: 'Fri', date: '2026-12-18', status: 0, plan: { kind: 'empty' } },
      hostingDay,
      { day: 'Sun', date: '2026-12-20', status: 0, plan: { kind: 'empty' } },
    ] as UILocalScheduleDay[];

    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'America/Toronto',
        today: '2026-12-14',
        currentWeekStartDate: '2026-12-14',
        referenceWeekStartDate: '2026-12-14',
        capturedAtUtc: '2026-12-14T12:00:00Z',
        nextDayAtUtc: '2026-12-15T05:00:00Z',
      },
      days,
    });

    for (const testCase of [
      { recipeId: 'r-main', dayIndex: 5, date: '2026-12-19', occurrenceId: 'occ-1' },
      { recipeId: 'r-side', dayIndex: 5, date: '2026-12-19', occurrenceId: 'occ-1' },
      { recipeId: 'r-bread', dayIndex: 3, date: '2026-12-17', occurrenceId: 'occ-meal-thu' },
    ]) {
      const push = vi.fn();
      const closeIfCurrent = vi.fn();
      const { result, unmount } = renderHook(() =>
        usePlannerDetailVerification({
          openDetailRecipeId: testCase.recipeId,
          detailSource: {
            context: 'assigned',
            dayIndex: testCase.dayIndex,
            weekOffset: 0,
            reference: '2026-12-14',
            date: testCase.date,
            occurrenceId: testCase.occurrenceId,
          },
          schedule: days,
          calendarVersion: 1,
          referenceWeekStartDate: '2026-12-14',
          closeIfCurrent,
          openChooseDay: vi.fn(),
          router: { push } as unknown as ReturnType<typeof import('next/navigation').useRouter>,
        })
      );

      await waitFor(() =>
        expect(result.current.verifiedDetail).toBe(result.current.detailIdentity)
      );

      await act(async () => {
        await result.current.openPlannedDay();
      });

      expect(result.current.detailReview).toBeNull();
      expect(closeIfCurrent).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledWith(
        `/planner?dayIndex=${testCase.dayIndex}&weekOffset=0&referenceWeekStartDate=2026-12-14`
      );
      unmount();
    }
  });
});
