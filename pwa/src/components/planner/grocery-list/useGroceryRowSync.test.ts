import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { GroceryLineItemDto } from '@/lib/api/generated/models';

const mocks = vi.hoisted(() => ({
  getSchedule: vi.fn(),
  toggleGroceryItem: vi.fn(),
  refreshSupperGroceries: vi.fn(),
  addToast: vi.fn(),
  removeToast: vi.fn(),
  setGroceryItemToggle: vi.fn(),
  setGroceryState: vi.fn(),
  refreshGroceries: vi.fn(),
  applyGrocerySnapshot: vi.fn(),
  plannerState: {
    groceryState: {} as Record<string, boolean>,
  },
  familyState: {
    selectedFamilyMemberId: 'member-1' as string | null,
  },
  weekState: {
    weekOffset: 0,
    weekStartDate: '2026-12-07' as string | null,
    groceryVersionWeek: '2026-12-07' as string | null,
    groceryPresentationEpoch: 1,
    groceryItems: [] as GroceryLineItemDto[],
    authoritativeGroceryChecks: {} as Record<string, boolean>,
    schedule: [{ date: '2026-12-07' }],
    calendar: { referenceWeekStartDate: '2026-12-07' },
    groceryRefresh: {
      version: 'v1',
      status: 'idle',
      appliedVersion: 'v1',
      resetSummaryVersion: null as string | null,
      workflowId: 'wf-1',
    } as Record<string, unknown>,
  },
}));

vi.mock('@/lib/api/planner', () => ({
  getSchedule: (...args: unknown[]) => mocks.getSchedule(...args),
}));

vi.mock('@/lib/api/schedule', () => ({
  useSchedule: () => ({
    toggleGroceryItem: (...args: unknown[]) => mocks.toggleGroceryItem(...args),
  }),
}));

vi.mock('@/lib/api/supper-servings', () => ({
  refreshSupperGroceries: (...args: unknown[]) => mocks.refreshSupperGroceries(...args),
}));

vi.mock('@/lib/api/demo-session', () => ({
  demoSession: {
    generation: 1,
    resetRequired: false,
  },
}));

vi.mock('@/locales', () => ({
  t: (_key: string, fallback: string) => fallback,
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: {
    getState: () => mocks.familyState,
  },
}));

vi.mock('@/store/plannerStore', () => ({
  usePlannerStore: Object.assign(
    () => ({
      groceryState: mocks.plannerState.groceryState,
      setGroceryItemToggle: mocks.setGroceryItemToggle,
    }),
    {
      getState: () => ({
        groceryState: mocks.plannerState.groceryState,
        setGroceryState: mocks.setGroceryState,
      }),
    }
  ),
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: {
    getState: () => ({
      addToast: mocks.addToast,
      removeToast: mocks.removeToast,
    }),
  },
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: Object.assign(
    (selector: (state: typeof mocks.weekState) => unknown) => selector(mocks.weekState),
    {
      getState: () => ({
        ...mocks.weekState,
        refreshGroceries: mocks.refreshGroceries,
        applyGrocerySnapshot: mocks.applyGrocerySnapshot,
      }),
      setState: (
        updater:
          | Partial<typeof mocks.weekState>
          | ((state: typeof mocks.weekState) => Partial<typeof mocks.weekState>)
      ) => {
        const next = typeof updater === 'function' ? updater(mocks.weekState) : updater;
        Object.assign(mocks.weekState, next);
      },
    }
  ),
}));

import { DateOnly } from '@microsoft/kiota-abstractions';
import { useGroceryRowSync } from './useGroceryRowSync';

function makeItem(rowId: string): GroceryLineItemDto {
  return {
    rowId,
    rowVersion: 'rv-1',
    weekStartDate: new DateOnly({ year: 2026, month: 12, day: 7 }),
    displayName: 'Tomatoes',
  } as GroceryLineItemDto;
}

describe('useGroceryRowSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    mocks.plannerState.groceryState = {};
    mocks.weekState.weekOffset = 0;
    mocks.weekState.weekStartDate = '2026-12-07';
    mocks.weekState.groceryVersionWeek = '2026-12-07';
    mocks.weekState.groceryPresentationEpoch = 1;
    mocks.weekState.schedule = [{ date: '2026-12-07' }];
    mocks.weekState.groceryRefresh = {
      version: 'v1',
      status: 'idle',
      appliedVersion: 'v1',
      resetSummaryVersion: null,
      workflowId: 'wf-1',
    };
    mocks.refreshGroceries.mockResolvedValue(undefined);
    mocks.getSchedule.mockResolvedValue(null);
    mocks.addToast.mockReturnValue('toast-1');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('persists row toggle error without auto-clearing, clears on retry success or week change, and ignores post-unmount settlement', async () => {
    vi.useFakeTimers();
    mocks.toggleGroceryItem.mockRejectedValueOnce(new Error('network error'));

    const item = makeItem('row-1');
    const { result, rerender, unmount } = renderHook(
      ({ weekStartDate }: { weekStartDate: string | null }) =>
        useGroceryRowSync({
          weekOffset: 0,
          weekStartDate,
          referenceWeekStartDate: '2026-12-07',
        }),
      { initialProps: { weekStartDate: '2026-12-07' as string | null } }
    );

    await act(async () => {
      await result.current.handleToggle(item);
    });
    expect(result.current.errorItems.has('row-1')).toBe(true);

    // Must not auto-clear after 3s (or even 10s).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(result.current.errorItems.has('row-1')).toBe(true);

    // Retrying and succeeding clears the row error.
    mocks.toggleGroceryItem.mockResolvedValueOnce({
      weekStartDate: '2026-12-07',
      listVersion: 'lv-2',
      rowVersion: 'rv-2',
      rows: [],
      checks: { 'row-1': true },
    });
    await act(async () => {
      await result.current.handleToggle(item);
    });
    expect(result.current.errorItems.has('row-1')).toBe(false);

    // Trigger another error, then change weekStartDate -> clears errorItems.
    mocks.toggleGroceryItem.mockRejectedValueOnce(new Error('network error'));
    await act(async () => {
      await result.current.handleToggle(item);
    });
    expect(result.current.errorItems.has('row-1')).toBe(true);

    rerender({ weekStartDate: '2026-12-14' });
    expect(result.current.errorItems.has('row-1')).toBe(false);

    // Unmounting while a failed toggle settles does not throw or warn.
    let rejectToggle!: (err: Error) => void;
    mocks.toggleGroceryItem.mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectToggle = reject;
      })
    );
    let pendingToggle!: Promise<void>;
    act(() => {
      pendingToggle = result.current.handleToggle(item);
    });
    unmount();
    await act(async () => {
      rejectToggle(new Error('late network failure'));
      await pendingToggle;
    });
  });

  it('reads groceryRefresh at call-time in retryPortions instead of stale render closure', async () => {
    mocks.refreshSupperGroceries.mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      useGroceryRowSync({
        weekOffset: 0,
        weekStartDate: '2026-12-07',
        referenceWeekStartDate: '2026-12-07',
      })
    );

    // Mutate store groceryRefresh without re-rendering the hook.
    const updatedRefresh = {
      version: 'v2',
      status: 'error',
      appliedVersion: 'v1',
      resetSummaryVersion: null,
      workflowId: 'wf-2',
    };
    mocks.weekState.groceryRefresh = updatedRefresh;

    await act(async () => {
      await result.current.retryPortions();
    });

    expect(mocks.refreshSupperGroceries).toHaveBeenCalledWith('2026-12-07');
    expect(mocks.weekState.groceryRefresh.status).toBe('updating');
  });

  it('shows portions summary toast and dismisses it cleanly', () => {
    mocks.weekState.groceryRefresh = {
      version: 'v1',
      status: 'idle',
      appliedVersion: 'v1',
      resetSummaryVersion: 'summary-1',
      workflowId: 'wf-1',
    };

    const { result } = renderHook(() =>
      useGroceryRowSync({
        weekOffset: 0,
        weekStartDate: '2026-12-07',
        referenceWeekStartDate: '2026-12-07',
      })
    );

    expect(mocks.addToast).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.dismissPortionsSummary();
    });

    expect(mocks.removeToast).toHaveBeenCalledWith('toast-1');
  });
});
