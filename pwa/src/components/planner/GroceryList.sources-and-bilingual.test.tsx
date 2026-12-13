import enCommon from '@/locales/en/common.json';
import enGrocery from '@/locales/en/grocery.json';
import frCommon from '@/locales/fr/common.json';
import frGrocery from '@/locales/fr/grocery.json';
import { scalarQuantity, fixtureGroceryId, fixtureGroceryChecks } from '@/testing/grocery-fixtures';
import { mealPlan } from '@/lib/planner/supperPlan';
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
    shareLocaleWithServer: vi.fn(),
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
import type { GroceryLineItemDto } from '@/lib/api/generated/models';
import { reclassifyIngredient } from '@/lib/api/ingredients';
import { reclassifyFoodCategory } from '@/lib/api/foods';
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

function StoreBackedGroceryList({ weekOffset = 0 }: { weekOffset?: number }) {
  const items = useWeekStore((state) => state.groceryItems);
  return <GroceryList weekOffset={weekOffset} items={items} />;
}

function renderStoreBacked(items: GroceryLineItemDto[], weekOffset = 0) {
  useWeekStore.setState({ weekOffset, groceryItems: items });
  return render(<StoreBackedGroceryList weekOffset={weekOffset} />);
}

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

describe('authoritative grocery entry freshness', () => {
  it.each(['updating', 'failed'] as const)(
    'reads persisted %s state when groceries open',
    async (status) => {
      const current = useWeekStore.getState();
      mockReadSchedule.mockResolvedValue({
        calendar: current.calendar,
        weekStartDate: current.weekStartDate,
        weekOffset: 0,
        status: 0,
        days: [],
        groceryItems: ITEMS,
        groceryState: {},
        groceryListVersion: '2',
        groceryRefresh: { status, version: 'remote' },
      });
      renderList();
      await waitFor(() => expect(mockReadSchedule).toHaveBeenCalledWith(0, '2025-01-06'));
      if (status === 'updating')
        expect(screen.getByTestId('grocery-portions-updating')).toBeInTheDocument();
      else expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    }
  );
});

describe('honest quantity completeness', () => {
  it('identifies a known subtotal and unresolved row without warning for to-taste content', () => {
    const partial = {
      ...makeItem('pasta', 'Pantry'),
      quantity: scalarQuantity(400),
      unitText: 'g',
      quantityComplete: false,
    };
    const unresolved = { ...makeItem('sauce', 'Pantry'), quantityComplete: false };
    const toTaste = { ...makeItem('salt to taste', 'Pantry'), quantityComplete: true };
    render(<GroceryList weekOffset={0} items={[partial, unresolved, toTaste]} />);
    expect(screen.getByText(/400 g known/i)).toBeVisible();
    expect(screen.queryByText(/Review amounts/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('grocery-amount-review')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('grocery-item-quantity-hint')).toHaveLength(1);
    expect(screen.getByText('salt to taste').parentElement).not.toHaveTextContent(/Review amounts/);
  });
});

it('offers affected recipe review outside the shopping checkbox', async () => {
  render(
    <GroceryList
      weekOffset={0}
      items={[
        {
          ...makeItem('pasta', 'Pantry'),
          quantityComplete: false,
          recipeIds: ['660e8400-e29b-41d4-a716-446655440013'] as any,
        },
      ]}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
  expect(await screen.findByRole('link', { name: 'Recipe title unavailable' })).toHaveAttribute(
    'href',
    '/recipes?open=660e8400-e29b-41d4-a716-446655440013&reviewAmounts=true&sourceGroceryWeekOffset=0&sourceGroceryReferenceWeekStartDate=2025-01-06'
  );
  expect(mockToggleGroceryItem).not.toHaveBeenCalled();
});

describe('prior checked amount review', () => {
  it('keeps a complete current total truthful while reviewing an unknown prior check', async () => {
    const item = {
      ...makeItem('pasta', 'Pantry'),
      quantity: scalarQuantity(600),
      unitText: 'g',
      recipeIds: ['11111111-1111-4111-8111-111111111111'],
      quantityComplete: true,
      checkReviewReason: 'prior_amount_unknown',
    } as any;
    renderStoreBacked([
      item,
      {
        ...item,
        rowId: fixtureGroceryId('tomato'),
        displayName: 'tomato',
        normalizedKey: 'tomato',
      },
    ]);
    expect(screen.getAllByTestId('grocery-item-quantity-hint')[0]).toHaveTextContent('600');
    expect(screen.queryByTestId('grocery-check-review')).not.toBeInTheDocument();
    expect(screen.queryByTestId('grocery-amount-review')).not.toBeInTheDocument();
    expect(screen.queryByText(/600.*known/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('grocery-portions-summary')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    expect(await screen.findByRole('link', { name: 'Recipe title unavailable' })).toBeVisible();
  });
});

describe('recipe source titles', () => {
  const id = '660e8400-e29b-41d4-a716-446655440013';
  const sourceItem = (name = 'pasta') => ({
    ...makeItem(name, 'Pantry'),
    quantity: scalarQuantity(400),
    unitText: 'g',
    quantityComplete: true,
    recipeIds: [id, id] as any,
  });
  it('discloses loaded Planner titles without another recipe GET or a shopping mutation', () => {
    useWeekStore.setState({
      schedule: [{ date: '2025-01-08', plan: mealPlan({ id, name: 'Family pasta' }) }] as any,
    });
    render(<GroceryList weekOffset={0} items={[sourceItem()]} />);
    const control = screen.getByRole('button', { name: 'Source recipes for pasta' });
    expect(control).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(control);
    expect(screen.getAllByRole('link', { name: 'Family pasta' })).toHaveLength(1);
    expect(
      within(screen.getByTestId('grocery-recipe-sources-region')).getAllByRole('listitem')
    ).toHaveLength(1);
    expect(control).toHaveAttribute('aria-expanded', 'true');
    expect(mockGetSourceRecipe).not.toHaveBeenCalled();
    expect(mockToggleGroceryItem).not.toHaveBeenCalled();
  });
  it('deduplicates a missing lunch-only source across open ingredient rows', async () => {
    let finish!: (value: unknown) => void;
    mockGetSourceRecipe.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    render(<GroceryList weekOffset={0} items={[sourceItem(), sourceItem('sauce')]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    await waitFor(() => expect(mockGetSourceRecipe).toHaveBeenCalledExactlyOnceWith(id));
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for sauce' }));
    await act(async () => finish({ id, name: 'Lunch pasta' }));
    expect(await screen.findByRole('link', { name: 'Lunch pasta' })).toHaveAttribute(
      'href',
      `/recipes?open=${id}&reviewAmounts=true&sourceGroceryWeekOffset=0&sourceGroceryReferenceWeekStartDate=2025-01-06`
    );
    expect(mockGetSourceRecipe).toHaveBeenCalledTimes(1);
    expect(mockToggleGroceryItem).not.toHaveBeenCalled();
  });
  it('ignores a late title after week departure and retries unavailable titles on deliberate reopen', async () => {
    let finish!: (value: unknown) => void;
    mockGetSourceRecipe
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      )
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue({ id, name: 'Recovered title' });
    const view = render(<GroceryList weekOffset={0} items={[sourceItem()]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    await waitFor(() => expect(mockGetSourceRecipe).toHaveBeenCalledTimes(1));
    view.rerender(<GroceryList weekOffset={1} items={[sourceItem()]} />);
    await act(async () => finish({ id, name: 'Old week title' }));
    expect(screen.queryByText('Old week title')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    expect(await screen.findByRole('link', { name: 'Recipe title unavailable' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    expect(await screen.findByRole('link', { name: 'Recovered title' })).toBeVisible();
  });
});

it('resolves new live grocery contributors and prefers a later loaded Planner name', async () => {
  const first = '660e8400-e29b-41d4-a716-446655440013';
  const second = '660e8400-e29b-41d4-a716-446655440016';
  mockGetSourceRecipe
    .mockResolvedValueOnce({ id: first, name: 'First source' })
    .mockResolvedValueOnce({ id: second, name: 'Added lunch' });
  const item = { ...makeItem('pasta', 'Pantry'), recipeIds: [first] } as any;
  const view = render(<GroceryList weekOffset={0} items={[item]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
  await screen.findByRole('link', { name: 'First source' });
  view.rerender(<GroceryList weekOffset={0} items={[{ ...item, recipeIds: [second] }]} />);
  await screen.findByRole('link', { name: 'Added lunch' });
  expect(screen.queryByText('First source')).not.toBeInTheDocument();
  act(() =>
    useWeekStore.setState({
      schedule: [
        { date: '2025-01-08', plan: mealPlan({ id: second, name: 'Renamed in Planner' }) },
      ] as any,
    })
  );
  expect(screen.getByRole('link', { name: 'Renamed in Planner' })).toBeVisible();
  expect(mockGetSourceRecipe).toHaveBeenCalledTimes(2);
});
it('retires pending contributor titles when the demo session resets', async () => {
  const { demoSession } = await import('@/lib/api/demo-session');
  const previous = { generation: demoSession.generation, resetRequired: demoSession.resetRequired };
  demoSession.generation = null;
  demoSession.resetRequired = false;
  const id = '660e8400-e29b-41d4-a716-446655440013';
  let finish!: (value: unknown) => void;
  mockGetSourceRecipe.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(
    <GroceryList
      weekOffset={0}
      items={[{ ...makeItem('pasta', 'Pantry'), recipeIds: [id] } as any]}
    />
  );
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    await waitFor(() => expect(mockGetSourceRecipe).toHaveBeenCalledTimes(1));
    act(() => {
      demoSession.observe('one');
      demoSession.observe('two');
    });
    await act(async () => finish({ id, name: 'Retired household title' }));
    expect(screen.queryByText('Retired household title')).not.toBeInTheDocument();
    expect(mockGetSourceRecipe).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount();
    Object.assign(demoSession, previous);
  }
});

it.each([false, true])(
  'retires a departed pending lookup when its old reply arrives after return: %s',
  async (lateReply) => {
    const first = '660e8400-e29b-41d4-a716-446655440013';
    const second = '660e8400-e29b-41d4-a716-446655440016';
    let finishOld!: (value: unknown) => void;
    mockGetSourceRecipe
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          })
      )
      .mockResolvedValueOnce({ id: second, name: 'Other lunch' })
      .mockResolvedValueOnce({ id: first, name: 'Current returning source' });
    const item = { ...makeItem('pasta', 'Pantry'), recipeIds: [first] } as any;
    const view = render(<GroceryList weekOffset={0} items={[item]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
    await waitFor(() => expect(mockGetSourceRecipe).toHaveBeenCalledTimes(1));
    view.rerender(<GroceryList weekOffset={0} items={[{ ...item, recipeIds: [second] }]} />);
    await screen.findByRole('link', { name: 'Other lunch' });
    if (!lateReply) await act(async () => finishOld({ id: first, name: 'Retired source title' }));
    expect(screen.queryByText('Retired source title')).not.toBeInTheDocument();
    view.rerender(<GroceryList weekOffset={0} items={[item]} />);
    expect(await screen.findByRole('link', { name: 'Current returning source' })).toBeVisible();
    expect(mockGetSourceRecipe).toHaveBeenCalledTimes(3);
    if (lateReply) await act(async () => finishOld({ id: first, name: 'Retired source title' }));
    expect(screen.getByRole('link', { name: 'Current returning source' })).toBeVisible();
    expect(screen.queryByText('Retired source title')).not.toBeInTheDocument();
  }
);

it.each([
  { id: '660e8400-e29b-41d4-a716-446655440013', name: '   ' },
  { id: '660e8400-e29b-41d4-a716-446655440016', name: 'Wrong recipe title' },
])('keeps an honest source fallback for unusable detail metadata: %j', async (recipe) => {
  const id = '660e8400-e29b-41d4-a716-446655440013';
  mockGetSourceRecipe.mockResolvedValue(recipe);
  render(
    <GroceryList
      weekOffset={0}
      items={[{ ...makeItem('pasta', 'Pantry'), recipeIds: [id] } as any]}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Source recipes for pasta' }));
  expect(await screen.findByRole('link', { name: 'Recipe title unavailable' })).toHaveAttribute(
    'href',
    `/recipes?open=${id}&reviewAmounts=true&sourceGroceryWeekOffset=0&sourceGroceryReferenceWeekStartDate=2025-01-06`
  );
  expect(screen.queryByText('Wrong recipe title')).not.toBeInTheDocument();
  expect(mockGetSourceRecipe).toHaveBeenCalledTimes(1);
  expect(mockToggleGroceryItem).not.toHaveBeenCalled();
});

it('accepts a Retry acknowledgement after an equivalent same-week freshness reread', async () => {
  let finish!: () => void;
  mockRefreshServings.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const freshness = {
    status: 'failed' as const,
    version: 'same-input',
    appliedVersion: 'previous',
    workflowId: '550e8400-e29b-41d4-a716-446655440001',
    resetSummaryVersion: null,
  };
  useWeekStore.setState({
    schedule: [{ date: '2025-01-06', day: 'Monday', status: 0 }] as any,
    groceryRefresh: freshness,
  });
  renderList();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  act(() => useWeekStore.setState({ groceryRefresh: { ...freshness } }));
  await act(async () => finish());
  expect(useWeekStore.getState().groceryRefresh?.status).toBe('updating');
  expect(mockRefreshServings).toHaveBeenCalledExactlyOnceWith('2025-01-06');
});

it('keeps a replacement workflow after an old Retry acknowledgement for the same input', async () => {
  let finish!: () => void;
  mockRefreshServings.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const freshness = {
    status: 'failed' as const,
    version: 'same-input',
    appliedVersion: 'previous',
    workflowId: '550e8400-e29b-41d4-a716-446655440001',
    resetSummaryVersion: null,
  };
  useWeekStore.setState({
    schedule: [{ date: '2025-01-06', day: 'Monday', status: 0 }] as any,
    groceryRefresh: freshness,
  });
  renderList();
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  const replacement = { ...freshness, workflowId: '550e8400-e29b-41d4-a716-446655440002' };
  act(() => useWeekStore.setState({ groceryRefresh: replacement }));
  await act(async () => finish());
  expect(useWeekStore.getState().groceryRefresh).toEqual(replacement);
});

describe('server-owned bilingual grocery labels', () => {
  it('selects the current member locale without changing the saved row or checking by caption', async () => {
    const { LocaleProvider } = await import('@/components/common/LocaleProvider');
    const { useFamilyStore } = await import('@/store/familyStore');
    const memberId = 'ed7a28dc-c54f-436d-a1a1-9e2b8c56e746';
    useFamilyStore.setState({
      familyMembers: [{ id: memberId, name: 'Member', preferredLanguage: 'fr' }],
      selectedFamilyMemberId: memberId,
    });
    const item = {
      ...makeItem('onion source', 'Produce'),
      displayLabels: { en: 'Onion', fr: 'Oignon' },
    };
    const before = JSON.stringify(item);
    render(
      <LocaleProvider>
        <GroceryList weekOffset={0} items={[item]} />
      </LocaleProvider>
    );
    expect(screen.getByRole('checkbox', { name: /Oignon/ })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('checkbox', { name: /Oignon/ })));
    expect(mockSetGroceryItemToggle).toHaveBeenCalledWith(item.rowId, true);
    expect(JSON.stringify(item)).toBe(before);
    useFamilyStore.setState({ familyMembers: [], selectedFamilyMemberId: null });
  });
});

describe('qualified household food correction scope', () => {
  it('uses the food revision instead of sending a merged row through one alias key', async () => {
    const item = makeItem('Onion', 'Produce', 'onion', {
      foodId: 'c5028c26-48ba-4845-a4bb-551db3575508',
      categoryScope: 'food',
      categoryRevision: 'category.7',
      categoryStatus: 'resolved',
    });
    const refresh = vi.spyOn(useWeekStore.getState(), 'refreshGroceries').mockResolvedValue();
    vi.mocked(reclassifyFoodCategory).mockResolvedValue();
    vi.mocked(reclassifyIngredient).mockClear();
    render(<GroceryList weekOffset={0} items={[item]} />);
    fireEvent.click(screen.getByTestId('reclassify-btn'));
    fireEvent.click(
      within(screen.getByTestId('section-picker')).getByRole('button', { name: 'Pantry' })
    );
    await waitFor(() =>
      expect(reclassifyFoodCategory).toHaveBeenCalledWith(item.foodId, 'Pantry', 'category.7')
    );
    expect(reclassifyIngredient).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    refresh.mockRestore();
  });
});

it('persists an explicit food choice even when a conflict currently falls back to that section', async () => {
  const item = makeItem('Onion', 'Pantry', 'onion', {
    foodId: 'c5028c26-48ba-4845-a4bb-551db3575508',
    categoryScope: 'food',
    categoryRevision: null,
    categoryStatus: 'conflict',
    categoryChoices: [{ normalizedKey: 'oignon', grocerySection: 'Produce', source: 'legacy' }],
  });
  const { JsonParseNode } = await import('@microsoft/kiota-serialization-json');
  const { createGroceryLineItemDtoFromDiscriminatorValue } =
    await import('@/lib/api/generated/models');
  const { normalizeGroceryItems } = await import('@/lib/api/grocery-quantities');
  const decoded = new JsonParseNode(item).getObjectValue(
    createGroceryLineItemDtoFromDiscriminatorValue
  )!;
  const normalized = normalizeGroceryItems([decoded])?.[0];
  expect(normalized).toBeDefined();
  if (!normalized) return;
  expect(normalized.categoryRevision).toBeNull();
  vi.mocked(reclassifyFoodCategory).mockClear().mockResolvedValue();
  const refresh = vi.spyOn(useWeekStore.getState(), 'refreshGroceries').mockResolvedValue();
  render(<GroceryList weekOffset={0} items={[normalized]} />);
  fireEvent.click(screen.getByTestId('reclassify-btn'));
  expect(
    screen.getByText('Different saved sections apply. Choose one for this food.')
  ).toBeVisible();
  expect(screen.getByTestId('category-prior-choices')).toHaveTextContent('Produce');
  fireEvent.click(
    within(screen.getByTestId('section-picker')).getByRole('button', { name: 'Pantry' })
  );
  await waitFor(() =>
    expect(reclassifyFoodCategory).toHaveBeenCalledWith(item.foodId, 'Pantry', null)
  );
  refresh.mockRestore();
});

it('does not send a queued pre-restore check after a new generation is accepted', async () => {
  const oldEpoch = 'c87604be-598c-4a36-9c38-9f04a248dc73';
  const nextEpoch = 'bc34397f-b8b6-487f-9d4d-74da9b7cbf66';
  const item = makeItem('onion', 'Produce');
  let finish!: (value: unknown) => void;
  const previous = {
    groceryPresentationEpoch: useWeekStore.getState().groceryPresentationEpoch,
    groceryPresentationVersion: useWeekStore.getState().groceryPresentationVersion,
  };
  useWeekStore.setState({
    groceryPresentationEpoch: oldEpoch,
    groceryPresentationVersion: '9',
    groceryListVersion: '9',
    groceryVersionWeek: '2025-01-06',
    authoritativeGroceryChecks: { [item.rowId!]: false },
  });
  mockToggleGroceryItem.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = renderStoreBacked([item]);
  try {
    fireEvent.click(screen.getByTestId('grocery-item-checkbox'));
    await waitFor(() => expect(mockToggleGroceryItem).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('grocery-item-checkbox'));
    act(() => {
      expect(
        useWeekStore.getState().applyGrocerySnapshot(
          {
            weekStartDate: '2025-01-06',
            groceryListVersion: '1',
            groceryItems: [item],
            groceryState: { [item.rowId!]: false },
            presentationVersion: '1',
            presentationEpoch: nextEpoch,
          },
          { expectedPresentationEpoch: oldEpoch }
        )
      ).toBe(true);
    });
    await act(async () =>
      finish({
        rowId: item.rowId,
        rowVersion: '10',
        listVersion: '10',
        rows: [item],
        checks: { [item.rowId!]: true },
        weekStartDate: '2025-01-06',
        presentationVersion: '10',
        presentationEpoch: oldEpoch,
      })
    );
    expect(mockToggleGroceryItem).toHaveBeenCalledTimes(1);
    expect(useWeekStore.getState().groceryListVersion).toBe('1');
  } finally {
    view.unmount();
    useWeekStore.setState(previous);
  }
});

it('sends a new-generation intent without waiting for an old in-flight reply or using its version floor', async () => {
  const oldEpoch = 'c87604be-598c-4a36-9c38-9f04a248dc73';
  const nextEpoch = 'bc34397f-b8b6-487f-9d4d-74da9b7cbf66';
  const item = makeItem('onion', 'Produce');
  let finish!: (value: unknown) => void;
  const previous = {
    groceryPresentationEpoch: useWeekStore.getState().groceryPresentationEpoch,
    groceryPresentationVersion: useWeekStore.getState().groceryPresentationVersion,
  };
  useWeekStore.setState({
    groceryPresentationEpoch: oldEpoch,
    groceryPresentationVersion: '9',
    groceryListVersion: '9',
    groceryVersionWeek: '2025-01-06',
    authoritativeGroceryChecks: { [item.rowId!]: false },
  });
  const oldReply = {
    rowId: item.rowId,
    rowVersion: '10',
    listVersion: '10',
    rows: [item],
    checks: { [item.rowId!]: true },
    weekStartDate: '2025-01-06',
    presentationVersion: '10',
    presentationEpoch: oldEpoch,
  };
  mockToggleGroceryItem
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    )
    .mockResolvedValueOnce({
      ...oldReply,
      rowVersion: '2',
      listVersion: '2',
      presentationVersion: '1',
      presentationEpoch: nextEpoch,
    });
  const view = renderStoreBacked([item]);
  try {
    fireEvent.click(screen.getByTestId('grocery-item-checkbox'));
    await waitFor(() => expect(mockToggleGroceryItem).toHaveBeenCalledTimes(1));
    act(() => {
      expect(
        useWeekStore.getState().applyGrocerySnapshot(
          {
            weekStartDate: '2025-01-06',
            groceryListVersion: '1',
            groceryItems: [item],
            groceryState: { [item.rowId!]: false },
            presentationVersion: '1',
            presentationEpoch: nextEpoch,
          },
          { expectedPresentationEpoch: oldEpoch }
        )
      ).toBe(true);
    });
    fireEvent.click(screen.getByTestId('grocery-item-checkbox'));
    await waitFor(() => expect(mockToggleGroceryItem).toHaveBeenCalledTimes(2));
    expect(mockToggleGroceryItem.mock.calls[1]?.[1]?.expectedRowVersion).toBe('1');
    expect(mockToggleGroceryItem.mock.calls[0]?.[1]?.expectedPresentationEpoch).toBe(oldEpoch);
    expect(mockToggleGroceryItem.mock.calls[1]?.[1]?.expectedPresentationEpoch).toBe(nextEpoch);
    const readsBeforeOldReply = mockReadSchedule.mock.calls.length;
    await act(async () => finish(oldReply));
    expect(useWeekStore.getState().groceryListVersion).toBe('2');
    expect(mockReadSchedule).toHaveBeenCalledTimes(readsBeforeOldReply);
  } finally {
    if (finish) await act(async () => finish(oldReply));
    view.unmount();
    useWeekStore.setState(previous);
  }
});

it('establishes the freshly read generation after a stale grocery write is refused', async () => {
  const oldEpoch = 'c87604be-598c-4a36-9c38-9f04a248dc73';
  const nextEpoch = 'bc34397f-b8b6-487f-9d4d-74da9b7cbf66';
  const item = makeItem('onion', 'Produce');
  const previous = {
    groceryPresentationEpoch: useWeekStore.getState().groceryPresentationEpoch,
    groceryPresentationVersion: useWeekStore.getState().groceryPresentationVersion,
  };
  useWeekStore.setState({
    groceryPresentationEpoch: oldEpoch,
    groceryPresentationVersion: '9',
    groceryListVersion: '9',
    groceryVersionWeek: '2025-01-06',
    authoritativeGroceryChecks: { [item.rowId!]: false },
  });
  const view = renderStoreBacked([item]);
  try {
    mockToggleGroceryItem.mockRejectedValueOnce({ code: 'epoch_conflict' });
    mockReadSchedule.mockResolvedValue({
      weekStartDate: '2025-01-06',
      groceryListVersion: '1',
      groceryItems: [item],
      groceryState: { [item.rowId!]: false },
      presentationVersion: '1',
      presentationEpoch: nextEpoch,
    });
    await act(async () => fireEvent.click(screen.getByTestId('grocery-item-checkbox')));
    expect(mockToggleGroceryItem).toHaveBeenCalledTimes(1);
    expect(useWeekStore.getState().groceryPresentationEpoch).toBe(nextEpoch);
    expect(useWeekStore.getState().groceryListVersion).toBe('1');
    expect(mockGroceryState[item.rowId!]).toBe(false);
  } finally {
    view.unmount();
    useWeekStore.setState(previous);
  }
});

it('renders the store aisle order trigger as a circular button without rounded-square classes', () => {
  render(<GroceryList weekOffset={0} items={[makeItem('Tomato', 'Produce')]} />);

  const trigger = screen.getByTestId('grocery-aisle-order-trigger');
  expect(trigger.className).toContain('rounded-full');
  expect(trigger.className).not.toContain('rounded-xl');
  expect(trigger.className).not.toContain('rounded-2xl');
});
