import enCommon from '@/locales/en/common.json';
import enGrocery from '@/locales/en/grocery.json';
import frCommon from '@/locales/fr/common.json';
import frGrocery from '@/locales/fr/grocery.json';
import { fixtureGroceryId, fixtureGroceryChecks } from '@/testing/grocery-fixtures';
import { vi } from 'vitest';
import { render } from '@testing-library/react';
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
  hoistedGrocery,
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
  hoistedGrocery: { state: {} as Record<string, boolean> },
}));

vi.mock('@/lib/api/planner', () => ({
  getSchedule: mockReadSchedule,
  normalizeScheduleRecipe: (recipe: unknown) => recipe ?? null,
}));
vi.mock('@/lib/api/recipes', () => ({ getRecipe: mockGetSourceRecipe }));

export const mockSetGroceryItemToggle = vi.fn((ingredientName: string, isToggled: boolean) => {
  hoistedGrocery.state = fixtureGroceryChecks({
    ...hoistedGrocery.state,
    [ingredientName]: isToggled,
  });
});

vi.mock('@/store/plannerStore', () => ({
  usePlannerStore: Object.assign(
    () => ({
      groceryState: hoistedGrocery.state,
      setGroceryItemToggle: mockSetGroceryItemToggle,
      setGroceryState: vi.fn(),
    }),
    {
      getState: () => ({
        groceryState: hoistedGrocery.state,
        setGroceryState: (value: Record<string, boolean>) => {
          hoistedGrocery.state = value;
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
import type { GroceryExtraDto, GroceryLineItemDto } from '@/lib/api/generated/models';
import { reclassifyIngredient } from '@/lib/api/ingredients';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';

export function getMockGroceryState() {
  return hoistedGrocery.state;
}
export {
  GroceryList,
  reclassifyIngredient,
  useFamilyStore,
  useWeekStore,
  enCommon,
  enGrocery,
  frCommon,
  frGrocery,
  fixtureGroceryId,
  fixtureGroceryChecks,
  DateOnly,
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
};
export type { GroceryExtraDto, GroceryLineItemDto };

export function makeItem(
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

export const ITEMS = [makeItem('tomato', 'Produce'), makeItem('lettuce', 'Produce')];
export function seedChecks(values: Record<string, boolean>) {
  hoistedGrocery.state = fixtureGroceryChecks(values);
  useWeekStore.setState({
    groceryListVersion: '1',
    groceryVersionWeek: '2025-01-06',
    authoritativeGroceryChecks: hoistedGrocery.state,
  });
}

export function renderList() {
  return render(<GroceryList weekOffset={0} items={ITEMS} />);
}

export const WATER_ROWS = ['g', 'ml', 'bottle'].map((unitText, index) =>
  Object.assign(makeItem('Water', 'Produce', 'water', { unitText, quantity: null }), {
    rowId: `04000000-0000-4000-8000-00000000000${index + 1}`,
    rowVersion: '1',
    weekStartDate: DateOnly.parse('2025-01-06'),
    source: 'recipe',
  })
);
export const WATER_EXTRA: GroceryExtraDto = {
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

const DESKTOP_SUGGESTIONS_MEDIA_QUERY =
  '(min-width: 1024px) and (hover: hover) and (pointer: fine)';

export function installMatchMediaMock(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const mockMatchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === DESKTOP_SUGGESTIONS_MEDIA_QUERY ? matches : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_event: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    },
    dispatchEvent: vi.fn(),
  }));
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: mockMatchMedia,
  });
  return {
    setMatches(next: boolean) {
      matches = next;
      const event = {
        matches: next,
        media: DESKTOP_SUGGESTIONS_MEDIA_QUERY,
      } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

export function resetGroceryListTestState() {
  installMatchMediaMock(true);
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
      checks: { additionalData: { ...getMockGroceryState(), [request.rowId]: request.checked } },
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
}
