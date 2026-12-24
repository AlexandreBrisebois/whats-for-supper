import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';

const mocks = vi.hoisted(() => {
  const searchRecipes = vi.fn();
  const librarySummaryGet = vi.fn();
  const recipesGet = vi.fn();
  const getRecipe = vi.fn();
  const updateRecipe = vi.fn();
  const deleteRecipe = vi.fn();
  const loadSetting = vi.fn();
  const saveSetting = vi.fn();
  const assignRecipeToDay = vi.fn();
  const upsertSupperDish = vi.fn();
  const addHostingCandidate = vi.fn();
  const getSchedule = vi.fn();
  const getFillTheGap = vi.fn();
  const getTrashItems = vi.fn();
  const restoreRecipe = vi.fn();
  const purgeRecipe = vi.fn();
  const healthGet = vi.fn();
  const filterDiscoveryGet = vi.fn();
  const push = vi.fn();
  const loadGoTo = vi.fn();
  const saveGoTo = vi.fn();
  const loadActiveGoTo = vi.fn();
  const updateMemberPreferences = vi.fn();
  let searchParams = new URLSearchParams('');
  let familySettings: Record<string, unknown> = {};
  let selectedFamilyMemberId: string | null = 'member-1';
  let familyMembers: Array<{ id: string; name: string; browseViewMode?: string | null }> = [
    { id: 'member-1', name: 'Alex', browseViewMode: 'stack' },
  ];

  return {
    ingredientProjectionRead: vi.fn(),
    movePost: vi.fn(),
    deferPost: vi.fn(),
    gotoMembershipVersion: 0,
    searchRecipes,
    librarySummaryGet,
    recipesGet,
    getRecipe,
    updateRecipe,
    deleteRecipe,
    loadSetting,
    saveSetting,
    assignRecipeToDay,
    upsertSupperDish,
    addHostingCandidate,
    getSchedule,
    getFillTheGap,
    getTrashItems,
    restoreRecipe,
    purgeRecipe,
    healthGet,
    filterDiscoveryGet,
    push,
    replace: vi.fn(),
    loadGoTo,
    saveGoTo,
    loadActiveGoTo,
    updateMemberPreferences,
    setSearchParams: (value: string) => {
      searchParams = new URLSearchParams(value);
    },
    getSearchParams: () => searchParams,
    setFamilySettings: (value: Record<string, unknown>) => {
      familySettings = value;
    },
    getFamilySettings: () => familySettings,
    setFamilyMembers: (
      members: Array<{ id: string; name: string; browseViewMode?: string | null }>,
      selectedId: string | null = members[0]?.id ?? null
    ) => {
      familyMembers = members;
      selectedFamilyMemberId = selectedId;
    },
    getFamilyMembers: () => familyMembers,
    getSelectedFamilyMemberId: () => selectedFamilyMemberId,
  };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.getSearchParams(),
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    addHostingCandidate: mocks.addHostingCandidate,
  };
});

vi.mock('next/image', () => ({
  default: ({ src, alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    <img src={src} alt={alt} {...props} />
  ),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useMotionValue: () => ({ get: () => 0, set: vi.fn() }),
  useTransform: () => ({ get: () => 0 }),
  useAnimation: () => ({ start: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }),
  useDragControls: () => ({ start: vi.fn() }),
  useIsPresent: () => true,
  useMotionValueEvent: vi.fn(),
}));

vi.mock('@/components/recipes/RecipeStackCard', () => ({
  RecipeStackCard: ({
    id,
    name,
    isFront,
    onSwipeLeft,
    onSwipeRight,
    onTap,
  }: {
    id: string;
    name: string;
    isFront: boolean;
    onSwipeLeft: () => void;
    onSwipeRight: () => void;
    onTap: () => void;
  }) => (
    <div
      tabIndex={isFront ? 0 : -1}
      data-testid={isFront ? 'stack-card-front' : 'stack-card-back'}
      data-recipe-id={id}
    >
      {name}
      {isFront && (
        <>
          <button type="button" data-testid="unit-stack-previous" onClick={onSwipeRight} />
          <button type="button" data-testid="unit-stack-next" onClick={onSwipeLeft} />
          <button type="button" data-testid="unit-stack-detail" onClick={onTap} />
        </>
      )}
    </div>
  ),
}));

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, unknown> = {}) =>
    Object.entries(vars).reduce(
      (text, [key, value]) => text.replaceAll(`{{${key}}}`, String(value)),
      fallback
    ),
}));

vi.mock('@/lib/utils', () => ({
  cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
}));

vi.mock('@/lib/api/recipes', () => ({
  searchRecipes: (...args: unknown[]) => mocks.searchRecipes(...args),
  getRecipe: (...args: unknown[]) => mocks.getRecipe(...args),
  getIngredientProjection: async (id: string, context: { supperDate: string; context: string }) => {
    mocks.ingredientProjectionRead(id, context);
    return {
      recipeId: id,
      supperDate: context.supperDate,
      context: context.context,
      occurrenceId: null,
      baseServings: null,
      targetServings: null,
      factor: null,
      servingVersion: 'unset',
      version: 'unset',
      editable: true,
      status: 'original',
      lines: [],
    };
  },
  updateRecipe: (...args: unknown[]) => mocks.updateRecipe(...args),
  deleteRecipe: (...args: unknown[]) => mocks.deleteRecipe(...args),
  getTrashItems: (...args: unknown[]) => mocks.getTrashItems(...args),
  restoreRecipe: (...args: unknown[]) => mocks.restoreRecipe(...args),
  purgeRecipe: (...args: unknown[]) => mocks.purgeRecipe(...args),
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector?: (state: any) => any) => {
    const state = {
      familySettings: mocks.getFamilySettings(),
      loadSetting: (...args: unknown[]) => mocks.loadSetting(...args),
      saveSetting: (...args: unknown[]) => mocks.saveSetting(...args),
      loadGoTo: mocks.loadGoTo,
      saveGoTo: mocks.saveGoTo,
      loadActiveGoTo: mocks.loadActiveGoTo,
      gotoMembershipVersion: mocks.gotoMembershipVersion,
      selectedFamilyMemberId: mocks.getSelectedFamilyMemberId(),
      familyMembers: mocks.getFamilyMembers(),
      loadFamilyMembers: vi.fn().mockResolvedValue(undefined),
      updateMemberPreferences: mocks.updateMemberPreferences,
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      schedule: {
        get: async (config: {
          queryParameters?: {
            weekOffset?: number;
            referenceWeekStartDate?: { toString: () => string };
          };
        }) => ({
          data: await mocks.getSchedule(
            config?.queryParameters?.weekOffset ?? 0,
            config?.queryParameters?.referenceWeekStartDate?.toString()
          ),
        }),
        move: { post: (...args: unknown[]) => mocks.movePost(...args) },
        defer: { post: (...args: unknown[]) => mocks.deferPost(...args) },
      },
      health: {
        get: (...args: unknown[]) => mocks.healthGet(...args),
      },
      recipes: {
        librarySummary: { get: (...args: unknown[]) => mocks.librarySummaryGet(...args) },
        get: (...args: unknown[]) => mocks.recipesGet(...args),
        search: {
          filters: { get: (...args: unknown[]) => mocks.filterDiscoveryGet(...args) },
        },
      },
    },
  },
}));

vi.mock('@/lib/api/planner', () => ({
  assignRecipeToDay: (...args: unknown[]) => mocks.assignRecipeToDay(...args),
  upsertSupperDish: (...args: unknown[]) => mocks.upsertSupperDish(...args),
  getSchedule: (...args: unknown[]) => mocks.getSchedule(...args),
  getFillTheGap: (...args: unknown[]) => mocks.getFillTheGap(...args),
  normalizeScheduleRecipe: (recipe: unknown) => recipe ?? null,
  referenceRequest: (reference: string) => ({
    queryParameters: { referenceWeekStartDate: reference },
  }),
}));

if (typeof window !== 'undefined') {
  window.URL.createObjectURL = vi.fn(() => 'mock-url');
}

import UnifiedRecipesPage from './page';

function makeSearchResponse(overrides: Record<string, unknown> = {}) {
  return {
    results: [
      {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'Chicken Soup',
        imageUrl: 'https://example.com/chicken-soup.jpg',
        totalTime: '30 min',
        rating: 2,
        isDiscoverable: true,
        notes: null,
        reasons: [{ source: 'name-match', label: 'Name matches your search' }],
        isPromotionEligible: true,
      },
      {
        id: '22222222-2222-2222-2222-222222222222',
        name: 'Chicken Pasta',
        imageUrl: 'https://example.com/chicken-pasta.jpg',
        totalTime: '25 min',
        rating: 1,
        isDiscoverable: true,
        notes: null,
        reasons: [{ source: 'name-match', label: 'Name matches your search' }],
        isPromotionEligible: true,
      },
    ],
    appliedFilters: {},
    searchMode: 'explicit',
    resultPath: 'lexical-only',
    ...overrides,
  };
}

function mealDayPlan(recipe: Record<string, unknown>) {
  return {
    kind: 'meal' as const,
    dishes: [{ role: 'main' as const, recipe }],
  };
}

function makeRecipeDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Chicken Soup',
    description: 'Comforting soup for busy weeknights.',
    imageUrl: 'https://example.com/chicken-soup.jpg',
    totalTime: '30 min',
    rating: 2,
    notes: 'Family favorite.',
    ingredients: ['Chicken', 'Broth', 'Carrots'],
    isReady: true,
    ...overrides,
  };
}

function makeSearchResult(index: number) {
  const id = `${String(index).padStart(8, '0')}-0000-0000-0000-${String(index).padStart(12, '0')}`;
  return {
    id,
    name: `Recipe ${index}`,
    imageUrl: `https://example.com/recipe-${index}.jpg`,
    totalTime: '25 min',
    rating: 1,
    isDiscoverable: true,
    notes: null,
    reasons: [{ source: 'name-match', label: 'Name matches your search' }],
    isPromotionEligible: true,
  };
}

describe('RecipesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.searchRecipes.mockReset();
    mocks.setSearchParams('focus=search');
    mocks.setFamilySettings({});
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: 'stack' }], 'member-1');
    mocks.searchRecipes.mockResolvedValue(makeSearchResponse());
    mocks.librarySummaryGet.mockResolvedValue({ data: { total: 1 } });
    mocks.recipesGet.mockResolvedValue({
      recipes: [{ id: '11111111-1111-1111-1111-111111111111', name: 'Chicken Soup' }],
      pagination: { page: 1, limit: 20, total: 1 },
    });
    mocks.getRecipe.mockResolvedValue(makeRecipeDetail());
    mocks.updateRecipe.mockResolvedValue(undefined);
    mocks.deleteRecipe.mockResolvedValue(undefined);
    mocks.loadSetting.mockResolvedValue(null);
    mocks.gotoMembershipVersion = 0;
    mocks.loadGoTo.mockResolvedValue({ items: [] });
    mocks.saveGoTo.mockResolvedValue(undefined);
    mocks.loadActiveGoTo.mockResolvedValue(null);
    mocks.updateMemberPreferences.mockResolvedValue(undefined);
    mocks.saveGoTo.mockImplementation(async (value: any) => {
      mocks.setFamilySettings({ ...mocks.getFamilySettings(), family_goto: value });
    });
    mocks.saveSetting.mockImplementation(async (key: string, value: unknown) => {
      mocks.setFamilySettings({ ...mocks.getFamilySettings(), [key]: value });
    });
    mocks.assignRecipeToDay.mockResolvedValue(undefined);
    mocks.upsertSupperDish.mockResolvedValue(undefined);
    mocks.getSchedule.mockResolvedValue({
      weekOffset: 0,
      weekStartDate: '2026-05-04',
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: Array.from({ length: 7 }, (_, index) => ({
        day: `Day ${index + 1}`,
        date: `2026-05-${String(4 + index).padStart(2, '0')}`,
        plan: { kind: 'empty' },
        occurrenceId: null,
        status: 0,
      })),
    });
    mocks.getFillTheGap.mockReset().mockResolvedValue([]);
    mocks.getTrashItems.mockResolvedValue([]);
    mocks.restoreRecipe.mockResolvedValue(undefined);
    mocks.purgeRecipe.mockResolvedValue(undefined);
    mocks.healthGet.mockResolvedValue({ demoMode: false });
    mocks.filterDiscoveryGet.mockResolvedValue({
      generatedAt: null,
      main: [
        { id: 'beef', concept: 'beef' },
        { id: 'poultry', concept: 'poultry' },
        { id: 'pork', concept: 'pork' },
        { id: 'fish', concept: 'fish' },
        { id: 'pasta', concept: 'pasta' },
        { id: 'vegetarian', concept: 'vegetarian' },
      ],
      mealTypes: ['Supper', 'Lunch', 'Breakfast', 'Dessert'],
      cuisines: { promoted: [], all: [] },
    });
    useSearchPromotionStore.getState().reset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('opens an explicit recipe detail over Explore without forcing Search', async () => {
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalled());
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
    expect(screen.getByTestId('recipe-detail-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('hides and restores loaded Search without replacing its results or position', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.queryByTestId('recipe-search-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAccessibleName(/search active/i);
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.getByTestId('recipe-search-input')).toHaveValue('chicken');
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
  });

  it('resets position when switching Search presentation without replacing the result set', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    fireEvent.click(screen.getByTestId('browse-view-list'));
    expect(screen.getAllByTestId('browse-list-recipe-card')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('browse-view-stack'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
  });

  it('keeps the originally scheduled Search request when controls are hidden', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
      fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
      expect(mocks.searchRecipes).not.toHaveBeenCalled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
      expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
        'aria-expanded',
        'false'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps loaded cards visible while a hidden replacement Search is pending', async () => {
    let finishReplacement: ((response: ReturnType<typeof makeSearchResponse>) => void) | undefined;
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse());
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishReplacement = resolve;
        })
    );
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    const input = screen.getByTestId('recipe-search-input');
    fireEvent.change(input, { target: { value: 'chicken' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    fireEvent.change(input, { target: { value: 'pasta' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
    await act(async () =>
      finishReplacement?.(
        makeSearchResponse({
          results: [{ ...makeSearchResult(3), name: 'Pasta dinner' }],
        })
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Pasta dinner')
    );
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('clears Search explicitly while keeping the applied library scope', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-goto'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('recipes-clear-search'));
    expect(screen.getByTestId('recipe-search-input')).toHaveValue('');
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await waitFor(() =>
      expect(mocks.recipesGet).toHaveBeenLastCalledWith(
        expect.objectContaining({
          queryParameters: expect.objectContaining({ gotoOnly: true }),
        })
      )
    );
  });

  it('offers filter and Search recovery for a successful zero-match response while controls are hidden', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ results: [] }));
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), {
      target: { value: 'unfindable' },
    });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('search-empty-state')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.getByTestId('search-empty-state')).toBeInTheDocument();
    expect(screen.getByTestId('search-empty-clear-filters')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('search-empty-clear-search'));
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    expect(screen.queryByTestId('search-empty-state')).not.toBeInTheDocument();
  });

  it('hides Search with Escape and returns focus to the disclosure', async () => {
    mocks.setSearchParams('focus=search');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    const input = screen.getByTestId('recipe-search-input');
    await waitFor(() => expect(input).toHaveFocus());
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveFocus();
  });

  it('lets the current initial Search settle while its controls stay hidden', async () => {
    let completeInitial: ((response: ReturnType<typeof makeSearchResponse>) => void) | undefined;
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeInitial = resolve;
        })
    );
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.getByTestId('browse-all-loader')).toBeInTheDocument();
    await act(async () => completeInitial?.(makeSearchResponse()));
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('keeps a hidden continuation in flight and appends its result without reopening controls', async () => {
    let completeCursor: ((response: ReturnType<typeof makeSearchResponse>) => void) | undefined;
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeCursor = resolve;
        })
    );
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    await act(async () =>
      completeCursor?.(
        makeSearchResponse({
          results: [{ ...makeSearchResult(3), name: 'Third match' }],
          nextCursor: null,
        })
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Third match')
    );
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
  });

  it('shows a hidden initial failure as a retryable error without another request', async () => {
    let failInitial: ((error: Error) => void) | undefined;
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          failInitial = reject;
        })
    );
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    await act(async () => failInitial?.(new Error('offline')));
    await waitFor(() => expect(screen.getByTestId('search-request-error')).toBeInTheDocument());
    expect(screen.getByTestId('search-request-error')).toHaveClass(
      'border-hearth-line',
      'bg-terracotta-50'
    );
    expect(screen.getByTestId('search-request-retry')).toHaveClass(
      'min-h-12',
      'focus-visible:outline-ink-body'
    );
    expect(screen.queryByTestId('search-empty-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
  });

  it('discards Search on ordinary departure and ignores the departed response', async () => {
    let completeOld: ((response: ReturnType<typeof makeSearchResponse>) => void) | undefined;
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeOld = resolve;
        })
    );
    mocks.setSearchParams('');
    const first = render(<UnifiedRecipesPage />);
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
    first.unmount();
    await act(async () => completeOld?.(makeSearchResponse()));
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByTestId('recipe-search-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
  });

  it('refreshes a hidden Search after promotion invalidation with its submitted request', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse());
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [{ ...makeSearchResult(3), name: 'Fresh recipe' }],
      })
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    await act(async () => useSearchPromotionStore.getState().invalidate());
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Fresh recipe')
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'chicken' })
    );
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('refreshes active Explore after promotion invalidation without POST Search', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    await act(async () => useSearchPromotionStore.getState().invalidate());
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(2));
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
  });

  it('keeps an Explore card and offers read retry after invalidation refresh fails', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup')
    );
    mocks.recipesGet.mockRejectedValueOnce(new Error('offline'));
    await act(async () => useSearchPromotionStore.getState().invalidate());
    await waitFor(() => expect(screen.getByTestId('browse-request-error')).toBeInTheDocument());
    expect(screen.getByTestId('browse-request-error')).toHaveClass(
      'border-hearth-line',
      'bg-terracotta-50'
    );
    expect(screen.getByTestId('browse-request-retry')).toHaveClass(
      'min-h-12',
      'focus-visible:outline-ink-body'
    );
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
    fireEvent.click(screen.getByTestId('browse-request-retry'));
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(3));
    expect(screen.queryByTestId('browse-request-error')).not.toBeInTheDocument();
  });
  const groceryEntry =
    'open=11111111-1111-1111-1111-111111111111&reviewAmounts=true&sourceGroceryWeekOffset=-1&sourceGroceryReferenceWeekStartDate=2026-05-04';

  it('transitions original grocery review to a fresh normal target without assigning', async () => {
    mocks.setSearchParams(groceryEntry);
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    expect(await screen.findByTestId('action-begin-planning')).toHaveAccessibleName('Plan');
    expect(screen.queryByTestId('action-add-to-day')).not.toBeInTheDocument();
    expect(screen.queryByTestId('recipe-ingredient-projection')).not.toBeInTheDocument();
    expect(screen.getByTestId('action-cooks-mode')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-begin-planning'));
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4'));
    expect(screen.queryByTestId('action-begin-planning')).not.toBeInTheDocument();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    expect(mocks.updateRecipe).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    await waitFor(() =>
      expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
        0,
        0,
        expect.objectContaining({ name: 'Chicken Soup' }),
        '2026-05-04',
        true
      )
    );
  });

  it.each([false, true])(
    'closes grocery review after transition=%s to the fixed source week without writes',
    async (transition) => {
      mocks.setSearchParams(groceryEntry);
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await screen.findByTestId('action-begin-planning');
      if (transition) {
        fireEvent.click(screen.getByTestId('action-begin-planning'));
        await waitFor(() =>
          expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
        );
      }
      fireEvent.click(screen.getByTestId('action-close-sheet'));
      await waitFor(() =>
        expect(mocks.replace).toHaveBeenCalledWith(
          '/planner?weekOffset=-1&referenceWeekStartDate=2026-05-04'
        )
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      expect(mocks.updateRecipe).not.toHaveBeenCalled();
    }
  );

  it.each(['521', '0.5', '1e2', 'https://elsewhere.invalid'])(
    'rejects unsafe grocery return offset %s',
    async (offset) => {
      mocks.setSearchParams(
        groceryEntry.replace('sourceGroceryWeekOffset=-1', `sourceGroceryWeekOffset=${offset}`)
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await screen.findByTestId('action-begin-planning');
      fireEvent.click(screen.getByTestId('action-close-sheet'));
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    }
  );

  it.each([2, 4])(
    'retains review-only status %s after grocery Plan and explicit day choice',
    async (status) => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 2
            ? {
                ...day,
                status,
                plan: mealDayPlan({ id: 'other', name: 'Existing supper' }),
                occurrenceId: 'occ-2',
              }
            : day
        ),
      });
      mocks.setSearchParams(groceryEntry);
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      fireEvent.click(await screen.findByTestId('action-begin-planning'));
      await screen.findByTestId('action-change-day');
      fireEvent.click(screen.getByTestId('action-change-day'));
      fireEvent.click(await screen.findByTestId('planning-day-2'));
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent(
          status === 2 ? 'Plan for another day' : 'Open voting in Planner'
        )
      );
      if (status === 4) {
        fireEvent.click(screen.getByTestId('action-add-to-day'));
        await waitFor(() =>
          expect(mocks.push).toHaveBeenCalledWith(
            '/planner?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
          )
        );
      } else {
        fireEvent.click(screen.getByTestId('action-open-day-in-planner'));
        await waitFor(() =>
          expect(mocks.push).toHaveBeenCalledWith(
            '/planner?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
          )
        );
      }
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    }
  );

  it('keeps non-cooking consent separate after grocery Plan and preserves cancellation', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              status: 3,
              plan: {
                kind: 'notCooking',
                notCooking: { kind: 'custom', customLabel: 'Birthday dinner' },
              },
              occurrenceId: 'occ-2',
              removalToken: 'saved',
            }
          : day
      ),
    });
    mocks.setSearchParams(groceryEntry);
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(await screen.findByTestId('action-begin-planning'));
    await screen.findByTestId('action-change-day');
    fireEvent.click(screen.getByTestId('action-change-day'));
    fireEvent.click(await screen.findByTestId('planning-day-2'));
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    expect(await screen.findByTestId('non-cooking-confirmation')).toHaveTextContent(
      'Birthday dinner'
    );
    fireEvent.click(screen.getByTestId('non-cooking-cancel'));
    expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent('Chicken Soup');
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('retires a held source planning recommendation when another recipe route opens', async () => {
    const base = await mocks.getSchedule();
    mocks.setSearchParams(groceryEntry);
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<UnifiedRecipesPage />);
    });
    await screen.findByTestId('action-begin-planning');
    let release!: (value: any) => void;
    mocks.getSchedule.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    fireEvent.click(screen.getByTestId('action-begin-planning'));
    await waitFor(() => expect(release).toBeDefined());
    mocks.getSchedule.mockResolvedValue(base);
    mocks.setSearchParams(
      'addToDay=4&weekOffset=0&referenceWeekStartDate=2026-05-04&open=22222222-2222-2222-2222-222222222222'
    );
    mocks.getRecipe.mockResolvedValue(
      makeRecipeDetail({ id: '22222222-2222-2222-2222-222222222222', name: 'Recipe B' })
    );
    await act(async () => {
      view.rerender(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8'));
    await act(async () => release(base));
    expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8');
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('retries a failed fresh target check after grocery Plan without assigning', async () => {
    const base = await mocks.getSchedule();
    mocks.setSearchParams(groceryEntry);
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await screen.findByTestId('action-begin-planning');
    mocks.getSchedule.mockRejectedValue(new Error('Unavailable'));
    fireEvent.click(screen.getByTestId('action-begin-planning'));
    await waitFor(() =>
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('Retry check')
    );
    expect(screen.getByTestId('action-cooks-mode')).toBeDisabled();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    mocks.getSchedule.mockResolvedValue(base);
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4'));
    expect(screen.getByTestId('action-cooks-mode')).toBeEnabled();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('keeps occupied target recovery separate after grocery Plan', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan({ id: 'original', name: 'Existing supper' }),
              occurrenceId: 'occ-2',
            }
          : day
      ),
    });
    mocks.setSearchParams(groceryEntry);
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(await screen.findByTestId('action-begin-planning'));
    await screen.findByTestId('action-change-day');
    fireEvent.click(screen.getByTestId('action-change-day'));
    fireEvent.click(await screen.findByTestId('planning-day-2'));
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    fireEvent.click(await screen.findByTestId('add-or-replace-replace'));
    expect(await screen.findByTestId('recovery-dialog-title')).toBeVisible();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
});

describe('header Filters placement and single-row search bar', () => {
  it('renders mobile-filters-button beside recipes-search-disclosure when Search is collapsed, shows appliedCount badge, and returns focus on close', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    const searchBtn = screen.getByTestId('recipes-search-disclosure');
    const filtersBtn = screen.getByTestId('mobile-filters-button');
    expect(searchBtn).toHaveAttribute('aria-expanded', 'false');
    expect(filtersBtn).toBeVisible();
    expect(
      searchBtn.compareDocumentPosition(filtersBtn) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    fireEvent.click(filtersBtn);
    fireEvent.click(await screen.findByTestId('mobile-filter-quick'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    expect(filtersBtn).toHaveAccessibleName('Filters, 1 active');
    expect(screen.getByTestId('mobile-filters-count')).toHaveTextContent('1');
    expect(screen.queryByTestId('recipes-search-active-marker')).not.toBeInTheDocument();

    fireEvent.click(filtersBtn);
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect(filtersBtn).toHaveFocus();
  });

  it('retires recipes-search-toolbar and renders recipes-clear-search inline when Search is expanded and active', async () => {
    mocks.setSearchParams('focus=search');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    const input = screen.getByTestId('recipe-search-input');
    fireEvent.change(input, { target: { value: 'soup' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('recipes-search-toolbar')).not.toBeInTheDocument();
    const clearBtn = screen.getByTestId('recipes-clear-search');
    expect(clearBtn).toBeVisible();
    expect(clearBtn.closest('#recipes-search-controls')).not.toBeNull();
  });

  it('deep-links /recipes?readyToReviewOnly=true into active Ready for review search filter', async () => {
    mocks.setSearchParams('readyToReviewOnly=true');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() =>
      expect(mocks.searchRecipes).toHaveBeenCalledWith(
        expect.objectContaining({
          query: '',
          filters: expect.objectContaining({ readyToReviewOnly: true }),
        })
      )
    );
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
  });
});
