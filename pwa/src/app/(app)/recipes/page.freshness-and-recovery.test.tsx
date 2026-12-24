import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

    it('preserves an explicit historical route date', async () => {
      rollover();
      mocks.setSearchParams(open + '&addToDay=0&weekOffset=0&referenceWeekStartDate=2026-05-04');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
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

    it('disables past empty chooser days while preserving an explicit historical occupied chooser date', async () => {
      rollover();
      const emptyView = await act(async () => render(<UnifiedRecipesPage />));
      fireEvent.click(await screen.findByTestId('action-change-day'));
      expect(await screen.findByTestId('planning-day-0')).toBeDisabled();
      expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 5');
      emptyView.unmount();

      mocks.getSchedule.mockResolvedValue({
        ...base,
        days: base.days.map((day: any, i: number) =>
          i === 0 ? { ...day, removalToken: 'occupied' } : day
        ),
      });
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      fireEvent.click(await screen.findByTestId('action-change-day'));
      fireEvent.click(await screen.findByTestId('planning-day-0'));
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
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

    it('does not abort an in-flight planner assignment when a background schedule update arrives during the slot check', async () => {
      mocks.setSearchParams(open + '&addToDay=0&weekOffset=0&referenceWeekStartDate=2026-05-04');
      await act(async () => {
        render(<UnifiedRecipesPage />);
      });
      await waitFor(() =>
        expect(screen.getByTestId('action-add-to-day')).toHaveTextContent('May 4')
      );
      expect(screen.getByTestId('action-add-to-day')).toBeEnabled();

      let releaseSlotCheck!: (value: any) => void;
      mocks.getSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseSlotCheck = resolve;
          })
      );

      fireEvent.click(screen.getByTestId('action-add-to-day'));
      await waitFor(() => expect(releaseSlotCheck).toBeTypeOf('function'));

      await act(async () => {
        useWeekStore.setState({
          ingredientProjectionUpdate: { weekStartDate: '2026-05-04', sequence: 1 },
          schedule: { ...base },
        });
      });

      await act(async () => {
        releaseSlotCheck(base);
      });

      await waitFor(() =>
        expect(mocks.assignRecipeToDay).toHaveBeenCalledWith(
          0,
          0,
          expect.anything(),
          '2026-05-04',
          true
        )
      );
      await waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?success=1&dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
        )
      );
    });
  });

  describe('search toolbar layout and dynamic fill-the-gap placeholder', () => {
    it('places Clear inline in the expanded search bar without a separate search sub-toolbar', async () => {
      mocks.setSearchParams('focus=search');
      await act(async () => render(<UnifiedRecipesPage />));

      const input = screen.getByTestId('recipe-search-input');
      fireEvent.change(input, { target: { value: 'soup' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(screen.queryByTestId('recipes-search-toolbar')).not.toBeInTheDocument();
      const clearBtn = await screen.findByTestId('recipes-clear-search');
      expect(clearBtn).toHaveAccessibleName('Clear search and browse');
      expect(clearBtn.textContent?.trim()).toBe('');
      expect(clearBtn.querySelector('svg')).toBeInTheDocument();
      expect(clearBtn.className).toContain('h-12');
      expect(clearBtn.className).toContain('w-12');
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
      await waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
        )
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
      await waitFor(() =>
        expect(mocks.push).toHaveBeenCalledWith(
          '/planner?success=1&dayIndex=2&weekOffset=0&referenceWeekStartDate=2026-05-04'
        )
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
