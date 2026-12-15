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
  discoveryState: {
    isConnected: false,
  },
  demoSession: {
    generation: 1,
    resetRequired: false,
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
  demoSession: mocks.demoSession,
}));

vi.mock('@/store/discoveryStore', () => ({
  useDiscoveryStore: (selector: (state: typeof mocks.discoveryState) => unknown) =>
    selector(mocks.discoveryState),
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
    mocks.discoveryState.isConnected = false;
    mocks.demoSession.generation = 1;
    mocks.demoSession.resetRequired = false;
    mocks.weekState.weekOffset = 0;
    mocks.weekState.weekStartDate = '2026-12-07';
    mocks.weekState.groceryVersionWeek = '2026-12-07';
    mocks.weekState.groceryPresentationEpoch = 1;
    mocks.weekState.groceryItems = [];
    mocks.weekState.authoritativeGroceryChecks = {};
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

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(result.current.errorItems.has('row-1')).toBe(true);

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

    mocks.toggleGroceryItem.mockRejectedValueOnce(new Error('network error'));
    await act(async () => {
      await result.current.handleToggle(item);
    });
    expect(result.current.errorItems.has('row-1')).toBe(true);

    rerender({ weekStartDate: '2026-12-14' });
    expect(result.current.errorItems.has('row-1')).toBe(false);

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

  it('resolves convergent 409 grocery_conflict from error.current without calling getSchedule', async () => {
    const item = makeItem('row-1');
    mocks.weekState.groceryItems = [item];
    mocks.weekState.authoritativeGroceryChecks = { 'row-1': false };
    mocks.toggleGroceryItem.mockRejectedValueOnce({
      code: 'grocery_conflict',
      current: {
        weekStartDate: '2026-12-07',
        listVersion: 'lv-2',
        presentationVersion: '1',
        presentationEpoch: 1,
        rowVersion: 'rv-2',
        rows: [{ ...item, rowVersion: 'rv-2' }],
        checks: { 'row-1': true },
      },
    });

    const { result } = renderHook(() =>
      useGroceryRowSync({
        weekOffset: 0,
        weekStartDate: '2026-12-07',
        referenceWeekStartDate: '2026-12-07',
      })
    );

    await act(async () => {
      await result.current.handleToggle(item);
    });

    expect(mocks.getSchedule).not.toHaveBeenCalled();
    expect(mocks.applyGrocerySnapshot).toHaveBeenCalledTimes(1);
    expect(result.current.errorItems.size).toBe(0);
  });

  it('marks quantity_updated on demand_changed 409 without getSchedule or retry and auto-clears on remote change', async () => {
    const item = {
      ...makeItem('row-1'),
      demandIdentity: 'food:tomato',
      unitText: 'g',
      quantityComplete: true,
      quantity: { kind: 'scalar', value: { n: '100', d: '1' } },
    } as GroceryLineItemDto;
    const updatedRow = {
      ...item,
      rowVersion: 'rv-2',
      quantity: { kind: 'scalar', value: { n: '250', d: '1' } },
    } as GroceryLineItemDto;
    mocks.weekState.groceryItems = [item];
    mocks.weekState.authoritativeGroceryChecks = { 'row-1': false };
    mocks.applyGrocerySnapshot.mockImplementation(
      (snapshot: {
        groceryItems?: GroceryLineItemDto[];
        groceryState?: Record<string, boolean>;
      }) => {
        mocks.weekState.groceryItems = snapshot.groceryItems ?? [];
        mocks.weekState.authoritativeGroceryChecks = snapshot.groceryState ?? {};
        return true;
      }
    );
    mocks.toggleGroceryItem.mockRejectedValueOnce({
      code: 'grocery_conflict',
      current: {
        weekStartDate: '2026-12-07',
        listVersion: 'lv-2',
        presentationVersion: '1',
        presentationEpoch: 1,
        rowVersion: 'rv-2',
        rows: [updatedRow],
        checks: { 'row-1': false },
      },
    });

    const { result, rerender } = renderHook(() =>
      useGroceryRowSync({
        weekOffset: 0,
        weekStartDate: '2026-12-07',
        referenceWeekStartDate: '2026-12-07',
      })
    );

    await act(async () => {
      await result.current.handleToggle(item);
    });

    expect(mocks.getSchedule).not.toHaveBeenCalled();
    expect(mocks.toggleGroceryItem).toHaveBeenCalledTimes(1);
    expect(result.current.errorItems.get('row-1')).toBe('quantity_updated');

    mocks.weekState.authoritativeGroceryChecks = { 'row-1': true };
    rerender();
    expect(result.current.errorItems.has('row-1')).toBe(false);
  });

  it('performs 1 bounded silent retry on retry_drift 409 and caps at 1 retry on repeated drift', async () => {
    const item = {
      ...makeItem('row-1'),
      demandIdentity: 'food:tomato',
      unitText: 'g',
      quantityComplete: true,
      quantity: { kind: 'scalar', value: { n: '100', d: '1' } },
    } as GroceryLineItemDto;
    const driftedRow = { ...item, rowVersion: 'rv-2' } as GroceryLineItemDto;
    mocks.weekState.groceryItems = [item];
    mocks.weekState.authoritativeGroceryChecks = { 'row-1': false };
    mocks.applyGrocerySnapshot.mockImplementation(
      (snapshot: {
        groceryItems?: GroceryLineItemDto[];
        groceryState?: Record<string, boolean>;
      }) => {
        mocks.weekState.groceryItems = snapshot.groceryItems ?? [];
        mocks.weekState.authoritativeGroceryChecks = snapshot.groceryState ?? {};
        return true;
      }
    );

    mocks.toggleGroceryItem
      .mockRejectedValueOnce({
        code: 'grocery_conflict',
        current: {
          weekStartDate: '2026-12-07',
          listVersion: 'lv-2',
          presentationVersion: '1',
          presentationEpoch: 1,
          rowVersion: 'rv-2',
          rows: [driftedRow],
          checks: { 'row-1': false },
        },
      })
      .mockResolvedValueOnce({
        weekStartDate: '2026-12-07',
        listVersion: 'lv-3',
        presentationVersion: '1',
        presentationEpoch: 1,
        rowVersion: 'rv-3',
        rows: [{ ...item, rowVersion: 'rv-3' }],
        checks: { 'row-1': true },
      });

    const { result } = renderHook(() =>
      useGroceryRowSync({
        weekOffset: 0,
        weekStartDate: '2026-12-07',
        referenceWeekStartDate: '2026-12-07',
      })
    );

    await act(async () => {
      await result.current.handleToggle(item);
    });

    expect(mocks.toggleGroceryItem).toHaveBeenCalledTimes(2);
    expect(mocks.toggleGroceryItem.mock.calls[1]?.[1].expectedRowVersion).toBe('rv-2');
    expect(mocks.toggleGroceryItem.mock.calls[1]?.[1].clientMutationId).not.toBe(
      mocks.toggleGroceryItem.mock.calls[0]?.[1].clientMutationId
    );
    expect(result.current.errorItems.size).toBe(0);

    const driftedRow3 = { ...item, rowVersion: 'rv-3' } as GroceryLineItemDto;
    const driftedRow4 = { ...item, rowVersion: 'rv-4' } as GroceryLineItemDto;
    mocks.plannerState.groceryState = { 'row-1': false };
    mocks.weekState.groceryItems = [driftedRow3];
    mocks.weekState.authoritativeGroceryChecks = { 'row-1': false };
    mocks.toggleGroceryItem
      .mockRejectedValueOnce({
        code: 'grocery_conflict',
        current: {
          weekStartDate: '2026-12-07',
          listVersion: 'lv-4',
          presentationVersion: '1',
          presentationEpoch: 1,
          rowVersion: 'rv-4',
          rows: [driftedRow4],
          checks: { 'row-1': false },
        },
      })
      .mockRejectedValueOnce({
        code: 'grocery_conflict',
        current: {
          weekStartDate: '2026-12-07',
          listVersion: 'lv-5',
          presentationVersion: '1',
          presentationEpoch: 1,
          rowVersion: 'rv-5',
          rows: [{ ...item, rowVersion: 'rv-5' }],
          checks: { 'row-1': false },
        },
      });

    await act(async () => {
      await result.current.handleToggle(driftedRow3);
    });

    expect(mocks.toggleGroceryItem).toHaveBeenCalledTimes(4);
    expect(result.current.errorItems.get('row-1')).toBe('save_error');
  });

  it('never retries on HTTP 500 even when authoritative row matches demand', async () => {
    const item = {
      ...makeItem('row-1'),
      demandIdentity: 'food:tomato',
      unitText: 'g',
      quantityComplete: true,
      quantity: { kind: 'scalar', value: { n: '100', d: '1' } },
    } as GroceryLineItemDto;
    mocks.weekState.groceryItems = [item];
    mocks.weekState.authoritativeGroceryChecks = { 'row-1': false };
    mocks.toggleGroceryItem.mockRejectedValueOnce(new Error('HTTP 500'));
    mocks.getSchedule.mockResolvedValueOnce({
      weekStartDate: '2026-12-07',
      groceryListVersion: 'lv-1',
      presentationVersion: '1',
      presentationEpoch: 1,
      groceryItems: [item],
      groceryState: { 'row-1': false },
    });
    mocks.applyGrocerySnapshot.mockReturnValue(true);

    const { result } = renderHook(() =>
      useGroceryRowSync({
        weekOffset: 0,
        weekStartDate: '2026-12-07',
        referenceWeekStartDate: '2026-12-07',
      })
    );

    await act(async () => {
      await result.current.handleToggle(item);
    });

    expect(mocks.toggleGroceryItem).toHaveBeenCalledTimes(1);
    expect(result.current.errorItems.get('row-1')).toBe('save_error');
  });

  it('polls refreshGroceries quietly at 12s when disconnected and 30s when connected and not embedded', async () => {
    vi.useFakeTimers();
    const visibilitySpy = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');

    const { rerender } = renderHook(
      ({ isEmbedded }: { isEmbedded?: boolean }) =>
        useGroceryRowSync({
          weekOffset: 0,
          weekStartDate: '2026-12-07',
          referenceWeekStartDate: '2026-12-07',
          isEmbedded,
        }),
      { initialProps: { isEmbedded: false } }
    );

    expect(mocks.refreshGroceries).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(mocks.refreshGroceries).toHaveBeenCalledTimes(2);

    mocks.discoveryState.isConnected = true;
    rerender({ isEmbedded: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(mocks.refreshGroceries).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(18_000);
    });
    expect(mocks.refreshGroceries).toHaveBeenCalledTimes(3);

    rerender({ isEmbedded: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(mocks.refreshGroceries).toHaveBeenCalledTimes(3);

    visibilitySpy.mockRestore();
  });
});
