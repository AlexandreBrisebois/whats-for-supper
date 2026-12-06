import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { calendarTime } from '@/lib/deployment-calendar';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';
import { useWeekStore } from '@/store/weekStore';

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
    topPick: {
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
    results: [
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
    const toolbar = [
      'recipes-search-disclosure',
      'stack-toggle-discoverable',
      'browse-filter-goto',
      'browse-view-stack',
      'browse-view-list',
      'recycle-bin-entry',
    ].map((id) => screen.getByTestId(id));
    const [firstToolbarItem] = toolbar;
    expect(firstToolbarItem).toBeDefined();
    if (!firstToolbarItem) return;
    expect(toolbar.map((element) => element.compareDocumentPosition(firstToolbarItem))).toEqual([
      0, 2, 2, 2, 2, 2,
    ]);
    expect(screen.queryByTestId('browse-all-exit')).not.toBeInTheDocument();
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
          order: 'explore',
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
      const filter = screen.getByTestId('browse-filter-goto');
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

    fireEvent.click(screen.getByTestId('stack-toggle-discoverable'));
    fireEvent.click(screen.getByTestId('browse-filter-goto'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 2 active');
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-quick'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 2 active');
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

  it('keeps toolbar scope and Filters drafts separate in Explore', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('browse-filter-goto'));
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    expect(screen.getByRole('button', { name: 'GOTO' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Discovery' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('stack-toggle-discoverable')).toHaveAttribute(
      'aria-label',
      'Showing all recipes'
    );
    expect(screen.getByTestId('browse-filter-goto')).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
  });

  it('uses a Search cursor only at the loaded stack boundary and does not wrap', async () => {
    mocks.setSearchParams('');
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ nextCursor: 'cursor-2' }));
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({
        topPick: null,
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
          topPick: null,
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
        topPick: null,
        results: [
          { ...makeSearchResult(3), name: 'Pasta one' },
          { ...makeSearchResult(4), name: 'Pasta two' },
        ],
        nextCursor: 'new-cursor',
      })
    );
    mocks.searchRecipes.mockResolvedValueOnce(
      makeSearchResponse({ topPick: null, results: [], nextCursor: null })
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
          topPick: null,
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
        topPick: null,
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
        topPick: null,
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
        topPick: null,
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
        topPick: null,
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
    fireEvent.click(screen.getByTestId('browse-filter-goto'));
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

  it('uses explicit Similar context in the unified Search and can remove it', async () => {
    mocks.setSearchParams('similarTo=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() =>
      expect(mocks.searchRecipes).toHaveBeenCalledWith(
        expect.objectContaining({
          similarToRecipeId: '11111111-1111-1111-1111-111111111111',
        })
      )
    );
    expect(screen.getByTestId('recipe-search-input')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('search-similar-chip-remove'));
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalled());
    expect(screen.queryByTestId('search-similar-chip-remove')).not.toBeInTheDocument();
  });

  it('retains Similar when clearing only filter selections', async () => {
    mocks.setSearchParams('similarTo=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('search-similar-chip-remove')).toBeInTheDocument();
    expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
  });

  it.each(['debounce', 'Enter'] as const)(
    'typing over Similar removes its source for %s submission',
    async (submit) => {
      mocks.setSearchParams('similarTo=11111111-1111-1111-1111-111111111111');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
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
        expect(mocks.searchRecipes).toHaveBeenCalledTimes(2);
        expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
          expect.objectContaining({
            query: 'pasta',
            similarToRecipeId: undefined,
          })
        );
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('keeps a planner target visible outside the Search disclosure', async () => {
    mocks.setSearchParams('addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    expect(screen.getByTestId('planning-mode-banner')).toHaveTextContent('Choosing for');
    expect(screen.getByTestId('planning-mode-banner')).toHaveClass(
      'mt-3',
      'border-hearth-line',
      'bg-terracotta-50'
    );
    expect(screen.getByTestId('planning-mode-cancel')).toHaveClass(
      'min-h-12',
      'focus-visible:outline-ink-body'
    );
    expect(
      screen
        .getByTestId('planning-mode-banner')
        .compareDocumentPosition(screen.getByTestId('recipes-search-disclosure')) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    expect(screen.queryByTestId('recipe-search-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('planning-mode-banner')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('planning-mode-cancel'));
    expect(mocks.push).toHaveBeenCalledWith('/planner');
  });

  it.each(['addToDay=8&weekOffset=1', 'addToDay=2', 'weekOffset=1'])(
    'retains invalid target %s without assigning Tonight',
    async (target) => {
      mocks.setSearchParams(`${target}&open=11111111-1111-1111-1111-111111111111`);
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      const action = await screen.findByTestId('action-add-to-day');
      fireEvent.click(action);
      expect(await screen.findByRole('alert')).toHaveTextContent(/choose.*day|invalid.*day/i);
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      expect(mocks.push).not.toHaveBeenCalled();
    }
  );

  it('saves the loaded recipe to the captured day with an empty-slot guard', async () => {
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(await screen.findByTestId('action-add-to-day'));
    await waitFor(() =>
      expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
        0,
        2,
        expect.objectContaining({ name: 'Chicken Soup' }),
        '2026-05-04',
        true
      )
    );
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
  });

  it('checks an unknown save before retry and never blindly replays it', async () => {
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    mocks.assignRecipeToDay.mockRejectedValueOnce(new Error('Reply lost'));
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    const action = await screen.findByTestId('action-add-to-day');
    fireEvent.click(action);
    expect(await screen.findByRole('alert')).toHaveTextContent('Activate again to check');
    expect(action).toHaveAccessibleName('Retry check');
    mocks.getSchedule.mockRejectedValueOnce(new Error('Read unavailable'));
    fireEvent.click(action);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Read unavailable'));
    expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(1);
    const snapshot = await mocks.getSchedule.mock.results[0]?.value;
    mocks.getSchedule.mockResolvedValue({
      ...snapshot,
      days: snapshot.days.map((day: any, i: number) =>
        i === 2 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-2' } : day
      ),
    });
    fireEvent.click(action);
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(1);
  });

  it('returns to the selected replacement detail when recovery is closed before mutation', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan({ id: 'original', name: 'Lasagna' }),
              occurrenceId: 'occ-2',
            }
          : day
      ),
    });
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(await screen.findByTestId('action-add-to-day'));
    fireEvent.click(await screen.findByTestId('recovery-close'));
    expect(await screen.findByTestId('recipe-detail-name')).toHaveTextContent('Chicken Soup');
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('retains acknowledged recovery through a rejected replacement and confirms the final result', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan({ id: 'original', name: 'Lasagna' }),
              occurrenceId: 'occ-2',
            }
          : day
      ),
    });
    mocks.movePost.mockImplementation(async () => {
      mocks.getSchedule.mockResolvedValue(base);
      return {
        data: {
          moved: true,
          sourceDate: '2026-05-06',
          destinationDate: '2026-05-18',
          scheduledWeekOffset: 2,
          refreshComplete: true,
          message: 'Full week',
        },
      };
    });
    mocks.assignRecipeToDay.mockRejectedValueOnce({ responseStatusCode: 400 });
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(await screen.findByTestId('action-add-to-day'));
    fireEvent.click(await screen.findByTestId('recovery-action-next-week'));
    await waitFor(() => expect(mocks.movePost).toHaveBeenCalledTimes(1));
    mocks.getSchedule.mockResolvedValue(base);
    fireEvent.click(await screen.findByTestId('recovery-retry-save'));
    await waitFor(() => expect(mocks.push).toHaveBeenCalled());
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sessionStorage.getItem('wfs.planning-result')!)).toMatchObject({
      recipeId: makeRecipeDetail().id,
      original: { recipeName: 'Lasagna', destinationDate: '2026-05-18' },
    });
  });

  it('resolves authoritative reference for a valid legacy target before saving', async () => {
    mocks.setSearchParams('addToDay=2&weekOffset=0&open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(await screen.findByTestId('action-add-to-day'));
    await waitFor(() =>
      expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
        0,
        2,
        expect.anything(),
        '2026-05-04',
        true
      )
    );
  });

  it.each([1, 2, 3, 4])(
    'preserves status %i while classifying an occupied target',
    async (status) => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, index: number) =>
          index === 2
            ? {
                ...day,
                status,
                occurrenceId: 'occ-2',
                plan: mealDayPlan({
                  id: '22222222-2222-2222-2222-222222222222',
                  name: 'Original supper',
                }),
              }
            : day
        ),
      });
      mocks.setSearchParams(
        'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      const planAction = await screen.findByTestId('action-add-to-day');
      const expectedLabel =
        status === 2 ? 'Plan for another day' : status === 4 ? 'Open voting in Planner' : 'May 6';
      await waitFor(() => expect(planAction).toHaveTextContent(expectedLabel));
      fireEvent.click(planAction);
      if (status === 1)
        expect(await screen.findByTestId('recovery-dialog-title')).toBeInTheDocument();
      else if (status === 2) {
        expect(await screen.findByRole('status')).toHaveTextContent('Prepared for Wed, May 6');
        expect(screen.getByTestId('action-open-day-in-planner')).toHaveTextContent(
          'Open Wed, May 6 in Planner'
        );
        expect(screen.queryByTestId('recovery-dialog-title')).not.toBeInTheDocument();
      } else if (status === 4) {
        expect(await screen.findByRole('status')).toHaveTextContent(
          'Your household is still voting on Wed, May 6.'
        );
        expect(screen.getByTestId('action-plan-another-day')).toHaveTextContent(
          'Plan for another day'
        );
        expect(screen.queryByTestId('recovery-dialog-title')).not.toBeInTheDocument();
      } else {
        expect(await screen.findByRole('alert')).toHaveTextContent('Your plan changed');
        expect(screen.queryByTestId('recovery-dialog-title')).not.toBeInTheDocument();
      }
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    }
  );

  it('shows Tonight before activation and never writes on opening or cancelling Change day', async () => {
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    expect(await screen.findByTestId('action-add-to-day')).toHaveTextContent('May 4');
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('action-change-day'));
    expect(await screen.findByTestId('planning-day-chooser')).toHaveTextContent('May 4');
    fireEvent.click(screen.getByTestId('planning-day-close'));
    expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4');
    expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent('Chicken Soup');
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it('offers a compact Era 3 chooser with a top-right close, week range navigation and no bottom Cancel', async () => {
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(await screen.findByTestId('action-change-day'));
    const chooser = await screen.findByTestId('planning-day-chooser');
    expect(chooser).toHaveClass('bg-cream', 'border-chrome-line');
    expect(screen.queryByTestId('planning-day-cancel')).not.toBeInTheDocument();
    expect(within(chooser).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    const close = screen.getByTestId('planning-day-close');
    expect(close).toHaveAccessibleName('Close');
    expect(close).toHaveClass('h-[48px]', 'w-[48px]');
    expect(screen.getByTestId('planning-week-previous')).toHaveAccessibleName('Previous week');
    expect(screen.getByTestId('planning-week-next')).toHaveAccessibleName('Next week');
    expect(screen.getByTestId('planning-week-range')).toHaveTextContent(/May\s*4\D+10/);
    fireEvent.click(screen.getByTestId('planning-week-next'));
    await waitFor(() =>
      expect(screen.getByTestId('planning-week-range')).toHaveTextContent(/May\s*11\D+17/)
    );
    fireEvent.click(close);
    expect(screen.queryByTestId('planning-day-chooser')).not.toBeInTheDocument();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it('returns Cancel focus to the same Change day trigger while target invalidation is still refreshing', async () => {
    const base = await mocks.getSchedule();
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4'));
    const change = screen.getByTestId('action-change-day');
    change.focus();
    fireEvent.click(change);
    expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
    screen.getByTestId('planning-day-close').focus();
    let finish!: (value: typeof base) => void;
    const refreshed = new Promise<typeof base>((resolve) => {
      finish = resolve;
    });
    mocks.getSchedule.mockReturnValue(refreshed);
    try {
      await act(async () => {
        useWeekStore.setState((state) => ({ schedule: [...state.schedule] }));
      });
      expect(screen.getByTestId('action-add-to-day')).toBeDisabled();
      fireEvent.click(screen.getByTestId('planning-day-close'));
      expect(screen.queryByTestId('planning-day-chooser')).not.toBeInTheDocument();
      expect(change).toHaveFocus();
      expect(screen.getByTestId('action-change-day')).toBe(change);
      expect(change).toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(change);
      expect(screen.queryByTestId('planning-day-chooser')).not.toBeInTheDocument();
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      await act(async () => {
        finish(base);
      });
      await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toBeEnabled());
      expect(screen.getByTestId('action-change-day')).toBe(change);
      expect(change).toHaveFocus();
      expect(change).not.toHaveAttribute('aria-disabled', 'true');
      fireEvent.click(change);
      expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('planning-day-close'));
      expect(change).toHaveFocus();
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        finish(base);
      });
    }
  });
  it('shows the next ordinary empty proposal and saves only the selected alternate date', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 0 ? { ...day, plan: mealDayPlan({ id: 'original' }), occurrenceId: 'occ-0' } : day
      ),
    });
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    expect(await screen.findByTestId('action-add-to-day')).toHaveTextContent('May 5');
    fireEvent.click(screen.getByTestId('action-change-day'));
    fireEvent.click(await screen.findByTestId('planning-day-4'));
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8'));
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    await waitFor(() =>
      expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
        0,
        4,
        expect.anything(),
        '2026-05-04',
        true
      )
    );
  });
  it('offers Planned navigation for the identical dated recipe without a write', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-2' } : day
      ),
    });
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    expect(await screen.findByTestId('action-planned')).toHaveTextContent('May 6');
    expect(screen.queryByTestId('action-change-day')).not.toBeInTheDocument();
    expect(screen.getByTestId('recipe-planning-actions')).not.toHaveTextContent('Already planned');
    fireEvent.click(screen.getByTestId('action-planned'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it.each([2, 4])(
    'shows calm status guidance and omits date arrows for a same-recipe status %i target',
    async (mealStatus) => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 2
            ? {
                ...day,
                plan: mealDayPlan(makeRecipeDetail()),
                occurrenceId: 'occ-2',
                status: mealStatus,
                ...(mealStatus === 2 ? { preparation: { preparedOn: '2026-05-05' } } : {}),
              }
            : day
        ),
      });
      mocks.setSearchParams(
        'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      if (mealStatus === 2) {
        await waitFor(() =>
          expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('Plan for another day')
        );
        expect(screen.getByRole('status')).toHaveTextContent('Prepared on Tue, May 5');
        expect(screen.getByTestId('action-open-day-in-planner')).toHaveTextContent(
          'Open Wed, May 6 in Planner'
        );
      } else {
        await waitFor(() =>
          expect(screen.getByTestId('action-add-to-day')).toHaveTextContent(
            'Open voting in Planner'
          )
        );
        expect(screen.getByRole('status')).toHaveTextContent(
          'Your household is still voting on Wed, May 6.'
        );
        expect(screen.getByTestId('action-plan-another-day')).toHaveTextContent(
          'Plan for another day'
        );
      }
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByTestId('action-planned')).not.toBeInTheDocument();
      expect(screen.queryByTestId('action-change-day')).not.toBeInTheDocument();
      expect(screen.getByTestId('action-cooks-mode')).toBeEnabled();
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    }
  );

  it('hides the prepared banner in RecipeDetailSheet once past the planned meal date while preserving recovery actions', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      calendar: {
        ...base.calendar,
        today: '2026-05-07',
      },
      days: base.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan(makeRecipeDetail()),
              occurrenceId: 'occ-2',
              status: 2,
              preparation: { preparedOn: '2026-05-05', preparedAtUtc: '2026-05-05T22:00:00Z' },
            }
          : day
      ),
    });
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() =>
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('Plan for another day')
    );
    expect(screen.getByTestId('action-open-day-in-planner')).toHaveTextContent(
      'Open Wed, May 6 in Planner'
    );
    expect(screen.queryByTestId('recipe-planning-status-banner')).not.toBeInTheDocument();
  });
  it('retires a chosen identical target when the existing schedule signal changes', async () => {
    const base = await mocks.getSchedule();
    const assigned = {
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-2' } : day
      ),
    };
    mocks.getSchedule.mockResolvedValue(assigned);
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(await screen.findByTestId('action-change-day'));
    fireEvent.click(await screen.findByTestId('planning-day-2'));
    expect(await screen.findByTestId('action-planned')).toBeInTheDocument();
    const changed = {
      ...assigned,
      days: assigned.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan({
                id: '22222222-2222-2222-2222-222222222222',
                name: 'Replacement',
              }),
              occurrenceId: 'occ-2',
            }
          : day
      ),
    };
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    mocks.getSchedule.mockImplementation(() => gate.then(() => changed));
    await act(async () => useWeekStore.setState((state) => ({ schedule: [...state.schedule] })));
    expect(screen.queryByTestId('action-planned')).not.toBeInTheDocument();
    expect(screen.queryByTestId('recipe-portion-context')).not.toBeInTheDocument();
    expect(mocks.ingredientProjectionRead).toHaveBeenLastCalledWith(
      '11111111-1111-1111-1111-111111111111',
      { context: 'proposed', supperDate: '2026-05-06' }
    );
    expect(screen.getByTestId('action-add-to-day')).toBeDisabled();
    expect(screen.queryByTestId('action-change-day')).not.toBeInTheDocument();
    await act(async () => finish());
    expect(screen.queryByTestId('action-planned')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it('keeps the dated reading context through a failed recheck and retry', async () => {
    const base = await mocks.getSchedule();
    const assigned = {
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-2' } : day
      ),
    };
    mocks.getSchedule.mockResolvedValue(assigned);
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    expect(await screen.findByTestId('action-planned')).toBeInTheDocument();
    mocks.getSchedule.mockRejectedValue(new Error('Schedule unavailable'));
    await act(async () => useWeekStore.setState((state) => ({ schedule: [...state.schedule] })));
    await waitFor(() =>
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('Retry check')
    );
    expect(screen.queryByTestId('recipe-portion-context')).not.toBeInTheDocument();
    expect(mocks.ingredientProjectionRead).toHaveBeenLastCalledWith(
      '11111111-1111-1111-1111-111111111111',
      { context: 'proposed', supperDate: '2026-05-06' }
    );
    expect(screen.queryByTestId('action-planned')).not.toBeInTheDocument();
    expect(screen.getByTestId('action-cooks-mode')).toBeDisabled();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    const changed = {
      ...assigned,
      days: assigned.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan({
                id: '22222222-2222-2222-2222-222222222222',
                name: 'Replacement',
              }),
              occurrenceId: 'occ-2',
            }
          : day
      ),
    };
    mocks.getSchedule.mockResolvedValue(changed);
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    expect(screen.queryByTestId('recipe-portion-context')).not.toBeInTheDocument();
    expect(mocks.ingredientProjectionRead).toHaveBeenLastCalledWith(
      '11111111-1111-1111-1111-111111111111',
      { context: 'proposed', supperDate: '2026-05-06' }
    );
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    expect(screen.queryByTestId('action-planned')).not.toBeInTheDocument();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it('keeps the dated reading context when Planned navigation finds a changed meal', async () => {
    const base = await mocks.getSchedule();
    const assigned = {
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-2' } : day
      ),
    };
    mocks.getSchedule.mockResolvedValue(assigned);
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    const planned = await screen.findByTestId('action-planned');
    const changed = {
      ...assigned,
      days: assigned.days.map((day: any, i: number) =>
        i === 2
          ? {
              ...day,
              plan: mealDayPlan({
                id: '22222222-2222-2222-2222-222222222222',
                name: 'Replacement',
              }),
              occurrenceId: 'occ-2',
            }
          : day
      ),
    };
    mocks.getSchedule.mockResolvedValue(changed);
    fireEvent.click(planned);
    await waitFor(() =>
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('Retry check')
    );
    expect(screen.queryByTestId('recipe-portion-context')).not.toBeInTheDocument();
    expect(mocks.ingredientProjectionRead).toHaveBeenLastCalledWith(
      '11111111-1111-1111-1111-111111111111',
      { context: 'proposed', supperDate: '2026-05-06' }
    );
    expect(screen.queryByTestId('action-planned')).not.toBeInTheDocument();
    expect(screen.getByTestId('action-cooks-mode')).toBeDisabled();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it('asks before replacing a named non-cooking plan and declining writes nothing', async () => {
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
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    const planAction = await screen.findByTestId('action-add-to-day');
    await waitFor(() => expect(planAction).toBeEnabled());
    fireEvent.click(planAction);
    expect(await screen.findByTestId('non-cooking-confirmation')).toHaveTextContent(
      'Birthday dinner'
    );
    fireEvent.click(screen.getByTestId('non-cooking-cancel'));
    expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent('Chicken Soup');
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('retires a delayed recommendation after an explicit day is chosen', async () => {
    const base = await mocks.getSchedule();
    let finish!: (value: any) => void;
    mocks.getSchedule.mockResolvedValueOnce(base).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    fireEvent.click(await screen.findByTestId('action-change-day'));
    fireEvent.click(await screen.findByTestId('planning-day-4'));
    await act(async () => finish(base));
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8'));
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });
  it('keeps the explicit future target while recommendation is unnecessary', async () => {
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockImplementation(async (offset: number) => ({
      ...base,
      days: base.days.map((day: any, i: number) => ({
        ...day,
        date: new Date(Date.parse('2026-05-04T00:00:00Z') + (offset * 7 + i) * 86400000)
          .toISOString()
          .slice(0, 10),
      })),
    }));
    mocks.setSearchParams(
      'addToDay=2&weekOffset=2&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() =>
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 20')
    );
    fireEvent.click(screen.getByTestId('action-add-to-day'));
    await waitFor(() =>
      expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
        2,
        2,
        expect.anything(),
        '2026-05-04',
        true
      )
    );
  });

  it('never reconciles a departed recipe save as the next recipe’s result', async () => {
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    mocks.assignRecipeToDay.mockRejectedValueOnce(new Error('Reply lost'));
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(await screen.findByTestId('action-add-to-day'));
    await screen.findByText(/Activate again to check/);
    fireEvent.click(screen.getByTestId('action-close-sheet'));
    const base = await mocks.getSchedule();
    mocks.getSchedule.mockResolvedValue({
      ...base,
      days: base.days.map((day: any, i: number) =>
        i === 2 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-2' } : day
      ),
    });
    mocks.getRecipe.mockResolvedValue(
      makeRecipeDetail({ id: '22222222-2222-2222-2222-222222222222', name: 'Recipe B' })
    );
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=22222222-2222-2222-2222-222222222222'
    );
    await act(async () => {
      view!.rerender(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6'));
    fireEvent.click(await screen.findByTestId('action-add-to-day'));
    await waitFor(() => expect(screen.getByTestId('recovery-dialog-title')).toBeInTheDocument());
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(1);
  });

  it('uses its authoritative calendar read even when an unrelated store refresh was retired', async () => {
    const retired = vi
      .spyOn(useWeekStore.getState(), 'ensureCalendar')
      .mockRejectedValue(new Error('Global calendar read retired'));
    try {
      mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    } finally {
      retired.mockRestore();
    }
  });

  it('retires an open non-cooking consent when the external dated target changes', async () => {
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
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    let view: ReturnType<typeof render>;
    await act(async () => {
      view = render(<UnifiedRecipesPage />);
    });
    const addToDay = await screen.findByTestId('action-add-to-day');
    await waitFor(() => expect(addToDay).toHaveTextContent('May 6'));
    fireEvent.click(addToDay);
    await screen.findByTestId('non-cooking-confirmation');
    mocks.setSearchParams(
      'addToDay=4&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      view!.rerender(<UnifiedRecipesPage />);
    });
    expect(screen.queryByTestId('non-cooking-confirmation')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8'));
    expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('does not retain a global-store Retry banner after its dated context was authoritatively read', async () => {
    const retired = vi
      .spyOn(useWeekStore.getState(), 'ensureCalendar')
      .mockRejectedValue(new Error('Global read retired'));
    try {
      mocks.setSearchParams(
        'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 6')
      );
      expect(
        within(screen.getByTestId('planning-mode-banner')).queryByRole('button', { name: 'Retry' })
      ).not.toBeInTheDocument();
    } finally {
      retired.mockRestore();
    }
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
          topPick: null,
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
    fireEvent.click(screen.getByTestId('browse-filter-goto'));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('recipes-clear-search'));
    expect(screen.getByTestId('recipe-search-input')).toHaveValue('');
    expect(screen.getByTestId('browse-filter-goto')).toHaveAttribute('aria-pressed', 'true');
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
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse({ topPick: null, results: [] }));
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
          topPick: null,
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
        topPick: null,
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
  // Group 5 route integration: real controller + sheet + existing slot guards.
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
      expect(mocks.replace).toHaveBeenCalledWith(
        '/planner?weekOffset=-1&referenceWeekStartDate=2026-05-04'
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
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
        );
      } else {
        fireEvent.click(screen.getByTestId('action-open-day-in-planner'));
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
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

  describe('automatic date freshness', () => {
    let elapsed = 0;
    let base: any;
    const open = 'open=11111111-1111-1111-1111-111111111111';
    beforeEach(async () => {
      elapsed = 0;
      vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
      base = await mocks.getSchedule();
      mocks.getSchedule.mockClear();
      mocks.setSearchParams(open);
    });
    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });
    const rollover = () => {
      elapsed = 43200001;
      mocks.getSchedule.mockResolvedValue({
        ...base,
        calendar: {
          ...base.calendar,
          today: '2026-05-05',
          capturedAtUtc: '2026-05-05T00:00:01Z',
          nextDayAtUtc: '2026-05-06T00:00:00Z',
        },
      });
    };
    const mount = async () => {
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
      );
    };

    it('refreshes an open automatic suggestion at the authoritative boundary', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4');
      rollover();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(43200001);
      });
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 5');
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });

    it.each(['focus', 'visibilitychange'])(
      'refreshes on %s after suspended elapsed time',
      async (event) => {
        await mount();
        rollover();
        await act(async () => {
          (event === 'focus' ? window : document).dispatchEvent(new Event(event));
        });
        await waitFor(() =>
          expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 5')
        );
        expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      }
    );

    it('requires another activation when midnight passes just before the click', async () => {
      await mount();
      rollover();
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 5')
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() =>
        expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
          0,
          1,
          expect.anything(),
          '2026-05-04',
          true
        )
      );
    });

    it('blocks a fresh-calendar failure before a new automatic write', async () => {
      await mount();
      mocks.getSchedule.mockRejectedValue(new Error('Calendar offline'));
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() =>
        expect(screen.getByTestId('recipe-planning-actions')).toHaveTextContent(
          /could not confirm|retry/i
        )
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });

    it.each(['rejected', 'absent'])(
      'turns a %s target reread into read retry rather than another dated save',
      async (result) => {
        await mount();
        mocks.getSchedule.mockResolvedValueOnce(base);
        if (result === 'rejected')
          mocks.getSchedule.mockRejectedValueOnce(new Error('Target read offline'));
        else mocks.getSchedule.mockResolvedValueOnce({ ...base, days: [] });
        fireEvent.click(screen.getByTestId('action-add-to-day'));
        await waitFor(() =>
          expect(screen.getByTestId('action-add-to-day')).toHaveAccessibleName('Retry check')
        );
        expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      }
    );

    it('does not revive a cached expired calendar reply on resume', async () => {
      await mount();
      elapsed = 43200001;
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveAccessibleName('Retry check')
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });

    it('keeps a still-future displayed date usable after a fresh coherent check', async () => {
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 0 ? { ...day, removalToken: 'occupied' } : day
        ),
      });
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 5')
      );
      rollover();
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() =>
        expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
          0,
          1,
          expect.anything(),
          '2026-05-04',
          true
        )
      );
    });

    it('does not publish a scan completed after its calendar anchor expired', async () => {
      let release!: (value: any) => void;
      let held = false;
      mocks.getSchedule.mockImplementation(async () => {
        if (!held) {
          held = true;
          return base;
        }
        return new Promise((resolve) => {
          release = resolve;
        });
      });
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() => expect(release).toBeTypeOf('function'));
      rollover();
      await act(async () => {
        release(base);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 5')
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });

    it.each(['route', 'chooser'])('preserves an explicit historical %s date', async (origin) => {
      rollover();
      if (origin === 'route')
        mocks.setSearchParams(open + '&addToDay=0&weekOffset=0&referenceWeekStartDate=2026-05-04');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      if (origin === 'chooser') {
        fireEvent.click(await screen.findByTestId('action-change-day'));
        fireEvent.click(await screen.findByTestId('planning-day-0'));
      }
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
      );
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() =>
        expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
          0,
          0,
          expect.anything(),
          '2026-05-04',
          true
        )
      );
    });

    it('blocks new saves while refreshing after an uncertain write is confirmed absent', async () => {
      await mount();
      mocks.assignRecipeToDay.mockRejectedValueOnce(new Error('Reply lost'));
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await screen.findByRole('alert');
      let release!: (value: any) => void;
      mocks.getSchedule.mockResolvedValueOnce(base).mockImplementation(
        () =>
          new Promise((resolve) => {
            release = resolve;
          })
      );
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() => expect(release).toBeTypeOf('function'));
      expect(screen.getByTestId('action-add-to-day')).toBeDisabled();
      expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(1);
      mocks.getSchedule.mockResolvedValue(base);
      await act(async () => {
        release(base);
      });
      await waitFor(() => expect(screen.getByTestId('action-add-to-day')).toBeEnabled());
      expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(1);
    });

    it('does not abort an unresolved initial target scan when a week update arrives during recipe editing', async () => {
      let releaseFirstRead!: (value: any) => void;
      mocks.getSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseFirstRead = resolve;
          })
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() => expect(releaseFirstRead).toBeTypeOf('function'));
      expect(mocks.getSchedule).toHaveBeenCalledTimes(1);
      await act(async () => {
        useWeekStore.setState({
          ingredientProjectionUpdate: { weekStartDate: '2026-05-04', sequence: 1 },
        });
      });
      expect(mocks.getSchedule).toHaveBeenCalledTimes(1);
      await act(async () => {
        releaseFirstRead(base);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
      );
    });

    it('checks an uncertain automatic write on its original date after midnight', async () => {
      await mount();
      mocks.assignRecipeToDay.mockRejectedValueOnce(new Error('Reply lost'));
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await screen.findByRole('alert');
      rollover();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        calendar: {
          ...base.calendar,
          today: '2026-05-05',
          capturedAtUtc: '2026-05-05T12:00:00Z',
          nextDayAtUtc: '2026-05-06T00:00:00Z',
        },
        days: base.days.map((day: any, i: number) =>
          i === 0 ? { ...day, plan: mealDayPlan(makeRecipeDetail()), occurrenceId: 'occ-0' } : day
        ),
      });
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
      });
      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?success=1&dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
        )
      );
      expect(mocks.assignRecipeToDay).toHaveBeenCalledTimes(1);
    });
  });

  describe('search toolbar layout and dynamic fill-the-gap placeholder', () => {
    it('places Filters, Similar chip, and icon-only Clear on a single horizontal toolbar row', async () => {
      mocks.setSearchParams('similarTo=22222222-2222-2222-2222-222222222222');
      await act(async () => render(<UnifiedRecipesPage />));

      const toolbar = screen.getByTestId('recipes-search-toolbar');
      expect(toolbar.className).toContain('flex');
      expect(toolbar.className).toContain('items-center');

      const filtersBtn = within(toolbar).getByTestId('mobile-filters-button');
      const similarChip = within(toolbar).getByTestId('search-similar-chip-remove');
      const clearBtn = within(toolbar).getByTestId('recipes-clear-search');

      const children = Array.from(toolbar.children);
      expect(children.indexOf(filtersBtn)).toBeLessThan(children.indexOf(similarChip));
      expect(children.indexOf(similarChip)).toBeLessThan(children.indexOf(clearBtn));

      expect(clearBtn).toHaveAccessibleName('Clear search and browse');
      expect(clearBtn.textContent?.trim()).toBe('');
      expect(clearBtn.querySelector('svg')).toBeInTheDocument();
      expect(clearBtn.className).toContain('h-12');
      expect(clearBtn.className).toContain('w-12');
      expect(clearBtn.className).toContain('ml-auto');
    });

    it('uses the top getFillTheGap(0) suggestion as search placeholder and falls back safely', async () => {
      mocks.setSearchParams('');
      mocks.getFillTheGap.mockResolvedValueOnce([
        { id: 'sug-1', name: 'Thai Basil Chicken' },
        { id: 'sug-2', name: 'Lentil Soup' },
      ]);
      const view = render(<UnifiedRecipesPage />);
      await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalled());

      fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
      await waitFor(() => expect(mocks.getFillTheGap).toHaveBeenCalledWith(0));
      const input = screen.getByTestId('recipe-search-input');
      await waitFor(() => expect(input).toHaveAttribute('placeholder', 'Thai Basil Chicken'));
      expect(input).toHaveValue('');

      view.unmount();
      mocks.setSearchParams('referenceWeekStartDate=2026-05-04');
      mocks.getFillTheGap.mockReset().mockRejectedValueOnce(new Error('offline'));
      await act(async () => render(<UnifiedRecipesPage />));
      fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
      await waitFor(() => expect(mocks.getFillTheGap).toHaveBeenCalledWith(0, '2026-05-04'));
      const fallbackInput = await screen.findByTestId('recipe-search-input');
      await waitFor(() =>
        expect(fallbackInput).toHaveAttribute('placeholder', "Try 'Chicken' or 'Quick'…")
      );
      expect(fallbackInput).toHaveValue('');
    });
  });

  describe('meal-preserving PlanningDayChooser recovery', () => {
    it('preserves the chosen recipe when choosing another day from a pre-commit SkipRecoveryDialog conflict without flashing detail', async () => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, index: number) =>
          index === 2
            ? {
                ...day,
                plan: mealDayPlan({
                  id: '22222222-2222-2222-2222-222222222222',
                  name: 'Existing supper',
                }),
                occurrenceId: 'occ-2',
                status: 0,
              }
            : day
        ),
      });
      mocks.movePost.mockRejectedValueOnce({ responseStatusCode: 409 });
      mocks.setSearchParams(
        'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });

      const addBtn = await screen.findByTestId('action-add-to-day');
      await waitFor(() => expect(addBtn).toHaveTextContent('May 6'));
      fireEvent.click(addBtn);

      expect(await screen.findByTestId('recovery-dialog-title')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));

      const chooseBtn = await screen.findByTestId('recovery-choose-another-day');
      expect(screen.getByTestId('replacement-feedback')).toHaveTextContent(
        'Your plan on Wed, May 6 changed before anything was saved.'
      );
      fireEvent.click(chooseBtn);

      expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
      expect(screen.queryByTestId('recipe-detail-sheet')).not.toBeInTheDocument();

      fireEvent.click(await screen.findByTestId('planning-day-4'));
      expect(await screen.findByTestId('recipe-detail-sheet')).toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8')
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });

    it.each([2, 4])(
      'opens PlanningDayChooser with the retained recipe when activating Plan for another day on status %i',
      async (mealStatus) => {
        const base = await mocks.getSchedule();
        mocks.getSchedule.mockResolvedValue({
          ...base,
          days: base.days.map((day: any, index: number) =>
            index === 2
              ? {
                  ...day,
                  status: mealStatus,
                  plan: mealDayPlan({
                    id: '22222222-2222-2222-2222-222222222222',
                    name: 'Locked supper',
                  }),
                  occurrenceId: 'occ-2',
                }
              : day
          ),
        });
        mocks.setSearchParams(
          'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
        );
        await act(async () => {
          render(<UnifiedRecipesPage />);
        });

        const planAnotherBtn =
          mealStatus === 2
            ? await screen.findByTestId('action-add-to-day')
            : await screen.findByTestId('action-plan-another-day');
        await waitFor(() => expect(planAnotherBtn).toHaveTextContent('Plan for another day'));
        fireEvent.click(planAnotherBtn);

        expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
        fireEvent.click(await screen.findByTestId('planning-day-4'));
        await waitFor(() =>
          expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 8')
        );
        expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      }
    );

    it('adds a recipe directly to an occupied meal day via upsertSupperDish when intent=addDish', async () => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 2
            ? {
                ...day,
                plan: mealDayPlan({
                  id: '22222222-2222-2222-2222-222222222222',
                  name: 'Existing Supper',
                }),
                occurrenceId: 'occ-2',
              }
            : day
        ),
      });
      mocks.setSearchParams(
        'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&intent=addDish&open=11111111-1111-1111-1111-111111111111'
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });

      const addToDay = await screen.findByTestId('action-add-to-day');
      await waitFor(() => expect(addToDay).toHaveTextContent('May 6'));
      fireEvent.click(addToDay);

      await waitFor(() =>
        expect(mocks.upsertSupperDish).toHaveBeenCalledWith(
          '2026-05-06',
          '11111111-1111-1111-1111-111111111111',
          { occurrenceId: 'occ-2' }
        )
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
      );
    });

    it('adds a recipe directly to a chosen hosting occasion day via upsertSupperDish when intent=addDish', async () => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 2
            ? {
                ...day,
                removalToken: 'rem-occ-2',
                occurrenceId: 'occ-2',
                plan: {
                  kind: 'hosting',
                  occasionId: 'host-occ-2',
                  title: "Grandma's Birthday",
                  status: 'chosen',
                  canShare: true,
                  votedCount: 2,
                  voterCount: 2,
                  headcount: 4,
                  dishes: [
                    {
                      role: 'main',
                      recipe: {
                        id: '22222222-2222-2222-2222-222222222222',
                        name: 'Existing Supper',
                        mealTypes: ['Dinner'],
                        ingredients: [],
                      },
                    },
                  ],
                },
              }
            : day
        ),
      });
      mocks.setSearchParams(
        'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&intent=addDish&open=11111111-1111-1111-1111-111111111111'
      );
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });

      const addToDay = await screen.findByTestId('action-add-to-day');
      await waitFor(() => expect(addToDay).toHaveTextContent('May 6'));
      fireEvent.click(addToDay);

      await waitFor(() =>
        expect(mocks.upsertSupperDish).toHaveBeenCalledWith(
          '2026-05-06',
          '11111111-1111-1111-1111-111111111111',
          { occurrenceId: 'occ-2' }
        )
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
      );
    });

    it('adds the selected recipe to an Open hosting occasion vote when selecting it in PlanningDayChooser', async () => {
      mocks.addHostingCandidate.mockResolvedValue({ id: 'host-open-1', version: 2 });
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 3
            ? {
                ...day,
                occurrenceId: 'occ-open-entry',
                plan: {
                  kind: 'hosting',
                  occasionId: 'host-open-1',
                  title: "Grandma's Birthday",
                  status: 'open',
                  canShare: true,
                  votedCount: 1,
                  voterCount: 3,
                  headcount: 3,
                },
              }
            : day
        ),
      });
      mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });

      fireEvent.click(await screen.findByTestId('action-change-day'));
      const openHostingDay = await screen.findByTestId('planning-day-3');
      expect(openHostingDay).toHaveTextContent("Add to Grandma's Birthday's vote");
      fireEvent.click(openHostingDay);

      await waitFor(() =>
        expect(mocks.addHostingCandidate).toHaveBeenCalledWith(
          'host-open-1',
          '11111111-1111-1111-1111-111111111111',
          expect.any(String)
        )
      );
      await waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?weekOffset=0&referenceWeekStartDate=2026-05-04&hostingOccasion=host-open-1&hostingSheet=overview'
        )
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });

    it('opens AddOrReplaceSheet without Replace when selecting a Chosen hosting day in PlanningDayChooser', async () => {
      const base = await mocks.getSchedule();
      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 4
            ? {
                ...day,
                occurrenceId: 'occ-chosen-entry',
                plan: {
                  kind: 'hosting',
                  occasionId: 'host-chosen-1',
                  title: 'Friday Feast',
                  status: 'chosen',
                  canShare: true,
                  votedCount: 3,
                  voterCount: 3,
                  headcount: 4,
                  dishes: [
                    {
                      role: 'main',
                      recipe: {
                        id: '22222222-2222-2222-2222-222222222222',
                        name: 'Homemade Lasagna',
                        image: '',
                      },
                    },
                  ],
                },
              }
            : day
        ),
      });
      mocks.setSearchParams('open=11111111-1111-1111-1111-111111111111');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });

      fireEvent.click(await screen.findByTestId('action-change-day'));
      const chosenHostingDay = await screen.findByTestId('planning-day-4');
      expect(chosenHostingDay).toHaveTextContent("Add to Friday's supper");
      fireEvent.click(chosenHostingDay);

      const sheet = await screen.findByTestId('add-or-replace-sheet');
      expect(sheet).toBeInTheDocument();
      expect(screen.getByTestId('add-or-replace-add')).toBeInTheDocument();
      expect(screen.queryByTestId('add-or-replace-replace')).toBeNull();

      fireEvent.click(screen.getByTestId('add-or-replace-add'));
      await waitFor(() =>
        expect(mocks.upsertSupperDish).toHaveBeenCalledWith(
          '2026-05-08',
          '11111111-1111-1111-1111-111111111111',
          { occurrenceId: 'occ-chosen-entry' }
        )
      );
      expect(mocks.assignRecipeToDay).not.toHaveBeenCalled();
    });
  });
});
