import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent, act, within } from '@testing-library/react';
import {
  mockAddToast,
  mockRefreshServings,
  mockRemoveToast,
  mockSetGroceryItemToggle,
  mockToggleGroceryItem,
  renderList,
  resetGroceryListTestState,
  seedChecks,
  useWeekStore,
} from './GroceryList.test-helpers';

beforeEach(resetGroceryListTestState);

describe('quiet reset notices across absolute weeks', () => {
  const showWeek = (week: string, summary: string) =>
    useWeekStore.setState({
      weekStartDate: week,
      groceryRefresh: {
        status: 'current',
        version: summary,
        appliedVersion: summary,
        resetSummaryVersion: summary,
      },
    });

  it('announces each week reset once as a toast after A, B and reopening A, but fires a new A reset', () => {
    sessionStorage.clear();
    showWeek('2025-01-06', 'reset-A');
    let view = renderList();
    expect(screen.queryByTestId('grocery-portions-summary')).not.toBeInTheDocument();
    expect(mockAddToast).toHaveBeenCalledTimes(1);
    expect(mockAddToast).toHaveBeenLastCalledWith({
      type: 'success',
      message: 'Shopping list updated. Items needing more are unchecked.',
    });
    expect(sessionStorage.getItem('serving-grocery-summary:2025-01-06')).toBe('reset-A');
    view.unmount();
    showWeek('2025-01-13', 'reset-B');
    view = renderList();
    expect(mockAddToast).toHaveBeenCalledTimes(2);
    view.unmount();
    showWeek('2025-01-06', 'reset-A');
    view = renderList();
    expect(mockAddToast).toHaveBeenCalledTimes(2);
    act(() => showWeek('2025-01-06', 'reset-A-new'));
    expect(mockAddToast).toHaveBeenCalledTimes(3);
    view.unmount();
    showWeek('2025-01-06', 'reset-A-new');
    renderList();
    expect(mockAddToast).toHaveBeenCalledTimes(3);
  });

  it('clears the active reset toast automatically when a grocery row is checked', () => {
    sessionStorage.clear();
    showWeek('2025-01-06', 'auto-clear-row');
    renderList();
    expect(mockAddToast).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('grocery-portions-summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /tomato/i }));
    expect(mockRemoveToast).toHaveBeenCalledWith('toast-1');
    expect(sessionStorage.getItem('serving-grocery-summary:2025-01-06')).toBe('auto-clear-row');
  });

  it('clears the active reset toast automatically when an aisle is toggled', () => {
    sessionStorage.clear();
    showWeek('2025-01-06', 'auto-clear-aisle');
    renderList();
    expect(mockAddToast).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector('button[aria-controls^="aisle-items"]')!);
    expect(mockRemoveToast).toHaveBeenCalledWith('toast-1');
  });

  it('shows updating as Garden status and a failed refresh as a Hearth alert with a primary Retry and top spacing', () => {
    useWeekStore.setState({
      weekStartDate: '2025-01-06',
      groceryRefresh: { status: 'updating', version: 'u1' },
    });
    const view = renderList();
    expect(screen.getByTestId('grocery-portions-updating')).toHaveClass(
      'mt-3',
      'bg-sage-50',
      'border-garden-line'
    );
    view.unmount();
    useWeekStore.setState({
      weekStartDate: '2025-01-06',
      groceryRefresh: { status: 'failed', version: 'f1' },
    });
    renderList();
    const alert = screen.getByTestId('grocery-portions-failed');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveClass('mt-3', 'bg-terracotta-50', 'border-hearth-line');
    expect(within(alert).getByRole('button', { name: 'Retry' })).toHaveClass('min-h-12');
  });

  it('keeps the list usable when reading notice acknowledgements is denied', () => {
    const storage = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage denied');
    });
    try {
      showWeek('2025-01-06', 'denied-read');
      expect(() => renderList()).not.toThrow();
      expect(mockAddToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Shopping list updated. Items needing more are unchecked.',
      });
    } finally {
      storage.mockRestore();
    }
  });

  it('acknowledges locally and clears the toast when writing notice acknowledgements is denied', () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage denied');
    });
    try {
      showWeek('2025-01-06', 'denied-write');
      renderList();
      expect(mockAddToast).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole('checkbox', { name: /tomato/i }));
      expect(mockRemoveToast).toHaveBeenCalledWith('toast-1');
      expect(screen.getByRole('checkbox', { name: /tomato/i })).toBeVisible();
    } finally {
      storage.mockRestore();
    }
  });

  it('does not fire a toast or mark a newer week acknowledged when the store weekOffset mismatches the prop', () => {
    sessionStorage.clear();
    useWeekStore.setState({
      weekOffset: 1,
      weekStartDate: '2025-01-13',
      groceryRefresh: {
        status: 'current',
        version: 'week-1',
        appliedVersion: 'week-1',
        resetSummaryVersion: 'reset-1',
      },
    });
    renderList();
    expect(mockAddToast).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('serving-grocery-summary:2025-01-13')).toBeNull();
  });

  it('waits for weekStartDate before announcing reset summary so it fires once instead of twice', () => {
    sessionStorage.clear();
    useWeekStore.setState({
      weekOffset: 0,
      weekStartDate: null,
      groceryRefresh: {
        status: 'current',
        version: 'week-0',
        appliedVersion: 'week-0',
        resetSummaryVersion: 'reset-0',
      },
    });
    renderList();
    expect(mockAddToast).not.toHaveBeenCalled();

    act(() => showWeek('2025-01-06', 'reset-0'));
    expect(mockAddToast).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem('serving-grocery-summary:2025-01-06')).toBe('reset-0');
  });
});

describe('serving refresh acknowledgement lifetime', () => {
  it.each(['week', 'value'] as const)(
    'does not roll an old recipe check failure into a newer %s',
    async (change) => {
      let fail!: (error: Error) => void;
      mockToggleGroceryItem.mockReturnValue(new Promise((_, reject) => (fail = reject)));
      renderList();
      fireEvent.click(screen.getByRole('checkbox', { name: /tomato/i }));
      if (change === 'week') useWeekStore.setState({ weekStartDate: '2025-01-13' });
      else seedChecks({ tomato: false });
      const calls = mockSetGroceryItemToggle.mock.calls.length;
      await act(async () => fail(new Error('old check failed')));
      expect(mockSetGroceryItemToggle).toHaveBeenCalledTimes(calls);
    }
  );
  it.each(['different week', 'newer same-week freshness'] as const)(
    'preserves %s after an old Retry reply',
    async (change) => {
      let resolve!: () => void;
      mockRefreshServings.mockReturnValue(
        new Promise<void>((done) => {
          resolve = done;
        })
      );
      useWeekStore.setState({
        schedule: [{ date: '2025-01-06', day: 'Monday', status: 0 }] as any,
        groceryRefresh: {
          status: 'failed',
          version: 'old',
          appliedVersion: 'older',
          resetSummaryVersion: 'old-summary',
        },
      });
      renderList();
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(mockRefreshServings).toHaveBeenCalledWith('2025-01-06');
      const newer = {
        status: 'current' as const,
        version: 'new',
        appliedVersion: 'new',
        resetSummaryVersion: 'new-summary',
      };
      act(() =>
        useWeekStore.setState({
          ...(change === 'different week'
            ? { schedule: [{ date: '2025-01-13', day: 'Monday', status: 0 }] as any }
            : {}),
          groceryRefresh: newer,
        })
      );
      await act(async () => resolve());
      expect(useWeekStore.getState().groceryRefresh).toEqual(newer);
    }
  );
});
