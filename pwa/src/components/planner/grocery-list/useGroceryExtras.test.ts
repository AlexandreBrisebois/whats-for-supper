import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { GroceryExtraDto } from '@/lib/api/generated/models';

const mocks = vi.hoisted(() => ({
  createGroceryExtra: vi.fn(),
  deleteGroceryExtra: vi.fn(),
  suggestGroceryExtraNames: vi.fn(),
  updateGroceryExtra: vi.fn(),
  addToast: vi.fn(),
  upsertGroceryExtra: vi.fn(),
  removeGroceryExtra: vi.fn(),
  setGroceryExtraPending: vi.fn(),
  sync: vi.fn(),
  weekState: {
    weekStartDate: '2026-12-07' as string | null,
    pendingGroceryExtraIds: new Set<string>(),
    groceryExtras: [] as GroceryExtraDto[],
  },
}));

vi.mock('@/lib/api/grocery-extras', () => ({
  createGroceryExtra: (...args: unknown[]) => mocks.createGroceryExtra(...args),
  deleteGroceryExtra: (...args: unknown[]) => mocks.deleteGroceryExtra(...args),
  suggestGroceryExtraNames: (...args: unknown[]) => mocks.suggestGroceryExtraNames(...args),
  updateGroceryExtra: (...args: unknown[]) => mocks.updateGroceryExtra(...args),
}));

vi.mock('@/locales', () => ({
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce(
      (result, [name, value]) => result.replace(`{{${name}}}`, String(value)),
      fallback
    ),
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: (selector: (state: { addToast: typeof mocks.addToast }) => unknown) =>
    selector({ addToast: mocks.addToast }),
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: Object.assign(
    (
      selector: (state: {
        upsertGroceryExtra: typeof mocks.upsertGroceryExtra;
        removeGroceryExtra: typeof mocks.removeGroceryExtra;
        setGroceryExtraPending: typeof mocks.setGroceryExtraPending;
        pendingGroceryExtraIds: Set<string>;
        groceryExtras: GroceryExtraDto[];
      }) => unknown
    ) =>
      selector({
        upsertGroceryExtra: mocks.upsertGroceryExtra,
        removeGroceryExtra: mocks.removeGroceryExtra,
        setGroceryExtraPending: mocks.setGroceryExtraPending,
        pendingGroceryExtraIds: mocks.weekState.pendingGroceryExtraIds,
        groceryExtras: mocks.weekState.groceryExtras,
      }),
    {
      getState: () => ({
        weekStartDate: mocks.weekState.weekStartDate,
        sync: mocks.sync,
      }),
    }
  ),
}));

import { DateOnly } from '@microsoft/kiota-abstractions';
import { useGroceryExtras } from './useGroceryExtras';

function makeExtra(id: string, name = 'Milk'): GroceryExtraDto {
  return {
    id,
    name,
    checked: false,
    grocerySection: 'Dairy & Eggs',
    occurrenceWeekStartDate: new DateOnly({ year: 2026, month: 12, day: 7 }),
  };
}

describe('useGroceryExtras', () => {
  const dismissPortionsSummary = vi.fn();
  const preserveCheckFocus = vi.fn();
  const setReclassifyOpen = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.weekState.weekStartDate = '2026-12-07';
    mocks.weekState.pendingGroceryExtraIds = new Set<string>();
    mocks.weekState.groceryExtras = [];
    mocks.suggestGroceryExtraNames.mockResolvedValue([]);
    mocks.sync.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('guards concurrent mutateExtra calls for the same id before re-render', async () => {
    let resolveUpdate!: (value: GroceryExtraDto) => void;
    mocks.updateGroceryExtra.mockImplementation(
      () =>
        new Promise<GroceryExtraDto>((resolve) => {
          resolveUpdate = resolve;
        })
    );

    const extra = makeExtra('extra-1');
    const { result } = renderHook(() =>
      useGroceryExtras({
        weekStartDate: '2026-12-07',
        currentWeekStartDate: '2026-12-07',
        dismissPortionsSummary,
        preserveCheckFocus,
        setReclassifyOpen,
      })
    );

    let firstPromise!: Promise<void>;
    let secondPromise!: Promise<void>;
    await act(async () => {
      firstPromise = result.current.mutateExtra(extra, { checked: true });
      secondPromise = result.current.mutateExtra(extra, { checked: true });
    });

    expect(mocks.updateGroceryExtra).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpdate({ ...extra, checked: true });
      await Promise.all([firstPromise, secondPromise]);
    });
  });

  it('guards concurrent handleDeleteExtra calls for the same id before re-render', async () => {
    let resolveDelete!: () => void;
    mocks.deleteGroceryExtra.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    const extra = makeExtra('extra-1');
    const { result } = renderHook(() =>
      useGroceryExtras({
        weekStartDate: '2026-12-07',
        currentWeekStartDate: '2026-12-07',
        dismissPortionsSummary,
        preserveCheckFocus,
        setReclassifyOpen,
      })
    );

    let firstPromise!: Promise<void>;
    let secondPromise!: Promise<void>;
    await act(async () => {
      firstPromise = result.current.handleDeleteExtra(extra);
      secondPromise = result.current.handleDeleteExtra(extra);
    });

    expect(mocks.deleteGroceryExtra).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDelete();
      await Promise.all([firstPromise, secondPromise]);
    });
  });

  it('does not clobber active inline edit on row A when mutating or deleting row B', async () => {
    const extraA = makeExtra('extra-a', 'Apples');
    const extraB = makeExtra('extra-b', 'Bananas');
    mocks.updateGroceryExtra.mockResolvedValue({ ...extraB, name: 'Plantains' });
    mocks.deleteGroceryExtra.mockResolvedValue(undefined);

    const { result } = renderHook(() =>
      useGroceryExtras({
        weekStartDate: '2026-12-07',
        currentWeekStartDate: '2026-12-07',
        dismissPortionsSummary,
        preserveCheckFocus,
        setReclassifyOpen,
      })
    );

    act(() => {
      result.current.startEditExtra('extra-a', 'Apples');
    });
    expect(result.current.editingExtra).toBe('extra-a');

    await act(async () => {
      await result.current.mutateExtra(extraB, { name: 'Plantains' });
    });
    expect(result.current.editingExtra).toBe('extra-a');

    await act(async () => {
      await result.current.handleDeleteExtra(extraB);
    });
    expect(result.current.editingExtra).toBe('extra-a');

    mocks.updateGroceryExtra.mockResolvedValueOnce({ ...extraA, name: 'Green Apples' });
    await act(async () => {
      await result.current.mutateExtra(extraA, { name: 'Green Apples' });
    });
    expect(result.current.editingExtra).toBeNull();
  });

  it('resets addState to idle when extraName or weekStartDate changes', async () => {
    mocks.createGroceryExtra.mockRejectedValue(new Error('network error'));

    const { result, rerender } = renderHook(
      ({ weekStartDate }) =>
        useGroceryExtras({
          weekStartDate,
          currentWeekStartDate: weekStartDate ?? undefined,
          dismissPortionsSummary,
          preserveCheckFocus,
          setReclassifyOpen,
        }),
      { initialProps: { weekStartDate: '2026-12-07' } }
    );

    act(() => {
      result.current.setExtraName('Oat milk');
    });

    await act(async () => {
      await result.current.handleAddExtra();
    });
    expect(result.current.addState).toBe('error');

    act(() => {
      result.current.setExtraName('Oat milk 2');
    });
    expect(result.current.addState).toBe('idle');

    await act(async () => {
      await result.current.handleAddExtra();
    });
    expect(result.current.addState).toBe('error');

    rerender({ weekStartDate: '2026-12-14' });
    expect(result.current.addState).toBe('idle');
  });

  it('fetches debounced suggestions and supports keyboard selection', async () => {
    vi.useFakeTimers();
    mocks.suggestGroceryExtraNames.mockResolvedValue(['Almond milk', 'Almond butter']);

    const { result } = renderHook(() =>
      useGroceryExtras({
        weekStartDate: '2026-12-07',
        currentWeekStartDate: '2026-12-07',
        dismissPortionsSummary,
        preserveCheckFocus,
        setReclassifyOpen,
      })
    );

    act(() => {
      result.current.setComposerFocused(true);
      result.current.setExtraName('al');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(mocks.suggestGroceryExtraNames).toHaveBeenCalledWith('al');
    expect(result.current.suggestions).toEqual(['Almond milk', 'Almond butter']);
    expect(result.current.suggestionsOpen).toBe(true);

    act(() => {
      result.current.handleComposerKeyDown({
        key: 'ArrowDown',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent<HTMLInputElement>);
    });
    expect(result.current.activeSuggestion).toBe(0);

    act(() => {
      result.current.handleComposerKeyDown({
        key: 'Enter',
        preventDefault: vi.fn(),
      } as unknown as React.KeyboardEvent<HTMLInputElement>);
    });
    expect(result.current.extraName).toBe('Almond milk');
    expect(result.current.suggestionsOpen).toBe(false);
  });

  it('reconciles convergent and absent check conflicts without sync or error', async () => {
    const extra1 = { ...makeExtra('extra-1', 'Milk'), version: 1 };
    const extra2 = { ...makeExtra('extra-2', 'Eggs'), version: 1 };

    const { result } = renderHook(() =>
      useGroceryExtras({
        weekStartDate: '2026-12-07',
        currentWeekStartDate: '2026-12-07',
        dismissPortionsSummary,
        preserveCheckFocus,
        setReclassifyOpen,
      })
    );

    const convergentCurrent = { ...extra1, version: 2, checked: true };
    mocks.updateGroceryExtra.mockRejectedValueOnce({ current: convergentCurrent });
    await act(async () => {
      await result.current.mutateExtra(extra1, { checked: true });
    });

    expect(mocks.upsertGroceryExtra).toHaveBeenCalledWith(convergentCurrent);
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(result.current.extraErrors.size).toBe(0);

    mocks.updateGroceryExtra.mockRejectedValueOnce({ absent: true });
    await act(async () => {
      await result.current.mutateExtra(extra2, { checked: true });
    });

    expect(mocks.removeGroceryExtra).toHaveBeenCalledWith('extra-2');
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(result.current.extraErrors.size).toBe(0);
  });

  it('retries retry_drift check conflict once and sets check error on repeated failure', async () => {
    const extra = { ...makeExtra('extra-1', 'Milk'), version: 1 };
    const drifted = { ...extra, version: 2, checked: false };
    const resolved = { ...extra, version: 3, checked: true };

    mocks.updateGroceryExtra
      .mockRejectedValueOnce({ current: drifted })
      .mockResolvedValueOnce(resolved);

    const { result } = renderHook(() =>
      useGroceryExtras({
        weekStartDate: '2026-12-07',
        currentWeekStartDate: '2026-12-07',
        dismissPortionsSummary,
        preserveCheckFocus,
        setReclassifyOpen,
      })
    );

    await act(async () => {
      await result.current.mutateExtra(extra, { checked: true });
    });

    expect(mocks.updateGroceryExtra).toHaveBeenCalledTimes(2);
    expect(mocks.updateGroceryExtra.mock.calls[1]?.[0]).toEqual(drifted);
    expect(mocks.upsertGroceryExtra).toHaveBeenCalledWith(resolved);
    expect(result.current.extraErrors.size).toBe(0);

    const driftedAgain = { ...extra, version: 4, checked: false };
    mocks.updateGroceryExtra
      .mockRejectedValueOnce({ current: drifted })
      .mockRejectedValueOnce({ current: driftedAgain });

    await act(async () => {
      await result.current.mutateExtra(extra, { checked: true });
    });

    expect(mocks.updateGroceryExtra).toHaveBeenCalledTimes(4);
    expect(result.current.extraErrors.get('extra-1')).toBe('check');
  });

  it('sets check vs mutation error kinds, ignores absent on delete, and auto-clears on remote advance', async () => {
    const extra = { ...makeExtra('extra-1', 'Milk'), version: 1 };
    mocks.weekState.groceryExtras = [extra];

    const { result, rerender } = renderHook(
      ({ weekStartDate }) =>
        useGroceryExtras({
          weekStartDate,
          currentWeekStartDate: weekStartDate,
          dismissPortionsSummary,
          preserveCheckFocus,
          setReclassifyOpen,
        }),
      { initialProps: { weekStartDate: '2026-12-07' } }
    );

    const renamed = { ...extra, version: 2, name: 'Oat Milk', checked: false };
    mocks.upsertGroceryExtra.mockImplementation((nextExtra: GroceryExtraDto) => {
      mocks.weekState.groceryExtras = [nextExtra];
    });
    mocks.updateGroceryExtra.mockRejectedValueOnce({ current: renamed });
    await act(async () => {
      await result.current.mutateExtra(extra, { checked: true });
    });
    expect(result.current.extraErrors.get('extra-1')).toBe('check');
    expect(mocks.sync).toHaveBeenCalledTimes(1);

    mocks.weekState.groceryExtras = [{ ...extra, version: 3 }];
    rerender({ weekStartDate: '2026-12-07' });
    expect(result.current.extraErrors.has('extra-1')).toBe(false);

    mocks.weekState.groceryExtras = [extra];
    rerender({ weekStartDate: '2026-12-07' });
    mocks.updateGroceryExtra.mockRejectedValueOnce(new Error('network error'));
    await act(async () => {
      await result.current.mutateExtra(extra, { name: 'Soy Milk' });
    });
    expect(result.current.extraErrors.get('extra-1')).toBe('mutation');

    rerender({ weekStartDate: '2026-12-14' });
    expect(result.current.extraErrors.has('extra-1')).toBe(false);

    mocks.deleteGroceryExtra.mockRejectedValueOnce({ absent: true });
    await act(async () => {
      await result.current.handleDeleteExtra(extra);
    });
    expect(result.current.extraErrors.size).toBe(0);
    expect(mocks.sync).toHaveBeenCalledTimes(2);
  });
});
