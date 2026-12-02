import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarTime } from '@/lib/deployment-calendar';

const mocks = vi.hoisted(() => ({
  weekInit: vi.fn().mockResolvedValue(undefined),
  ensureCalendar: vi.fn().mockResolvedValue({
    timeZone: 'UTC',
    today: '2026-05-04',
    capturedAtUtc: '2026-05-04T12:00:00Z',
    currentWeekStartDate: '2026-05-04',
    referenceWeekStartDate: '2026-05-04',
    nextDayAtUtc: '2026-05-05T00:00:00Z',
  }),
  setWeekOffset: vi.fn(),
  setActiveTab: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  weekState: {
    weekOffset: 0,
    weekStartDate: '2026-05-04' as string | null,
    lastSyncedAt: 1700000000000 as number | null,
    schedule: Array.from({ length: 7 }, (_, i) => ({
      date: `2026-05-0${4 + i}`,
      day: 'Mon',
      _uiId: `ui-${i}`,
    })),
    calendar: {
      timeZone: 'UTC',
      today: '2026-05-04',
      capturedAtUtc: '2026-05-04T12:00:00Z',
      currentWeekStartDate: '2026-05-04',
      referenceWeekStartDate: '2026-05-04',
      nextDayAtUtc: '2026-05-05T00:00:00Z',
    },
    init: (...args: unknown[]) => mocks.weekInit(...args),
  },
  todayState: {
    calendar: {
      timeZone: 'UTC',
      today: '2026-05-04',
      capturedAtUtc: '2026-05-04T12:00:00Z',
      currentWeekStartDate: '2026-05-04',
      referenceWeekStartDate: '2026-05-04',
      nextDayAtUtc: '2026-05-05T00:00:00Z',
    } as any,
    calendarAnchor: {
      receivedAtElapsed: 0,
      expiresAfterMs: 600_000,
    },
    calendarVersion: 1,
    ensureCalendar: (...args: unknown[]) => mocks.ensureCalendar(...args),
  },
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: Object.assign(() => mocks.weekState, {
    getState: () => mocks.weekState,
  }),
}));

vi.mock('@/store/todayStore', () => ({
  useTodayStore: Object.assign(
    (selector?: (s: typeof mocks.todayState) => unknown) =>
      selector ? selector(mocks.todayState) : mocks.todayState,
    { getState: () => mocks.todayState }
  ),
}));

vi.mock('@/store/discoveryStore', () => ({
  useDiscoveryStore: () => ({
    setHasPendingCards: vi.fn(),
    session: null,
  }),
}));

import { usePlannerCalendarAndQuery } from './usePlannerCalendarAndQuery';

describe('usePlannerCalendarAndQuery bootstrap week-0 reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(calendarTime, 'elapsed').mockReturnValue(100);
    mocks.searchParams = new URLSearchParams();
    mocks.weekState.weekOffset = 0;
    mocks.weekState.weekStartDate = '2026-05-04';
    mocks.weekState.lastSyncedAt = 1700000000000;
    mocks.weekState.calendar.referenceWeekStartDate = '2026-05-04';
    mocks.weekState.schedule = Array.from({ length: 7 }, (_, i) => ({
      date: `2026-05-0${4 + i}`,
      day: 'Mon',
      _uiId: `ui-${i}`,
    }));
  });

  const renderPlannerHook = (currentWeekOffset = 0, referenceWeekStartDate?: string) =>
    renderHook(
      ({ offset, refMonday }) =>
        usePlannerCalendarAndQuery({
          currentWeekOffset: offset,
          setWeekOffset: mocks.setWeekOffset,
          setActiveTab: mocks.setActiveTab,
          schedule: mocks.weekState.schedule as any,
          weekCalendarReference: mocks.weekState.calendar.referenceWeekStartDate,
          isLoading: false,
          status: 0,
          weekStartDate: mocks.weekState.weekStartDate,
          votingRoundId: null,
          planDate: null,
          referenceWeekStartDate: refMonday,
          searchParams: mocks.searchParams as any,
          router: { replace: mocks.replace } as any,
          openPivot: vi.fn(),
          openDetail: vi.fn(),
          openPortions: vi.fn().mockResolvedValue(undefined),
          requestPortionsDeparture: vi.fn(),
        }),
      { initialProps: { offset: currentWeekOffset, refMonday: referenceWeekStartDate } }
    );

  it('reuses fresh week-zero bootstrap state without calling weekStore.init(0) or ensureCalendar()', async () => {
    renderPlannerHook(0, undefined);
    await Promise.resolve();

    expect(mocks.weekInit).not.toHaveBeenCalled();
    expect(mocks.ensureCalendar).not.toHaveBeenCalled();
  });

  it('calls weekStore.init when entering a nonzero offset or differing referenceWeekStartDate or when success changes', async () => {
    const view = renderPlannerHook(0, undefined);
    expect(mocks.weekInit).not.toHaveBeenCalled();

    view.rerender({ offset: 1, refMonday: undefined });
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalledWith(1, undefined));

    view.rerender({ offset: 0, refMonday: '2026-05-11' });
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalledWith(0, '2026-05-11'));

    mocks.weekInit.mockClear();
    mocks.searchParams = new URLSearchParams('success=true');
    view.rerender({ offset: 0, refMonday: undefined });
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalledWith(0, undefined));
  });
});
