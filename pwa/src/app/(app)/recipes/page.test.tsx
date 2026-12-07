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
      members: Array<{
        id: string;
        name: string;
        browseViewMode?: string | null;
        browseSortMode?: string | null;
      }>,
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
    // eslint-disable-next-line @next/next/no-img-element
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

// Controller tests invoke the card's own callbacks without adding production
// navigation buttons. RecipeStackCard's gesture/tap semantics have separate tests.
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

  it('parallelizes library-summary and initial recipes requests at offset 0', async () => {
    mocks.setSearchParams('');
    let resolveSummary!: (value: { data: { total: number } }) => void;
    mocks.librarySummaryGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve;
        })
    );

    render(<UnifiedRecipesPage />);

    await waitFor(() => expect(mocks.librarySummaryGet).toHaveBeenCalledTimes(1));
    expect(mocks.recipesGet).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSummary({ data: { total: 1 } });
    });
  });

  it('opens ordinary Recipes in collapsed Explore after its library summary', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.librarySummaryGet).toHaveBeenCalledTimes(1);
    const summaryOrder = mocks.librarySummaryGet.mock.invocationCallOrder[0];
    const recipesOrder = mocks.recipesGet.mock.invocationCallOrder[0];
    expect(summaryOrder).toBeDefined();
    expect(recipesOrder).toBeDefined();
    if (summaryOrder === undefined || recipesOrder === undefined) return;
    expect(summaryOrder).toBeLessThan(recipesOrder);
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-search-input')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /search/i })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByTestId('stack-toggle-discoverable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('browse-filter-goto')).not.toBeInTheDocument();
    const toolbar = [
      'recipes-search-disclosure',
      'recipes-sort-toggle',
      'mobile-filters-button',
      'recipes-add-capture',
      'browse-view-stack',
      'browse-view-list',
      'recycle-bin-entry',
    ].map((id) => screen.getByTestId(id));
    const [firstToolbarItem] = toolbar;
    expect(firstToolbarItem).toBeDefined();
    if (!firstToolbarItem) return;
    expect(toolbar.map((element) => element.compareDocumentPosition(firstToolbarItem))).toEqual([
      0, 2, 2, 2, 2, 2, 2,
    ]);
    expect(screen.queryByTestId('browse-all-exit')).not.toBeInTheDocument();
  });

  it('defaults Sort to alphabetical (order=alphabetical), toggles to Smart Sort (order=explore), and persists browseSortMode', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers(
      [{ id: 'member-1', name: 'Alex', browseViewMode: 'list', browseSortMode: 'alphabetical' }],
      'member-1'
    );

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ order: 'alphabetical' }),
      })
    );
    const sortButton = screen.getByTestId('recipes-sort-toggle');
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(sortButton);

    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).toHaveBeenCalledWith('member-1', {
      browseSortMode: 'smart',
    });
    await waitFor(() =>
      expect(mocks.recipesGet).toHaveBeenLastCalledWith(
        expect.objectContaining({
          queryParameters: expect.objectContaining({ order: 'explore' }),
        })
      )
    );
  });

  it('defaults text search to non-persisted smart mode, toggles without persisting, and restores preference on clear', async () => {
    mocks.setSearchParams('focus=search');
    mocks.setFamilyMembers(
      [{ id: 'member-1', name: 'Alex', browseViewMode: 'list', browseSortMode: 'alphabetical' }],
      'member-1'
    );

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    const sortButton = screen.getByTestId('recipes-sort-toggle');
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    const input = screen.getByTestId('recipe-search-input');
    fireEvent.change(input, { target: { value: 'pasta' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'pasta',
        order: 'explore',
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();

    fireEvent.click(sortButton);

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(2));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'pasta',
        order: 'alphabetical',
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();

    fireEvent.click(sortButton);

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(3));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'pasta',
        order: 'explore',
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('recipes-clear-search'));

    await waitFor(() => expect(sortButton).toHaveAttribute('aria-pressed', 'false'));
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();
  });

  it('sends active sort order on filter-only search and re-runs and persists when Sort is toggled', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers(
      [{ id: 'member-1', name: 'Alex', browseViewMode: 'list', browseSortMode: 'alphabetical' }],
      'member-1'
    );

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    const sortButton = screen.getByTestId('recipes-sort-toggle');
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-quick'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: '',
        order: 'alphabetical',
        filters: expect.objectContaining({ quickOnly: true }),
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(sortButton);

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(2));
    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).toHaveBeenCalledWith('member-1', {
      browseSortMode: 'smart',
    });
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: '',
        order: 'explore',
        filters: expect.objectContaining({ quickOnly: true }),
      })
    );
  });

  it('navigates to /capture?returnTo=/recipes when + Add is clicked', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    fireEvent.click(screen.getByTestId('recipes-add-capture'));
    expect(mocks.push).toHaveBeenCalledWith('/capture?returnTo=/recipes');
  });

  it('defaults library presentation to list (limit 12) when member has no saved stack preference', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: null }], 'member-1');

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.recipesGet).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({
          limit: 12,
          order: 'alphabetical',
          discoverableOnly: false,
        }),
      })
    );
    expect(screen.getByTestId('browse-view-list')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('stack-card-front')).not.toBeInTheDocument();
  });

  it('defaults to list when no member is selected and honors explicit stack when saved', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: 'stack' }], null);

    const view = render(<UnifiedRecipesPage />);
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('browse-view-list')).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ limit: 12 }),
      })
    );

    view.unmount();
    mocks.recipesGet.mockClear();
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: 'stack' }], 'member-1');

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('browse-view-stack')).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ limit: 20 }),
      })
    );
  });

  it('does not let delayed detail focus restoration steal a newly focused filter', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    const front = await screen.findByTestId('stack-card-front');
    front.focus();
    fireEvent.click(screen.getByTestId('unit-stack-detail'));
    await screen.findByTestId('recipe-detail-sheet');
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    try {
      fireEvent.click(screen.getByTestId('action-close-sheet'));
      await waitFor(() =>
        expect(screen.queryByTestId('recipe-detail-sheet')).not.toBeInTheDocument()
      );
      const filter = screen.getByTestId('mobile-filters-button');
      filter.focus();
      expect(filter).toHaveFocus();
      await act(async () => {
        for (const callback of frames.splice(0)) callback(performance.now());
      });
      expect(filter).toHaveFocus();
    } finally {
      raf.mockRestore();
    }
  });

  it('keeps detail on the front card without an added action row in Explore', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    await screen.findByTestId('stack-card-front');
    expect(screen.queryByTestId('stack-navigation-actions')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('unit-stack-detail'));
    expect(await screen.findByTestId('recipe-detail-sheet')).toBeInTheDocument();
    expect(mocks.getRecipe).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111');
  });

  it('opens a recognizable Search field and counts only applied scope and filters', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    const input = screen.getByTestId('recipe-search-input');
    expect(input).toHaveAttribute('placeholder', "Try 'Chicken' or 'Quick'…");
    expect(input.parentElement?.querySelector('.lucide-search')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters');

    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-goto'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByRole('button', { name: 'Discovery' }));
    fireEvent.click(screen.getByTestId('mobile-filter-quick'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 3 active');
  });

  it('shows a modest Results heading only for a populated Search list', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    fireEvent.click(screen.getByTestId('browse-view-list'));
    expect(screen.queryByRole('heading', { name: 'Results' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() => expect(screen.getAllByTestId('browse-list-recipe-card')).toHaveLength(2));
    expect(screen.getByRole('heading', { name: 'Results' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('browse-view-stack'));
    expect(screen.queryByRole('heading', { name: 'Results' })).not.toBeInTheDocument();
  });

  it('searches from Explore and shows ordered results in stack and list without another POST', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    await waitFor(() => expect(screen.getByTestId('recipe-search-input')).toHaveFocus());
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(mocks.searchRecipes).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'chicken' })
      );
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
      const postCount = mocks.searchRecipes.mock.calls.length;
      fireEvent.click(screen.getByTestId('browse-view-list'));
      expect(screen.getAllByTestId('browse-list-recipe-card')).toHaveLength(2);
      expect(screen.getAllByTestId('browse-list-recipe-card')[0]).toHaveTextContent('Chicken Soup');
      expect(mocks.searchRecipes).toHaveBeenCalledTimes(postCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Filters drafts separate in Explore', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-goto'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    expect(screen.getByRole('button', { name: 'GOTO' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Discovery' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('stack-toggle-discoverable')).not.toBeInTheDocument();
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    expect(screen.getByRole('button', { name: 'Discovery' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
  });

  it('uses a Search cursor only at the loaded stack boundary and does not wrap', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [{ ...makeSearchResult(3), name: 'Third match' }],
        nextCursor: null,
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
    fireEvent.click(screen.getByTestId('unit-stack-previous'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
    expect(screen.getByTestId('stack-depth-indicator')).toHaveTextContent('more available');
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Third match')
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('stack-depth-indicator')).toHaveTextContent('3 / 3');
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Third match');
    fireEvent.click(screen.getByTestId('unit-stack-previous'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
  });

  it('deduplicates continuation overlaps and permits one pending cursor request', async () => {
    let completeCursor: ((response: ReturnType<typeof makeSearchResponse>) => void) | undefined;
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          completeCursor = resolve;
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
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'chicken',
        continuationToken: 'cursor-2',
        limit: 12,
      })
    );
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    await act(async () =>
      completeCursor?.(
        makeSearchResponse({
          results: [
            makeSearchResponse().results[0],
            { ...makeSearchResult(3), name: 'Third match' },
          ],
          nextCursor: null,
        })
      )
    );
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Third match')
    );
    expect(screen.getByTestId('stack-depth-indicator')).toHaveTextContent('3 / 3');
    fireEvent.click(screen.getByTestId('unit-stack-previous'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
  });

  it('lets a replacement Search continue while the departed cursor request is still pending', async () => {
    let finishOld!: (response: ReturnType<typeof makeSearchResponse>) => void;
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'old-cursor' }));
    mocks.searchRecipes.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        })
    );
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [
          { ...makeSearchResult(3), name: 'Pasta one' },
          { ...makeSearchResult(4), name: 'Pasta two' },
        ],
        nextCursor: 'new-cursor',
      })
    );
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({ results: [], nextCursor: null })
    );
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
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
    fireEvent.change(input, { target: { value: 'pasta' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Pasta one')
    );
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(4));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'pasta', continuationToken: 'new-cursor' })
    );
    await act(async () =>
      finishOld(
        makeSearchResponse({
          results: [{ ...makeSearchResult(5), name: 'Obsolete' }],
          nextCursor: null,
        })
      )
    );
    expect(screen.queryByText('Obsolete')).not.toBeInTheDocument();
  });

  it('ends a Search stack cleanly when a cursor page contains no new matches', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [makeSearchResponse().results[0]],
        nextCursor: null,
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
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    await waitFor(() =>
      expect(screen.getByTestId('stack-depth-indicator')).toHaveTextContent('2 / 2')
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
  });

  it('seamlessly restarts an expired 409 Search cursor once while retaining loaded cards', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [{ ...makeSearchResult(4), name: 'Restarted match' }],
        nextCursor: null,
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
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Restarted match')
    );
    expect(screen.queryByTestId('search-restart-expired')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-load-more-retry')).not.toBeInTheDocument();
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(3);
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'chicken' })
    );
    expect(mocks.searchRecipes.mock.lastCall?.[0]).not.toHaveProperty('continuationToken');
  });

  it('bounds 409 auto-restart to a single attempt and falls back to an Era 3 Retry Button', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.searchRecipes.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [{ ...makeSearchResult(4), name: 'Manual retry match' }],
        nextCursor: null,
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
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    const retryBtn = await screen.findByTestId('search-load-more-retry');
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(3);
    expect(screen.queryByTestId('search-restart-expired')).not.toBeInTheDocument();
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    expect(retryBtn).toHaveTextContent('Retry');
    expect(retryBtn).toHaveClass('min-h-12', 'focus-visible:outline-ink-body');
    expect(retryBtn.closest('[role="alert"]')).toHaveClass(
      'border-hearth-line',
      'bg-terracotta-50'
    );
    fireEvent.click(retryBtn);
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Manual retry match')
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(4);
    expect(mocks.searchRecipes.mock.lastCall?.[0]).not.toHaveProperty('continuationToken');
  });

  it('retries a failed continuation with the same cursor and retains its loaded position', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockRejectedValueOnce({ responseStatusCode: 503 });
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        results: [{ ...makeSearchResult(3), name: 'Third match' }],
        nextCursor: null,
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
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    fireEvent.click(screen.getByTestId('unit-stack-next'));
    const retryBtn = await screen.findByTestId('search-load-more-retry');
    expect(retryBtn).toHaveClass('min-h-12', 'focus-visible:outline-ink-body');
    expect(retryBtn.closest('[role="alert"]')).toHaveClass(
      'border-hearth-line',
      'bg-terracotta-50'
    );
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Pasta');
    fireEvent.click(retryBtn);
    await waitFor(() =>
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Third match')
    );
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(3);
    expect(mocks.searchRecipes.mock.calls[1]?.[0]).toEqual(mocks.searchRecipes.mock.calls[2]?.[0]);
  });

  it('returns to scoped Explore when the last text criterion is cleared', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-goto'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    const input = screen.getByTestId('recipe-search-input');
    fireEvent.change(input, { target: { value: 'chicken' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: '' } });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(3));
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ gotoOnly: true }),
      })
    );
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
  });

  it('opens focus=search over Explore without an empty POST', async () => {
    mocks.setSearchParams('focus=search');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await waitFor(() => expect(screen.getByTestId('recipe-search-input')).toHaveFocus());
  });

  it('ignores legacy ?similarTo= and opens Explore with collapsed search controls', async () => {
    mocks.setSearchParams('similarTo=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalled());
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-search-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('search-similar-chip-remove')).not.toBeInTheDocument();
  });

  it.each(['debounce', 'Enter'] as const)(
    'submits typed query without similarToRecipeId even when legacy ?similarTo= is in the URL (%s)',
    async (submit) => {
      mocks.setSearchParams('similarTo=11111111-1111-1111-1111-111111111111');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalled());
      fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
      vi.useFakeTimers();
      try {
        const input = screen.getByTestId('recipe-search-input');
        fireEvent.change(input, { target: { value: 'pasta' } });
        expect(screen.queryByTestId('search-similar-chip-remove')).not.toBeInTheDocument();
        if (submit === 'Enter') fireEvent.keyDown(input, { key: 'Enter' });
        else
          await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
          });
        expect(mocks.searchRecipes).toHaveBeenCalledTimes(1);
        expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
          expect.objectContaining({
            query: 'pasta',
          })
        );
        expect(mocks.searchRecipes.mock.calls[0]?.[0]).not.toHaveProperty('similarToRecipeId');
      } finally {
        vi.useRealTimers();
      }
    }
  );
});
