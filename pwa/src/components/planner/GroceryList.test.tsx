import enCommon from '@/locales/en/common.json';
import enGrocery from '@/locales/en/grocery.json';
import frCommon from '@/locales/fr/common.json';
import frGrocery from '@/locales/fr/grocery.json';
import { fixtureGroceryId, fixtureGroceryChecks } from '@/testing/grocery-fixtures';
/**
 * Unit tests for GroceryList — section completion UI (task 7.5).
 *
 * Verifies:
 * - When all items in a section are checked, the header gets the sage green
 *   background class (bg-sage/20) and shows a CheckCircle2 icon.
 * - When not all items are checked, the header keeps the gradient background
 *   and shows the percentage badge.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react';
import { DateOnly } from '@microsoft/kiota-abstractions';

const {
  mockLocale,
  mockReadSchedule,
  mockGetSourceRecipe,
  mockRefreshServings,
  mockToggleGroceryItem,
  mockCreateExtra,
  mockSuggestExtras,
  mockUpdateExtra,
  mockDeleteExtra,
  mockAddToast,
  mockRemoveToast,
} = vi.hoisted(() => ({
  mockLocale: { value: 'en' as 'en' | 'fr' },
  mockReadSchedule: vi.fn(),
  mockGetSourceRecipe: vi.fn(),
  mockRefreshServings: vi.fn(),
  mockToggleGroceryItem: vi.fn(),
  mockCreateExtra: vi.fn(),
  mockSuggestExtras: vi.fn(),
  mockUpdateExtra: vi.fn(),
  mockDeleteExtra: vi.fn(),
  mockAddToast: vi.fn(),
  mockRemoveToast: vi.fn(),
}));

vi.mock('@/lib/api/planner', () => ({
  getSchedule: mockReadSchedule,
  normalizeScheduleRecipe: (recipe: unknown) => recipe ?? null,
}));
vi.mock('@/lib/api/recipes', () => ({ getRecipe: mockGetSourceRecipe }));

// ── Store mock ────────────────────────────────────────────────────────────────

let mockGroceryState: Record<string, boolean> = {};
const mockSetGroceryItemToggle = vi.fn((ingredientName: string, isToggled: boolean) => {
  mockGroceryState = fixtureGroceryChecks({ ...mockGroceryState, [ingredientName]: isToggled });
});

vi.mock('@/store/plannerStore', () => ({
  usePlannerStore: Object.assign(
    () => ({
      groceryState: mockGroceryState,
      setGroceryItemToggle: mockSetGroceryItemToggle,
      setGroceryState: vi.fn(),
    }),
    {
      getState: () => ({
        groceryState: mockGroceryState,
        setGroceryState: (value: Record<string, boolean>) => {
          mockGroceryState = value;
        },
      }),
    }
  ),
}));

// ── API mock ──────────────────────────────────────────────────────────────────

vi.mock('@/lib/api/supper-servings', () => ({ refreshSupperGroceries: mockRefreshServings }));

vi.mock('@/lib/api/schedule', () => ({
  useSchedule: () => ({
    toggleGroceryItem: mockToggleGroceryItem,
    updateGroceryState: vi.fn().mockResolvedValue({}),
  }),
}));

vi.mock('@/lib/api/ingredients', () => ({
  reclassifyIngredient: vi.fn(),
}));
vi.mock('@/lib/api/foods', () => ({ reclassifyFoodCategory: vi.fn() }));

vi.mock('@/lib/api/grocery-extras', () => ({
  createGroceryExtra: mockCreateExtra,
  suggestGroceryExtraNames: mockSuggestExtras,
  updateGroceryExtra: mockUpdateExtra,
  deleteGroceryExtra: mockDeleteExtra,
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: Object.assign(
    (
      selector: (state: {
        addToast: typeof mockAddToast;
        removeToast: typeof mockRemoveToast;
      }) => unknown
    ) => selector({ addToast: mockAddToast, removeToast: mockRemoveToast }),
    {
      getState: () => ({ addToast: mockAddToast, removeToast: mockRemoveToast }),
    }
  ),
}));

// ── Framer Motion mock ────────────────────────────────────────────────────────

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
    button: ({ children, onClick, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button onClick={onClick} {...props}>
        {children}
      </button>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ── Locales mock ──────────────────────────────────────────────────────────────

vi.mock('@/locales', () => {
  const resolveLocaleKey = (key: string) => {
    const dict: unknown =
      mockLocale.value === 'fr' ? { ...frCommon, ...frGrocery } : { ...enCommon, ...enGrocery };
    const hit = key
      .split('.')
      .reduce<unknown>(
        (acc, part) =>
          acc != null && typeof acc === 'object'
            ? (acc as Record<string, unknown>)[part]
            : undefined,
        dict
      );
    return typeof hit === 'string' ? hit : undefined;
  };
  return {
    getLocale: () => mockLocale.value,
    setLocale: vi.fn(),
    t: (key: string, fallback: string) => resolveLocaleKey(key) ?? fallback,
    tWithVars: (key: string, fallback: string, vars: Record<string, string | number>) =>
      Object.entries(vars).reduce(
        (result, [name, value]) => result.replace(`{{${name}}}`, String(value)),
        resolveLocaleKey(key) ?? fallback
      ),
  };
});

// ── Import component AFTER mocks ──────────────────────────────────────────────

import { GroceryList } from './GroceryList';
import type { GroceryExtraDto, GroceryLineItemDto } from '@/lib/api/generated/models';
import { reclassifyIngredient } from '@/lib/api/ingredients';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeItem(
  displayName: string,
  section: string,
  normalizedKey?: string,
  overrides?: Partial<GroceryLineItemDto>
): GroceryLineItemDto {
  return {
    rowId: fixtureGroceryId(normalizedKey ?? displayName),
    rowVersion: '1',
    weekStartDate: DateOnly.parse('2025-01-06'),
    source: 'recipe',
    demandIdentity: `fixture:${normalizedKey ?? displayName}`,
    displayName,
    normalizedKey: normalizedKey ?? displayName.toLowerCase().replace(/\s+/g, '_'),
    section,
    quantity: null,
    unitText: null,
    recipeIds: [],
    additionalData: {},
    ...overrides,
  };
}

const ITEMS = [makeItem('tomato', 'Produce'), makeItem('lettuce', 'Produce')];
function seedChecks(values: Record<string, boolean>) {
  mockGroceryState = fixtureGroceryChecks(values);
  useWeekStore.setState({
    groceryListVersion: '1',
    groceryVersionWeek: '2025-01-06',
    authoritativeGroceryChecks: mockGroceryState,
  });
}

function renderList() {
  return render(<GroceryList weekOffset={0} items={ITEMS} />);
}

// Group 1 contract regression: IDs are deliberately unrelated to all labels.
const WATER_ROWS = ['g', 'ml', 'bottle'].map((unitText, index) =>
  Object.assign(makeItem('Water', 'Produce', 'water', { unitText, quantity: null }), {
    rowId: `04000000-0000-4000-8000-00000000000${index + 1}`,
    rowVersion: '1',
    weekStartDate: DateOnly.parse('2025-01-06'),
    source: 'recipe',
  })
);
const WATER_EXTRA: GroceryExtraDto = {
  id: '04000000-0000-4000-8000-000000000004',
  lineageId: '04000000-0000-4000-8000-000000000005',
  occurrenceWeekStartDate: DateOnly.parse('2025-01-06'),
  name: 'Water',
  normalizedKey: 'water',
  grocerySection: 'Produce',
  checked: false,
  version: 1,
  source: 'extra',
  readOnly: false,
};

describe('independent grocery row contract (C26 / bounded C31)', () => {
  it('reads one checked water identity without sharing it with the other water buckets', () => {
    const firstWaterRow = WATER_ROWS[0];
    expect(firstWaterRow).toBeDefined();
    if (!firstWaterRow) return;
    seedChecks({ [firstWaterRow.rowId]: true });
    render(<GroceryList weekOffset={0} items={WATER_ROWS} extras={[WATER_EXTRA]} />);

    const controls = screen.getAllByTestId('grocery-item-checkbox');
    expect(controls).toHaveLength(3);
    expect(screen.getAllByRole('checkbox', { name: /Water/ })).toHaveLength(4);
    expect(
      controls.filter((control) => control.getAttribute('aria-checked') === 'true')
    ).toHaveLength(1);
  });

  it('writes the selected opaque identity instead of its shared display label', async () => {
    const secondWaterRow = WATER_ROWS[1];
    expect(secondWaterRow).toBeDefined();
    if (!secondWaterRow) return;
    render(<GroceryList weekOffset={0} items={WATER_ROWS} />);
    const secondCheckbox = screen.getAllByTestId('grocery-item-checkbox')[1];
    expect(secondCheckbox).toBeDefined();
    if (!secondCheckbox) return;
    await act(async () => fireEvent.click(secondCheckbox));

    expect(mockSetGroceryItemToggle).toHaveBeenCalledWith(secondWaterRow.rowId, true);
    expect(mockGroceryState).toEqual({ [secondWaterRow.rowId]: true });
  });
});

// ── Tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  useFamilyStore.setState({
    aisleOrder: ['Produce', 'Pantry'],
    aisleOrderLoaded: true,
  });
  mockReadSchedule.mockReset();
  mockGetSourceRecipe.mockReset().mockRejectedValue(new Error('Recipe unavailable'));
  useWeekStore.setState({ schedule: [] });
  mockRefreshServings.mockReset();
  useWeekStore.setState({ groceryRefresh: undefined });
  seedChecks({});
  mockSetGroceryItemToggle.mockClear();
  mockToggleGroceryItem.mockReset();
  mockToggleGroceryItem.mockImplementation(async (_offset, request) => {
    const current = useWeekStore.getState();
    const version = String(BigInt(request.expectedRowVersion) + 1n);
    const rows = current.groceryItems.some((row) => row.rowId === request.rowId)
      ? current.groceryItems
      : [
          {
            rowId: request.rowId,
            rowVersion: request.expectedRowVersion,
            weekStartDate: request.weekStartDate,
            displayName: 'Fixture row',
            normalizedKey: 'fixture',
            source: 'recipe',
            demandIdentity: 'fixture',
            section: 'Produce',
            recipeIds: [],
            quantity: null,
          },
        ];
    return {
      updatedAt: new Date(),
      weekStartDate: request.weekStartDate,
      listVersion: String(BigInt(current.groceryListVersion ?? '1') + 1n),
      rowId: request.rowId,
      rowVersion: version,
      checked: request.checked,
      checks: { additionalData: { ...mockGroceryState, [request.rowId]: request.checked } },
      rows: rows.map((row) =>
        row.rowId === request.rowId ? { ...row, rowVersion: version } : row
      ),
    };
  });
  vi.mocked(reclassifyIngredient).mockReset();
  useWeekStore.setState({ weekOffset: 0, groceryItems: [] });
  useWeekStore.setState({
    weekStartDate: '2025-01-06',
    calendar: {
      timeZone: 'UTC',
      today: '2025-01-06',
      capturedAtUtc: '2025-01-06T12:00:00Z',
      currentWeekStartDate: '2025-01-06',
      referenceWeekStartDate: '2025-01-06',
      nextDayAtUtc: '2025-01-07T00:00:00Z',
    },
    groceryExtras: [],
    pendingGroceryExtraIds: new Set(),
  });
  mockCreateExtra.mockReset();
  mockSuggestExtras.mockReset();
  mockUpdateExtra.mockReset();
  mockDeleteExtra.mockReset();
  mockAddToast.mockReset();
  let toastSeq = 0;
  mockAddToast.mockImplementation(() => `toast-${++toastSeq}`);
  mockRemoveToast.mockReset();
  mockLocale.value = 'en';
});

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

describe('GroceryList — everyday extras', () => {
  const extra = {
    id: '11111111-1111-4111-8111-111111111111',
    lineageId: '11111111-1111-4111-8111-111111111111',
    name: 'Coffee',
    normalizedKey: 'coffee',
    grocerySection: 'Pantry' as any,
    checked: false,
    occurrenceWeekStartDate: '2025-01-06' as any,
    readOnly: false,
    source: 'extra',
    version: 1,
  };

  it('shows the composer only for the current week and suggestions fill without submitting', async () => {
    vi.useFakeTimers();
    mockSuggestExtras.mockResolvedValue(['Coffee beans']);
    const { rerender } = render(<GroceryList weekOffset={0} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox', { name: 'Add an extra' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'co' } });
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByRole('status')).toHaveTextContent('1 suggestion available');
    fireEvent.click(screen.getByRole('option').querySelector('button')!);
    expect(input).toHaveValue('Coffee beans');
    expect(mockCreateExtra).not.toHaveBeenCalled();
    useWeekStore.setState({ weekStartDate: '2025-01-13' });
    rerender(<GroceryList weekOffset={1} items={[]} extras={[]} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('uses absolute Monday rather than offset and supports active-option keyboard selection', async () => {
    vi.useFakeTimers();
    mockSuggestExtras.mockResolvedValue(['Coffee beans', 'Coffee filters']);
    render(<GroceryList weekOffset={7} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox', { name: 'Add an extra' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'co' } });
    await act(async () => vi.advanceTimersByTimeAsync(200));
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveAttribute('aria-activedescendant', 'grocery-extra-option-0');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('Coffee beans');
    expect(mockCreateExtra).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('uses mobile-keyboard replacement text for the household-history lookup', async () => {
    vi.useFakeTimers();
    mockSuggestExtras.mockResolvedValue(['Coffee beans']);
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox', { name: 'Add an extra' });
    fireEvent.focus(input);
    fireEvent.input(input, {
      target: { value: 'coffee' },
      inputType: 'insertReplacementText',
      data: 'coffee',
    });

    await act(async () => vi.advanceTimersByTimeAsync(200));

    expect(mockSuggestExtras).toHaveBeenCalledWith('coffee');
    expect(screen.getByRole('option')).toHaveTextContent('Coffee beans');
    vi.useRealTimers();
  });

  it('announces the server-selected section after a successful add', async () => {
    mockCreateExtra.mockImplementation(async (_name, weekStartDate, clientId) => ({
      ...extra,
      id: clientId,
      occurrenceWeekStartDate: weekStartDate,
    }));
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() =>
      expect(mockAddToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Saved to Pantry',
      })
    );
  });

  it('localizes the section name in the Saved to {{section}} toast across EN and FR', async () => {
    mockLocale.value = 'fr';
    mockCreateExtra
      .mockImplementationOnce(async (_name, weekStartDate, clientId) => ({
        ...extra,
        id: clientId,
        grocerySection: 'Pantry',
        occurrenceWeekStartDate: weekStartDate,
      }))
      .mockImplementationOnce(async (name, weekStartDate, clientId) => ({
        ...extra,
        id: clientId,
        name,
        normalizedKey: name.toLowerCase(),
        grocerySection: 'Produce',
        occurrenceWeekStartDate: weekStartDate,
      }));
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(mockAddToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Enregistré dans Épicerie',
      })
    );

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Apples' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(mockAddToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Enregistré dans Fruits et légumes',
      })
    );
  });

  it('uses an icon-only Add action with an accessible name and a stable touch target', () => {
    render(<GroceryList weekOffset={0} items={[]} />);
    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toHaveTextContent('');
    expect(add.querySelector('svg')).toBeInTheDocument();
    expect(add).toHaveClass('h-12', 'w-12', 'shrink-0');
  });

  it('keeps the composer focused when the Add button is pressed', () => {
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox', { name: 'Add an extra' });
    const add = screen.getByRole('button', { name: 'Add' });
    input.focus();
    expect(input).toHaveFocus();

    expect(fireEvent.pointerDown(add)).toBe(false);
    expect(input).toHaveFocus();
  });

  it('queries only while the eligible composer is focused and cancels on focus exit', async () => {
    vi.useFakeTimers();
    mockSuggestExtras.mockResolvedValue(['Coffee beans']);
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox', { name: 'Add an extra' });

    fireEvent.change(input, { target: { value: 'co' } });
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(mockSuggestExtras).not.toHaveBeenCalled();

    fireEvent.focus(input);
    fireEvent.blur(input, { relatedTarget: null });
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(mockSuggestExtras).not.toHaveBeenCalled();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('ignores a stale suggestion response and preserves free text when lookup fails', async () => {
    vi.useFakeTimers();
    let resolveFirst!: (names: string[]) => void;
    let resolveSecond!: (names: string[]) => void;
    mockSuggestExtras
      .mockImplementationOnce(() => new Promise<string[]>((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(() => new Promise<string[]>((resolve) => (resolveSecond = resolve)))
      .mockRejectedValueOnce(new Error('lookup unavailable'));
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox', { name: 'Add an extra' });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'co' } });
    await act(async () => vi.advanceTimersByTimeAsync(200));
    fireEvent.change(input, { target: { value: 'cof' } });
    await act(async () => vi.advanceTimersByTimeAsync(200));
    await act(async () => resolveSecond(['Coffee filters']));
    expect(screen.getByRole('option')).toHaveTextContent('Coffee filters');
    await act(async () => resolveFirst(['Cocoa']));
    expect(screen.getByRole('option')).toHaveTextContent('Coffee filters');

    fireEvent.change(input, { target: { value: 'tea' } });
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(input).toHaveValue('tea');
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  it('reuses its idempotency UUID after an uncertain create outcome', async () => {
    mockCreateExtra.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(extra);
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mockCreateExtra).toHaveBeenCalledTimes(2));
    expect(mockCreateExtra.mock.calls[1]?.[2]).toBe(mockCreateExtra.mock.calls[0]?.[2]);
  });

  it('offers a new explicit submission after authoritative absence of an earlier accepted create', async () => {
    const sync = vi.fn().mockResolvedValue(undefined);
    useWeekStore.setState({ sync });
    mockCreateExtra.mockRejectedValueOnce(
      Object.assign(new Error('Removed elsewhere'), { absent: true })
    );
    mockCreateExtra.mockImplementationOnce(async (_name, week, id) => ({
      ...extra,
      id,
      occurrenceWeekStartDate: week,
    }));
    render(<GroceryList weekOffset={0} items={[]} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mockCreateExtra).toHaveBeenCalledTimes(2));
    expect(mockCreateExtra.mock.calls[1]?.[2]).not.toBe(mockCreateExtra.mock.calls[0]?.[2]);
  });

  it('rejects a create response with the wrong identity and rereads authoritatively', async () => {
    const sync = vi.fn().mockResolvedValue(undefined);
    useWeekStore.setState({ sync });
    mockCreateExtra.mockImplementationOnce(async (_name, weekStartDate) => ({
      ...extra,
      id: '22222222-2222-4222-8222-222222222222',
      occurrenceWeekStartDate: weekStartDate,
    }));
    render(<GroceryList weekOffset={0} items={[]} extras={[]} />);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));

    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
    expect(screen.getByRole('combobox')).toHaveValue('Coffee');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not add this extra');
    expect(useWeekStore.getState().groceryExtras).toEqual([]);
  });

  it('adds explicitly and keeps duplicate extras distinct from recipe rows', async () => {
    mockCreateExtra.mockResolvedValue(extra);
    render(
      <GroceryList
        weekOffset={0}
        items={[makeItem('Coffee', 'Pantry')]}
        extras={[extra, { ...extra, id: '22222222-2222-4222-8222-222222222222' }]}
      />
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mockCreateExtra).toHaveBeenCalled());
    expect(screen.getAllByTestId('grocery-extra-row')).toHaveLength(2);
    expect(screen.getByTestId('grocery-item-label')).toHaveTextContent('Coffee');
  });

  it('renders historical extras without mutation controls', () => {
    render(
      <GroceryList
        weekOffset={-1}
        items={[]}
        extras={[{ ...extra, readOnly: true, checked: true }]}
      />
    );
    expect(screen.getByText('Bought')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit Coffee/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId('grocery-extra-checkbox')).not.toBeInTheDocument();
  });

  it('checks an occurrence by identity and retains its noninteractive Extra label', async () => {
    mockUpdateExtra.mockResolvedValue({ ...extra, checked: true, version: 2 });
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);
    fireEvent.click(screen.getByTestId('grocery-extra-checkbox'));
    await waitFor(() => expect(mockUpdateExtra).toHaveBeenCalledWith(extra, { checked: true }));
    expect(screen.getByText('Extra').tagName).toBe('SPAN');
  });

  it('uses icon-only save and delete actions without a cancel action while renaming', () => {
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Coffee' }));

    const save = screen.getByRole('button', { name: 'Save' });
    const remove = screen.getByRole('button', { name: 'Delete' });
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(save).toHaveTextContent('');
    expect(remove).toHaveTextContent('');
    expect(save.querySelector('svg')).toBeInTheDocument();
    expect(remove.querySelector('svg')).toBeInTheDocument();
    expect(save).toHaveClass('h-11', 'w-11');
    expect(remove).toHaveClass('h-11', 'w-11');
  });

  it.each(['check', 'delete'] as const)(
    'optimistically applies %s and restores the row after an uncertain failure',
    async (operation) => {
      let fail!: (error: Error) => void;
      const pending = new Promise((_, reject) => {
        fail = reject;
      });
      const sync = vi.fn().mockResolvedValue(undefined);
      useWeekStore.setState({ groceryExtras: [extra], sync });
      const View = () => (
        <GroceryList
          weekOffset={0}
          items={[]}
          extras={useWeekStore((state) => state.groceryExtras)}
        />
      );
      mockUpdateExtra.mockReturnValue(pending);
      mockDeleteExtra.mockReturnValue(pending);
      render(<View />);
      if (operation === 'check') {
        fireEvent.click(screen.getByTestId('grocery-extra-checkbox'));
        expect(screen.getByTestId('grocery-extra-checkbox')).toHaveAttribute(
          'aria-checked',
          'true'
        );
      } else {
        fireEvent.click(screen.getByRole('button', { name: 'Edit Coffee' }));
        fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
        expect(screen.queryByTestId('grocery-extra-row')).not.toBeInTheDocument();
      }
      await act(async () => fail(new Error('response lost')));
      expect(screen.getByTestId('grocery-extra-row')).toBeInTheDocument();
      expect(useWeekStore.getState().groceryExtras[0]?.checked).toBe(false);
      expect(sync).toHaveBeenCalledOnce();
      expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
    }
  );

  it('rejects blank rename and retains the authoritative name on a failed save', async () => {
    const sync = vi.fn().mockResolvedValue(undefined);
    useWeekStore.setState({ groceryExtras: [extra], sync });
    mockUpdateExtra.mockRejectedValue(new Error('save failed'));
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Coffee' }));
    const input = screen.getByRole('textbox', { name: 'Extra name' });
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'Changed coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
    expect(useWeekStore.getState().groceryExtras[0]?.name).toBe('Coffee');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  });

  it('keeps existing rows usable and announces a pending icon-only add', async () => {
    let finish!: (value: typeof extra) => void;
    mockCreateExtra.mockImplementation(
      (_name, week, id) =>
        new Promise((resolve) => {
          finish = () => resolve({ ...extra, id, occurrenceWeekStartDate: week });
        })
    );
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Coffee' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('button', { name: 'Adding…' })).toBeDisabled();
    expect(screen.getByText('Adding…')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('grocery-extra-checkbox')).not.toBeDisabled();
    await act(async () => finish(extra));
    expect(screen.getByRole('combobox')).toHaveValue('');
  });

  it('keeps the authoritative category while an extra category save is pending', async () => {
    let finish!: (value: typeof extra) => void;
    mockUpdateExtra.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    useWeekStore.setState({ groceryExtras: [extra] });
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);
    fireEvent.click(screen.getByRole('button', { name: /Change section.*Coffee/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Produce' }));
    expect(useWeekStore.getState().groceryExtras[0]?.grocerySection).toBe(extra.grocerySection);
    await act(async () => finish({ ...extra, grocerySection: 'Produce', version: 2 }));
    expect(useWeekStore.getState().groceryExtras[0]?.grocerySection).toBe('Produce');
  });

  it('clears the pending guard before an uncertain mutation rereads authoritative state', async () => {
    mockUpdateExtra.mockRejectedValueOnce(new Error('response lost'));
    const sync = vi.fn().mockImplementation(async () => {
      expect(useWeekStore.getState().pendingGroceryExtraIds.has(extra.id)).toBe(false);
    });
    useWeekStore.setState({ sync });
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);

    fireEvent.click(screen.getByTestId('grocery-extra-checkbox'));

    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
  });

  it('clears the pending guard before an uncertain delete rereads authoritative state', async () => {
    mockDeleteExtra.mockRejectedValueOnce(new Error('response lost'));
    const sync = vi.fn().mockImplementation(async () => {
      expect(useWeekStore.getState().pendingGroceryExtraIds.has(extra.id)).toBe(false);
    });
    useWeekStore.setState({ sync, groceryExtras: [extra] });
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Coffee' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
  });

  it('reconciles a current occurrence after navigation to its eligible next-week projection', async () => {
    let resolveUpdate!: (value: typeof extra) => void;
    mockUpdateExtra.mockImplementationOnce(
      () => new Promise<typeof extra>((resolve) => (resolveUpdate = resolve))
    );
    useWeekStore.setState({ groceryExtras: [extra] });
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);

    fireEvent.click(screen.getByTestId('grocery-extra-checkbox'));
    act(() => useWeekStore.setState({ weekOffset: 1, weekStartDate: '2025-01-13' }));
    await act(async () => resolveUpdate({ ...extra, checked: true, version: 2 }));

    expect(useWeekStore.getState().groceryExtras).toEqual([]);
  });

  it('rejects a mutation response for a different occurrence and refreshes authoritatively', async () => {
    const sync = vi.fn().mockResolvedValue(undefined);
    useWeekStore.setState({ sync, groceryExtras: [extra] });
    mockUpdateExtra.mockResolvedValueOnce({
      ...extra,
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Wrong occurrence',
      version: 2,
    });
    render(<GroceryList weekOffset={0} items={[]} extras={[extra]} />);

    fireEvent.click(screen.getByTestId('grocery-extra-checkbox'));

    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
    expect(useWeekStore.getState().groceryExtras).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: 'Wrong occurrence' })])
    );
  });

  it('combines recipe rows and extras in one aisle with one shared count', () => {
    render(<GroceryList weekOffset={0} items={[makeItem('Coffee', 'Pantry')]} extras={[extra]} />);

    expect(screen.getAllByTestId('aisle-section-Pantry')).toHaveLength(1);
    expect(within(screen.getByTestId('aisle-section-Pantry')).getByText('0/2 items')).toBeVisible();
    expect(
      within(screen.getByTestId('aisle-section-Pantry')).getByTestId('grocery-extra-row')
    ).toBeVisible();
    expect(
      within(screen.getByTestId('aisle-section-Pantry')).getByTestId('grocery-item-label')
    ).toHaveTextContent('Coffee');
  });

  it('counts a checked extra toward aisle completion and initial collapse', () => {
    render(<GroceryList weekOffset={0} items={[]} extras={[{ ...extra, checked: true }]} />);

    const section = screen.getByTestId('aisle-section-Pantry');
    expect(within(section).getByTestId('aisle-header-complete')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(within(section).getByText('1/1 items')).toBeVisible();
    expect(within(section).getByTestId('grocery-extra-row')).not.toBeVisible();
  });
});
