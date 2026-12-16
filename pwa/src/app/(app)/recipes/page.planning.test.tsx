import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';
import { resetOverlayHistoryForTests } from '@/lib/navigation/overlayHistory';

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

describe('RecipesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOverlayHistoryForTests();
    usePlannerStore.getState().setActiveTab('planner');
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
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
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

  it('restores grocery tab and calls router.replace on popstate from grocery-source detail', async () => {
    mocks.setSearchParams(
      'open=11111111-1111-1111-1111-111111111111&reviewAmounts=true&sourceGroceryWeekOffset=1&sourceGroceryReferenceWeekStartDate=2026-05-04'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    expect(await screen.findByTestId('recipe-detail-sheet')).toBeVisible();
    expect(window.history.state?.__wfsOverlay).toBeTruthy();

    act(() => {
      window.history.replaceState({}, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(usePlannerStore.getState().activeTab).toBe('grocery');
    expect(mocks.replace).toHaveBeenCalledWith(
      '/planner?weekOffset=1&referenceWeekStartDate=2026-05-04'
    );
  });

  it('waits for sentinel pop before calling router.replace when closing grocery-source detail via X', async () => {
    mocks.setSearchParams(
      'open=11111111-1111-1111-1111-111111111111&reviewAmounts=true&sourceGroceryWeekOffset=1&sourceGroceryReferenceWeekStartDate=2026-05-04'
    );
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    expect(await screen.findByTestId('recipe-detail-sheet')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-close-sheet'));

    expect(usePlannerStore.getState().activeTab).toBe('grocery');
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(mocks.replace).not.toHaveBeenCalled();

    act(() => {
      window.history.replaceState({}, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledTimes(1);
      expect(mocks.replace).toHaveBeenCalledWith(
        '/planner?weekOffset=1&referenceWeekStartDate=2026-05-04'
      );
    });
  });

  it('dismisses PlanningDayChooser before RecipeDetailSheet on sequential popstate', async () => {
    mocks.setSearchParams(
      'addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=11111111-1111-1111-1111-111111111111'
    );
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    fireEvent.click(await screen.findByTestId('action-change-day'));
    expect(await screen.findByTestId('planning-day-chooser')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('planning-day-chooser')).toBeNull());
    expect(screen.getByTestId('recipe-detail-sheet')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('recipe-detail-sheet')).toBeNull());
  });

  it('dismisses NonCookingReplacementConfirmation before RecipeDetailSheet on sequential popstate', async () => {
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

    const addToDay = await screen.findByTestId('action-add-to-day');
    await waitFor(() => expect(addToDay).toHaveTextContent('May 6'));
    fireEvent.click(addToDay);
    expect(await screen.findByTestId('non-cooking-confirmation')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('non-cooking-confirmation')).toBeNull());
    expect(screen.getByTestId('recipe-detail-sheet')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('recipe-detail-sheet')).toBeNull());
  });
});
