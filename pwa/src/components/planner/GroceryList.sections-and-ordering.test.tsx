import enCommon from '@/locales/en/common.json';
import enGrocery from '@/locales/en/grocery.json';
import frCommon from '@/locales/fr/common.json';
import frGrocery from '@/locales/fr/grocery.json';
import { scalarQuantity, fixtureGroceryId, fixtureGroceryChecks } from '@/testing/grocery-fixtures';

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

import { GroceryList } from './GroceryList';
import type { GroceryLineItemDto } from '@/lib/api/generated/models';
import { reclassifyIngredient } from '@/lib/api/ingredients';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';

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

function StoreBackedGroceryList({ weekOffset = 0 }: { weekOffset?: number }) {
  const items = useWeekStore((state) => state.groceryItems);
  return <GroceryList weekOffset={weekOffset} items={items} />;
}

function renderStoreBacked(items: GroceryLineItemDto[], weekOffset = 0) {
  useWeekStore.setState({ weekOffset, groceryItems: items });
  return render(<StoreBackedGroceryList weekOffset={weekOffset} />);
}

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

describe('GroceryList — checked item ordering', () => {
  const orderedNames = () =>
    screen.getAllByTestId('grocery-item-label').map((label) => label.textContent);
  const makeExtra = (id: string, name: string, checked: boolean) => ({
    id,
    lineageId: id,
    name,
    normalizedKey: name.toLowerCase(),
    grocerySection: 'Pantry' as const,
    checked,
    occurrenceWeekStartDate: '2025-01-06' as any,
    readOnly: false,
    source: 'extra',
    version: 1,
  });
  const pantryRows = () =>
    Array.from(document.querySelector('#aisle-items-pantry')!.children).map((row) => ({
      name:
        row.querySelector('[data-testid="grocery-extra-name"]')?.textContent ??
        row.querySelector('[data-testid="grocery-item-label"]')?.textContent,
      checked: row.querySelector('[role="checkbox"]')?.getAttribute('aria-checked'),
    }));

  it('orders mixed extra and recipe rows by check state without changing source order', () => {
    seedChecks({ Rice: false, Beans: true });
    render(
      <GroceryList
        weekOffset={0}
        items={[makeItem('Beans', 'Pantry'), makeItem('Rice', 'Pantry')]}
        extras={[
          makeExtra('extra-a', 'Coffee', true),
          makeExtra('extra-b', 'Coffee', false),
          makeExtra('extra-c', 'Tea', false),
          makeExtra('extra-d', 'Jam', true),
        ]}
      />
    );

    expect(pantryRows()).toEqual([
      { name: 'Coffee', checked: 'false' },
      { name: 'Tea', checked: 'false' },
      { name: 'Rice', checked: 'false' },
      { name: 'Coffee', checked: 'true' },
      { name: 'Jam', checked: 'true' },
      { name: 'Beans', checked: 'true' },
    ]);
    expect(within(screen.getByTestId('aisle-section-Pantry')).getByText('3/6 items')).toBeVisible();
  });

  it('moves one extra by identity on optimistic check, acknowledgement, and uncheck', async () => {
    let acknowledge!: (extra: ReturnType<typeof makeExtra>) => void;
    const pending = new Promise<ReturnType<typeof makeExtra>>((resolve) => {
      acknowledge = resolve;
    });
    const coffee = makeExtra('extra-a', 'Coffee', false);
    const tea = makeExtra('extra-b', 'Tea', false);
    useWeekStore.setState({ groceryExtras: [coffee, tea] });
    const View = () => (
      <GroceryList
        weekOffset={0}
        items={[makeItem('Rice', 'Pantry')]}
        extras={useWeekStore((state) => state.groceryExtras)}
      />
    );
    mockUpdateExtra.mockReturnValueOnce(pending);
    render(<View />);
    const coffeeRow = () => document.querySelector('[data-extra-id="extra-a"]')!;

    expect(pantryRows().map((row) => row.name)).toEqual(['Coffee', 'Tea', 'Rice']);
    fireEvent.click(within(coffeeRow() as HTMLElement).getByRole('checkbox'));
    expect(pantryRows().map((row) => row.name)).toEqual(['Tea', 'Rice', 'Coffee']);
    expect(coffeeRow().querySelector('[role="checkbox"]')).toHaveAttribute('aria-checked', 'true');
    await act(async () => acknowledge({ ...coffee, checked: true, version: 2 }));
    expect(pantryRows().map((row) => row.name)).toEqual(['Tea', 'Rice', 'Coffee']);

    mockUpdateExtra.mockResolvedValueOnce({ ...coffee, checked: false, version: 3 });
    fireEvent.click(within(coffeeRow() as HTMLElement).getByRole('checkbox'));
    expect(pantryRows().map((row) => row.name)).toEqual(['Coffee', 'Tea', 'Rice']);
    await waitFor(() => expect(mockUpdateExtra).toHaveBeenCalledTimes(2));
    expect(useWeekStore.getState().groceryExtras.map((extra) => extra.checked)).toEqual([
      false,
      false,
    ]);

    act(() =>
      useWeekStore.setState({ groceryExtras: [{ ...coffee, checked: true, version: 4 }, tea] })
    );
    expect(pantryRows().map((row) => row.name)).toEqual(['Tea', 'Rice', 'Coffee']);
  });

  it('restores an extra to its source-relative position after a rejected check', async () => {
    const coffee = makeExtra('extra-a', 'Coffee', false);
    const tea = makeExtra('extra-b', 'Tea', false);
    const sync = vi.fn().mockResolvedValue(undefined);
    useWeekStore.setState({ groceryExtras: [coffee, tea], sync });
    const View = () => (
      <GroceryList
        weekOffset={0}
        items={[makeItem('Rice', 'Pantry')]}
        extras={useWeekStore((state) => state.groceryExtras)}
      />
    );
    mockUpdateExtra.mockRejectedValueOnce(new Error('save failed'));
    render(<View />);

    fireEvent.click(
      within(document.querySelector('[data-extra-id="extra-a"]') as HTMLElement).getByRole(
        'checkbox'
      )
    );
    expect(pantryRows().map((row) => row.name)).toEqual(['Tea', 'Rice', 'Coffee']);
    await waitFor(() => expect(sync).toHaveBeenCalledOnce());
    expect(pantryRows().map((row) => row.name)).toEqual(['Coffee', 'Tea', 'Rice']);
    expect(screen.getAllByTestId('grocery-extra-row')).toHaveLength(2);
  });

  it('renders unchecked items before checked items while preserving order within each group', () => {
    seedChecks({ tomato: true, lettuce: false, carrot: true, cucumber: false });

    render(
      <GroceryList
        weekOffset={0}
        items={[
          makeItem('tomato', 'Produce'),
          makeItem('lettuce', 'Produce'),
          makeItem('carrot', 'Produce'),
          makeItem('cucumber', 'Produce'),
        ]}
      />
    );

    expect(orderedNames()).toEqual(['lettuce', 'cucumber', 'tomato', 'carrot']);
  });

  it('moves an item down when checked and back up when unchecked', async () => {
    seedChecks({ tomato: false, lettuce: false, carrot: true });
    const items = [
      makeItem('tomato', 'Produce'),
      makeItem('lettuce', 'Produce'),
      makeItem('carrot', 'Produce'),
    ];
    const { rerender } = render(<GroceryList weekOffset={0} items={items} />);

    fireEvent.click(
      screen
        .getAllByTestId('grocery-item-checkbox')
        .find((checkbox) => checkbox.getAttribute('data-item-name') === 'tomato')!
    );
    rerender(<GroceryList weekOffset={0} items={items} />);

    expect(orderedNames()).toEqual(['lettuce', 'tomato', 'carrot']);

    fireEvent.click(
      screen
        .getAllByTestId('grocery-item-checkbox')
        .find((checkbox) => checkbox.getAttribute('data-item-name') === 'tomato')!
    );
    rerender(<GroceryList weekOffset={0} items={items} />);

    expect(orderedNames()).toEqual(['tomato', 'lettuce', 'carrot']);
  });
});

describe('GroceryList — duplicate display names', () => {
  it('keeps duplicate rows rendered exactly once while toggling only the selected identity', async () => {
    const duplicateItems = [
      makeItem('Eau', 'Pantry', 'water-cup', { quantity: scalarQuantity(0.25), unitText: 'tasse' }),
      makeItem('Eau', 'Pantry', 'water-ml', { quantity: scalarQuantity(250), unitText: 'ml' }),
      makeItem('Eau', 'Pantry', 'water-litre', { quantity: scalarQuantity(0.25), unitText: 'L' }),
    ];
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(<GroceryList weekOffset={0} items={duplicateItems} />);

    const [firstDuplicateItem] = duplicateItems;
    expect(firstDuplicateItem).toBeDefined();
    if (!firstDuplicateItem) return;
    const rows = () => screen.getAllByTestId('grocery-item-checkbox');
    const labels = () => screen.getAllByTestId('grocery-item-label');
    const selected = () => {
      const match = rows().find(
        (row) => row.getAttribute('data-row-id') === firstDuplicateItem.rowId
      );
      if (!match) throw new Error('Expected selected duplicate row');
      return match;
    };

    expect(rows()).toHaveLength(3);
    expect(labels()).toHaveLength(3);
    expect(screen.getByText('0/3 items')).toBeInTheDocument();

    fireEvent.click(selected());
    rerender(<GroceryList weekOffset={0} items={duplicateItems} />);

    expect(rows()).toHaveLength(3);
    expect(labels()).toHaveLength(3);
    expect(screen.getByText('1/3 items')).toBeInTheDocument();
    expect(rows().filter((row) => row.getAttribute('aria-checked') === 'true')).toHaveLength(1);

    fireEvent.click(selected());
    rerender(<GroceryList weekOffset={0} items={duplicateItems} />);

    expect(rows()).toHaveLength(3);
    expect(labels()).toHaveLength(3);
    expect(screen.getByText('0/3 items')).toBeInTheDocument();
    expect(rows().every((row) => row.getAttribute('aria-checked') === 'false')).toBe(true);

    fireEvent.click(selected());
    rerender(<GroceryList weekOffset={0} items={duplicateItems} />);

    expect(rows()).toHaveLength(3);
    expect(labels()).toHaveLength(3);
    expect(screen.getByText('1/3 items')).toBeInTheDocument();
    expect(consoleError).not.toHaveBeenCalled();

    consoleError.mockRestore();
  });
});

describe('GroceryList — optimistic grocery state synchronization', () => {
  const items = [makeItem('Tomato', 'Produce'), makeItem('Lettuce', 'Produce')];
  const rowCount = () => screen.getAllByTestId('grocery-item-checkbox').length;

  it('preserves row cardinality and ordering after a successful optimistic toggle', async () => {
    seedChecks({ Tomato: false, Lettuce: false });
    const { rerender } = render(<GroceryList weekOffset={0} items={items} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /Tomato/ }));
    rerender(<GroceryList weekOffset={0} items={items} />);

    await waitFor(() =>
      expect(mockToggleGroceryItem).toHaveBeenCalledWith(
        0,
        expect.objectContaining({
          rowId: fixtureGroceryId('Tomato'),
          checked: true,
          expectedRowVersion: '1',
        }),
        '2025-01-06'
      )
    );
    expect(rowCount()).toBe(2);
    expect(screen.getAllByTestId('grocery-item-label').map((label) => label.textContent)).toEqual([
      'Lettuce',
      'Tomato',
    ]);
    expect(screen.getByText('1/2 items')).toBeInTheDocument();
  });

  it('rolls back a failed optimistic toggle without changing row cardinality', async () => {
    seedChecks({ Tomato: false, Lettuce: false });
    mockToggleGroceryItem.mockRejectedValueOnce(new Error('Network error'));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(<GroceryList weekOffset={0} items={items} />);

    fireEvent.click(screen.getByRole('checkbox', { name: /Tomato/ }));
    await waitFor(() => expect(mockGroceryState[fixtureGroceryId('Tomato')]).toBe(false));
    rerender(<GroceryList weekOffset={0} items={items} />);

    expect(rowCount()).toBe(2);
    expect(screen.getAllByTestId('grocery-item-label').map((label) => label.textContent)).toEqual([
      'Tomato',
      'Lettuce',
    ]);
    expect(screen.getByText('0/2 items')).toBeInTheDocument();
    expect(screen.getByTestId('grocery-item-error')).toBeInTheDocument();
    expect(screen.getByTestId('grocery-item-error')).toHaveTextContent(
      "Couldn't save · Tap to retry"
    );

    consoleError.mockRestore();
  });

  it('reconciles repeated remote states without changing duplicate-row cardinality', () => {
    const duplicateItems = [
      makeItem('Flour', 'Pantry', 'flour-grams', { quantity: scalarQuantity(200), unitText: 'g' }),
      makeItem('Flour', 'Pantry', 'flour-volume', {
        quantity: scalarQuantity(240),
        unitText: 'ml',
      }),
    ];
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(<GroceryList weekOffset={0} items={duplicateItems} />);

    act(() => {
      seedChecks(Object.fromEntries(duplicateItems.map((item) => [item.rowId!, true])));
    });
    rerender(<GroceryList weekOffset={0} items={duplicateItems} />);
    rerender(<GroceryList weekOffset={0} items={duplicateItems} />);

    expect(rowCount()).toBe(2);
    expect(screen.getByText('2/2 items')).toBeInTheDocument();
    expect(consoleError).not.toHaveBeenCalled();

    consoleError.mockRestore();
  });
});

describe('GroceryList — replacement and remount consistency', () => {
  it('renders the same duplicate rows after an equivalent replacement and remount', () => {
    const items = [
      makeItem('Eau', 'Pantry', 'water-cup', { quantity: scalarQuantity(0.25), unitText: 'tasse' }),
      makeItem('Eau', 'Pantry', 'water-ml', { quantity: scalarQuantity(250), unitText: 'ml' }),
    ];
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender, unmount } = render(<GroceryList weekOffset={0} items={items} />);

    rerender(<GroceryList weekOffset={0} items={items.map((item) => ({ ...item }))} />);
    expect(screen.getAllByTestId('grocery-item-checkbox')).toHaveLength(2);

    unmount();
    render(<GroceryList weekOffset={0} items={items.map((item) => ({ ...item }))} />);
    expect(screen.getAllByTestId('grocery-item-checkbox')).toHaveLength(2);
    expect(consoleError).not.toHaveBeenCalled();

    consoleError.mockRestore();
  });
});

describe('GroceryList — section completion UI', () => {
  it('shows percentage badge when section is not complete', () => {
    seedChecks({ tomato: true, lettuce: false });

    renderList();

    expect(screen.getByText('50%')).toBeTruthy();

    expect(screen.queryByTestId('section-complete-icon')).toBeNull();
  });

  it('shows percentage badge when no items are checked', () => {
    seedChecks({ tomato: false, lettuce: false });

    renderList();

    expect(screen.getByText('0%')).toBeTruthy();
    expect(screen.queryByTestId('section-complete-icon')).toBeNull();
  });

  it('shows checkmark icon when all items in a section are checked', () => {
    seedChecks({ tomato: true, lettuce: true });

    renderList();

    expect(screen.getByTestId('section-complete-icon')).toBeTruthy();

    expect(screen.queryByText('100%')).toBeNull();
  });

  it('applies sage green header background when section is complete', () => {
    seedChecks({ tomato: true, lettuce: true });

    renderList();

    const header = screen.getByTestId('aisle-header-complete');
    expect(header.className).toContain('bg-sage/20');
  });

  it('applies gradient header background when section is not complete', () => {
    seedChecks({ tomato: true, lettuce: false });

    renderList();

    const header = screen.getByTestId('aisle-header-incomplete');
    expect(header.className).toContain('bg-gradient-to-r');
  });

  it('does not show completion state when section has zero items', () => {
    seedChecks({});

    render(<GroceryList weekOffset={0} items={[]} />);

    expect(screen.queryByTestId('section-complete-icon')).toBeNull();
    expect(screen.queryByTestId('aisle-header-complete')).toBeNull();
  });
});

describe('GroceryList — collapsible sections', () => {
  it('collapses a section when its final ingredient is checked', () => {
    seedChecks({ tomato: true, lettuce: false });
    const { rerender } = renderList();
    const header = screen.getByRole('button', { name: /Produce/ });

    expect(header).toHaveAttribute('aria-expanded', 'true');

    seedChecks({ tomato: true, lettuce: true });
    rerender(<GroceryList weekOffset={0} items={ITEMS} />);

    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('lettuce')).not.toBeVisible();
  });

  it('re-expands a completed section when it becomes incomplete again', () => {
    seedChecks({ tomato: true, lettuce: true });
    const { rerender } = renderList();
    const header = screen.getByRole('button', { name: /Produce/ });

    expect(header).toHaveAttribute('aria-expanded', 'false');

    seedChecks({ tomato: true, lettuce: false });
    rerender(<GroceryList weekOffset={0} items={ITEMS} />);

    expect(header).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('lettuce')).toBeVisible();
  });

  it('keeps a manually expanded completed section open when another aisle changes', () => {
    const items = [
      makeItem('tomato', 'Produce'),
      makeItem('lettuce', 'Produce'),
      makeItem('rice', 'Pantry'),
    ];
    seedChecks({ tomato: true, lettuce: true, rice: false });
    const { rerender } = render(<GroceryList weekOffset={0} items={items} />);

    const produceHeader = within(screen.getByTestId('aisle-section-Produce')).getByRole('button', {
      name: /Produce/,
    });
    const pantryHeader = within(screen.getByTestId('aisle-section-Pantry')).getByRole('button', {
      name: /Pantry/,
    });

    expect(produceHeader).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(produceHeader);
    expect(produceHeader).toHaveAttribute('aria-expanded', 'true');

    seedChecks({ tomato: true, lettuce: true, rice: true });
    rerender(<GroceryList weekOffset={0} items={items} />);

    expect(produceHeader).toHaveAttribute('aria-expanded', 'true');
    expect(pantryHeader).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps a manually collapsed incomplete section closed when another aisle changes', () => {
    const items = [
      makeItem('tomato', 'Produce'),
      makeItem('lettuce', 'Produce'),
      makeItem('rice', 'Pantry'),
    ];
    seedChecks({ tomato: false, lettuce: false, rice: false });
    const { rerender } = render(<GroceryList weekOffset={0} items={items} />);

    const produceHeader = within(screen.getByTestId('aisle-section-Produce')).getByRole('button', {
      name: /Produce/,
    });
    const pantryHeader = within(screen.getByTestId('aisle-section-Pantry')).getByRole('button', {
      name: /Pantry/,
    });

    fireEvent.click(produceHeader);
    expect(produceHeader).toHaveAttribute('aria-expanded', 'false');

    seedChecks({ tomato: false, lettuce: false, rice: true });
    rerender(<GroceryList weekOffset={0} items={items} />);

    expect(produceHeader).toHaveAttribute('aria-expanded', 'false');
    expect(pantryHeader).toHaveAttribute('aria-expanded', 'false');
  });

  it('defaults completed sections to collapsed and re-collapses them when the app returns', () => {
    seedChecks({ tomato: true, lettuce: true });
    renderList();
    const header = screen.getByRole('button', { name: /Produce/ });

    expect(header).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(header);
    expect(header).toHaveAttribute('aria-expanded', 'true');

    fireEvent(document, new Event('visibilitychange'));

    expect(header).toHaveAttribute('aria-expanded', 'false');
  });

  it('starts expanded and toggles one section without affecting another', () => {
    render(
      <GroceryList
        weekOffset={0}
        items={[makeItem('tomato', 'Produce'), makeItem('rice', 'Pantry')]}
      />
    );

    const produceSection = screen.getByTestId('aisle-section-Produce');
    const pantrySection = screen.getByTestId('aisle-section-Pantry');
    const produceHeader = within(produceSection).getByRole('button', { name: /Produce/ });
    const pantryHeader = within(pantrySection).getByRole('button', { name: /Pantry/ });

    expect(produceHeader).toHaveAttribute('aria-expanded', 'true');
    expect(pantryHeader).toHaveAttribute('aria-expanded', 'true');
    expect(within(produceSection).getByText('tomato')).toBeInTheDocument();
    expect(within(pantrySection).getByText('rice')).toBeInTheDocument();

    fireEvent.click(produceHeader);

    expect(produceHeader).toHaveAttribute('aria-expanded', 'false');
    expect(within(produceSection).getByText('tomato')).not.toBeVisible();
    expect(pantryHeader).toHaveAttribute('aria-expanded', 'true');
    expect(within(pantrySection).getByText('rice')).toBeInTheDocument();

    fireEvent.click(produceHeader);

    expect(produceHeader).toHaveAttribute('aria-expanded', 'true');
    expect(within(produceSection).getByText('tomato')).toBeVisible();
  });
});

describe('GroceryList — section grouping from DTO', () => {
  it('groups items by section from the DTO, not by keyword matching', () => {
    render(<GroceryList weekOffset={0} items={[makeItem('xyzzy', 'Pantry', 'xyzzy')]} />);
    expect(screen.getByTestId('aisle-section-Pantry')).toBeInTheDocument();
    expect(screen.queryByTestId('aisle-section-Grocery')).not.toBeInTheDocument();
  });
});

describe('GroceryList — quantity hints', () => {
  it('shows the aggregated amount hint when quantity and unitText are present', () => {
    render(
      <GroceryList
        weekOffset={0}
        items={[
          makeItem('Potato', 'Produce', 'potato', {
            quantity: scalarQuantity(1500),
            unitText: 'g',
          }),
        ]}
      />
    );

    expect(screen.getByText('Potato')).toBeInTheDocument();
    expect(screen.getByTestId('grocery-item-quantity-hint')).toHaveTextContent('1500 g');
  });

  it('does not show the amount hint when quantity is missing', () => {
    render(
      <GroceryList
        weekOffset={0}
        items={[
          makeItem('Onion', 'Produce', 'onion', {
            quantity: null,
            unitText: 'piece',
          }),
        ]}
      />
    );

    expect(screen.getByText('Onion')).toBeInTheDocument();
    expect(screen.queryByText(/piece/)).not.toBeInTheDocument();
  });

  it.each([null, '', '   '])(
    'shows a trusted scalar without inventing a blank unit (%j)',
    (unitText) => {
      render(
        <GroceryList
          weekOffset={0}
          items={[
            makeItem('Milk', 'Pantry', 'milk', {
              quantity: scalarQuantity(2),
              unitText,
            }),
          ]}
        />
      );
      expect(screen.getByTestId('grocery-item-quantity-hint')).toHaveTextContent(/^\(2\)$/);
    }
  );

  it.each([
    { quantity: scalarQuantity(0), expected: '(0)' },
    { quantity: scalarQuantity(0.5), expected: '(0.5)' },
    {
      quantity: { kind: 'range', min: { n: '2', d: '1' }, max: { n: '3', d: '1' } },
      expected: '(2–3)',
    },
  ])('shows trusted unitless $expected', ({ quantity, expected }) => {
    render(
      <GroceryList
        weekOffset={0}
        items={[
          makeItem('Milk', 'Pantry', 'milk', {
            quantity,
            unitText: null,
          }),
        ]}
      />
    );
    expect(screen.getByTestId('grocery-item-quantity-hint').textContent).toBe(expected);
  });

  it('preserves unit-bearing precision and hides genuinely missing or unreadable amounts', () => {
    render(
      <GroceryList
        weekOffset={0}
        items={[
          makeItem('Milk', 'Pantry', 'milk', { quantity: scalarQuantity(1.23456), unitText: 'kg' }),
          makeItem('Onion', 'Produce', 'onion', { quantity: null, unitText: null }),
          makeItem('Rice', 'Pantry', 'rice', {
            quantity: { kind: 'scalar', value: { n: '1', d: '0' } },
            unitText: '',
          }),
        ]}
      />
    );
    expect(screen.getAllByTestId('grocery-item-quantity-hint')).toHaveLength(1);
    expect(screen.getByTestId('grocery-item-quantity-hint').textContent).toBe('(1.23 kg)');
  });

  it('renders imperial culinary quantities as reduced mixed fractions', () => {
    render(
      <GroceryList
        weekOffset={0}
        items={[
          makeItem('Flour', 'Pantry', 'flour', {
            quantity: { kind: 'scalar', value: { n: '4', d: '3' } },
            unitText: 'cup',
          }),
        ]}
      />
    );
    expect(screen.getByTestId('grocery-item-quantity-hint').textContent).toBe('(1 1/3 cup)');
  });
});

describe('GroceryList — reclassify affordance', () => {
  it('shows the section picker when the reclassify button is clicked', async () => {
    render(<GroceryList weekOffset={0} items={[makeItem('Tomato', 'Produce', 'tomato')]} />);
    const btn = screen.getByTestId('reclassify-btn');
    fireEvent.click(btn);
    expect(screen.getByTestId('section-picker')).toBeInTheDocument();
  });

  it('calls reclassifyIngredient with the selected section', async () => {
    vi.mocked(reclassifyIngredient).mockResolvedValue(undefined);
    render(<GroceryList weekOffset={0} items={[makeItem('Tomato', 'Produce', 'tomato')]} />);
    fireEvent.click(screen.getByTestId('reclassify-btn'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('section-option-Pantry'));
    });

    expect(reclassifyIngredient).toHaveBeenCalledWith('tomato', 'Pantry');
    expect(screen.queryByTestId('section-picker')).not.toBeInTheDocument();
  });

  it('shows reclassify error indicator when the API call fails', async () => {
    vi.mocked(reclassifyIngredient).mockRejectedValue(new Error('Network error'));
    render(<GroceryList weekOffset={0} items={[makeItem('Tomato', 'Produce', 'tomato')]} />);
    fireEvent.click(screen.getByTestId('reclassify-btn'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('section-option-Pantry'));
    });

    await screen.findByTestId('reclassify-error');
    expect(screen.getByTestId('section-picker')).toBeInTheDocument();
  });

  it('moves the item from its source aisle to its destination after PATCH succeeds', async () => {
    vi.mocked(reclassifyIngredient).mockResolvedValue(undefined);
    renderStoreBacked([makeItem('Tomato', 'Produce', 'tomato')]);

    fireEvent.click(screen.getByTestId('reclassify-btn'));
    await act(async () => fireEvent.click(screen.getByTestId('section-option-Pantry')));

    expect(screen.queryByTestId('aisle-section-Produce')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('aisle-section-Pantry')).getByText('Tomato')).toBeVisible();
  });

  it('does not move an item when PATCH fails and allows retry', async () => {
    vi.mocked(reclassifyIngredient).mockRejectedValue(new Error('Network error'));
    renderStoreBacked([makeItem('Tomato', 'Produce', 'tomato')]);

    fireEvent.click(screen.getByTestId('reclassify-btn'));
    await act(async () => fireEvent.click(screen.getByTestId('section-option-Pantry')));

    expect(within(screen.getByTestId('aisle-section-Produce')).getByText('Tomato')).toBeVisible();
    expect(screen.queryByTestId('aisle-section-Pantry')).not.toBeInTheDocument();
    expect(screen.getByTestId('section-picker')).toBeInTheDocument();
    expect(screen.getByTestId('section-option-Pantry')).not.toBeDisabled();
  });

  it('does not duplicate an item when its current section is selected', async () => {
    vi.mocked(reclassifyIngredient).mockResolvedValue(undefined);
    renderStoreBacked([makeItem('Tomato', 'Produce', 'tomato')]);

    fireEvent.click(screen.getByTestId('reclassify-btn'));
    await act(async () => fireEvent.click(screen.getByTestId('section-option-Produce')));

    expect(screen.getAllByText('Tomato')).toHaveLength(1);
    expect(useWeekStore.getState().groceryItems).toHaveLength(1);
  });

  it('preserves checked state when the item moves sections', async () => {
    seedChecks({ Tomato: true });
    vi.mocked(reclassifyIngredient).mockResolvedValue(undefined);
    renderStoreBacked([makeItem('Tomato', 'Produce', 'tomato')]);

    fireEvent.click(screen.getByTestId('reclassify-btn'));
    await act(async () => fireEvent.click(screen.getByTestId('section-option-Pantry')));

    expect(screen.getByTestId('grocery-item-checkbox')).toHaveAttribute('aria-checked', 'true');
  });

  it('moves only the selected duplicate-display-name line without cloning either row', async () => {
    vi.mocked(reclassifyIngredient).mockResolvedValue(undefined);
    renderStoreBacked([
      makeItem('Flour', 'Produce', 'flour-grams', { quantity: scalarQuantity(200), unitText: 'g' }),
      makeItem('Flour', 'Produce', 'flour-volume', {
        quantity: scalarQuantity(240),
        unitText: 'ml',
      }),
    ]);

    const [firstReclassifyBtn] = screen.getAllByTestId('reclassify-btn');
    expect(firstReclassifyBtn).toBeDefined();
    if (!firstReclassifyBtn) return;
    fireEvent.click(firstReclassifyBtn);
    await act(async () => fireEvent.click(screen.getByTestId('section-option-Pantry')));

    expect(useWeekStore.getState().groceryItems).toHaveLength(2);
    expect(within(screen.getByTestId('aisle-section-Produce')).getAllByText('Flour')).toHaveLength(
      1
    );
    expect(within(screen.getByTestId('aisle-section-Pantry')).getAllByText('Flour')).toHaveLength(
      1
    );
    expect(screen.getAllByTestId('grocery-item-checkbox')).toHaveLength(2);
  });

  it('prevents a second selection while the item PATCH is pending', async () => {
    let resolvePatch!: () => void;
    vi.mocked(reclassifyIngredient).mockImplementation(
      () => new Promise<void>((resolve) => (resolvePatch = resolve))
    );
    renderStoreBacked([makeItem('Tomato', 'Produce', 'tomato')]);

    fireEvent.click(screen.getByTestId('reclassify-btn'));
    fireEvent.click(screen.getByTestId('section-option-Pantry'));

    expect(screen.getByTestId('section-picker')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('section-option-Produce')).toBeDisabled();
    fireEvent.click(screen.getByTestId('section-option-Produce'));
    expect(reclassifyIngredient).toHaveBeenCalledTimes(1);

    await act(async () => resolvePatch());
  });

  it('ignores a successful response after navigation loads another week', async () => {
    let resolvePatch!: () => void;
    vi.mocked(reclassifyIngredient).mockImplementation(
      () => new Promise<void>((resolve) => (resolvePatch = resolve))
    );
    renderStoreBacked([makeItem('Tomato', 'Produce', 'tomato')]);

    fireEvent.click(screen.getByTestId('reclassify-btn'));
    fireEvent.click(screen.getByTestId('section-option-Pantry'));
    useWeekStore.setState({
      weekOffset: 1,
      groceryItems: [makeItem('Rice', 'Pantry', 'rice')],
    });
    await act(async () => resolvePatch());

    expect(useWeekStore.getState().groceryItems).toEqual([makeItem('Rice', 'Pantry', 'rice')]);
  });
});

describe('GroceryList — runtime aisle order', () => {
  it('renders aisle sections and section picker options in the store aisleOrder and loads on mount when unloaded', () => {
    const originalLoadAisleOrder = useFamilyStore.getState().loadAisleOrder;
    const loadAisleOrder = vi.fn().mockResolvedValue(['Pantry', 'Produce']);
    useFamilyStore.setState({
      aisleOrder: ['Pantry', 'Produce', 'Bakery'],
      aisleOrderLoaded: false,
      loadAisleOrder,
    });

    try {
      render(
        <GroceryList
          weekOffset={0}
          items={[makeItem('Tomato', 'Produce'), makeItem('Rice', 'Pantry')]}
        />
      );

      expect(loadAisleOrder).toHaveBeenCalledTimes(1);

      const renderedSections = Array.from(
        document.querySelectorAll('[data-testid^="aisle-section-"]')
      ).map((el) => el.getAttribute('data-testid'));
      expect(renderedSections).toEqual(['aisle-section-Pantry', 'aisle-section-Produce']);

      const [firstReclassifyBtn] = screen.getAllByTestId('reclassify-btn');
      expect(firstReclassifyBtn).toBeDefined();
      if (!firstReclassifyBtn) return;
      fireEvent.click(firstReclassifyBtn);
      const pickerOptions = Array.from(
        screen.getByTestId('section-picker').querySelectorAll('button')
      ).map((btn) => btn.getAttribute('data-testid'));
      expect(pickerOptions).toEqual([
        'section-option-Pantry',
        'section-option-Produce',
        'section-option-Bakery',
      ]);
    } finally {
      useFamilyStore.setState({ loadAisleOrder: originalLoadAisleOrder });
    }
  });
});

describe('GroceryList — conflict error rendering', () => {
  it('renders quantity_updated copy on demand_changed 409 and auto-clears on remote check update', async () => {
    const item = makeItem('Tomato', 'Produce', 'row-tomato', {
      demandIdentity: 'food:tomato',
      unitText: 'g',
      quantityComplete: true,
      quantity: scalarQuantity(200),
    });
    const updatedItem = {
      ...item,
      rowVersion: '2',
      quantity: scalarQuantity(400),
    };
    const epoch = useWeekStore.getState().groceryPresentationEpoch;
    useWeekStore.setState({
      weekStartDate: '2025-01-06',
      groceryVersionWeek: '2025-01-06',
      groceryListVersion: '1',
      groceryItems: [item],
      authoritativeGroceryChecks: { [item.rowId!]: false },
    });
    mockToggleGroceryItem.mockRejectedValueOnce({
      code: 'grocery_conflict',
      current: {
        weekStartDate: '2025-01-06',
        listVersion: '2',
        presentationVersion: '1',
        presentationEpoch: epoch,
        rowVersion: '2',
        rows: [updatedItem],
        checks: { [item.rowId!]: false },
      },
    });

    const View = () => <GroceryList weekOffset={0} items={useWeekStore((s) => s.groceryItems)} />;
    render(<View />);

    fireEvent.click(screen.getByTestId('grocery-item-checkbox'));

    await waitFor(() =>
      expect(screen.getByTestId('grocery-item-error')).toHaveAttribute(
        'data-error-kind',
        'quantity_updated'
      )
    );
    expect(screen.getByTestId('grocery-item-error')).toHaveTextContent('Updated · Tap to check');

    act(() => {
      useWeekStore.setState({
        authoritativeGroceryChecks: { [item.rowId!]: true },
      });
    });

    expect(screen.queryByTestId('grocery-item-error')).not.toBeInTheDocument();
  });
});
