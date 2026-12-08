import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarContext } from '@/lib/deployment-calendar';
import type { GoToItem } from '@/lib/api/generated/models/index';
import { emptyPlan, mealPlan, mysteryPlan, notCookingPlan } from '@/lib/planner/supperPlan';

const mocks = vi.hoisted(() => {
  const calendar: CalendarContext = {
    timeZone: 'UTC',
    today: '2026-05-09',
    capturedAtUtc: '2026-05-09T12:00:00Z',
    currentWeekStartDate: '2026-05-04',
    referenceWeekStartDate: '2026-05-04',
    nextDayAtUtc: '2026-05-10T00:00:00Z',
  };

  return {
    calendar,
    bootstrapStatus: 'ready' as 'loading' | 'ready' | 'error',
    todayStatus: 0 as 0 | 2 | 3,
    todayLoading: false,
    activeGoto: null as GoToItem | null,
    activeGotoChecked: false,
    readyRecipeIds: new Set<string>(),
    loadActiveGoTo: vi.fn(),
    saveNonCookingDay: vi.fn(),
    weekState: {
      calendar: calendar as CalendarContext | null,
      schedule: [
        {
          date: '2026-05-09',
          status: 0,
          occurrenceId: 'occ-1',
          plan: { kind: 'empty' as const },
          recipe: null,
        },
      ] as Array<{
        date: string;
        status: number;
        occurrenceId: string | null;
        plan:
          | ReturnType<typeof emptyPlan>
          | ReturnType<typeof mealPlan>
          | ReturnType<typeof mysteryPlan>
          | ReturnType<typeof notCookingPlan>;
        recipe: { id: string; name: string; image: string } | null;
      }>,
      calendarIsFresh: vi.fn(() => true),
      ensureCalendar: vi.fn(async () => calendar),
      applySlotUpdate: vi.fn(),
      markOrderedIn: vi.fn(),
    },
  };
});

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    saveNonCookingDay: (...args: unknown[]) => mocks.saveNonCookingDay(...args),
  };
});

vi.mock('@/components/AppShellBootstrap', () => {
  const store = (selector: (s: { status: string }) => unknown) =>
    selector({ status: mocks.bootstrapStatus });
  store.getState = () => ({ status: mocks.bootstrapStatus });
  return { useShellBootstrapStore: store };
});

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: () => ({
    loadActiveGoTo: mocks.loadActiveGoTo,
    activeGoto: mocks.activeGoto,
    activeGotoChecked: mocks.activeGotoChecked,
  }),
}));

vi.mock('@/store/gotoStore', () => ({
  useGotoStore: (selector: (s: { readyRecipeIds: Set<string> }) => unknown) =>
    selector({ readyRecipeIds: mocks.readyRecipeIds }),
}));

vi.mock('@/store/weekStore', () => {
  const useWeekStore = () => mocks.weekState;
  useWeekStore.getState = () => mocks.weekState;
  return {
    useWeekStore,
    useTodayPlan: () => ({
      status: mocks.todayStatus,
      isLoading: mocks.todayLoading,
    }),
    selectTodayState: (state: typeof mocks.weekState) => {
      const slot = state.schedule[0];
      return {
        calendar: state.calendar,
        plan: slot?.plan ?? emptyPlan(),
        status: slot?.status ?? 0,
        occurrenceId: slot?.occurrenceId ?? null,
      };
    },
  };
});

import { useHomeTonightActions } from './useHomeTonightActions';

describe('useHomeTonightActions', () => {
  const push = vi.fn();
  const assignRecipe = vi.fn();
  const markOrderedIn = vi.fn();
  const sync = vi.fn(async () => {});
  const startAction = vi.fn(async () => {});
  const setRetryStart = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bootstrapStatus = 'ready';
    mocks.todayStatus = 0;
    mocks.todayLoading = false;
    mocks.activeGoto = null;
    mocks.activeGotoChecked = false;
    mocks.readyRecipeIds = new Set();
    mocks.loadActiveGoTo.mockResolvedValue(null);
    mocks.saveNonCookingDay.mockResolvedValue(undefined);
    mocks.weekState.calendar = mocks.calendar;
    mocks.weekState.calendarIsFresh.mockReturnValue(true);
    mocks.weekState.ensureCalendar.mockResolvedValue(mocks.calendar);
    mocks.weekState.schedule = [
      {
        date: '2026-05-09',
        status: 0,
        occurrenceId: 'occ-1',
        plan: emptyPlan(),
        recipe: null,
      },
    ];
  });

  function renderActions(overrides: Partial<Parameters<typeof useHomeTonightActions>[0]> = {}) {
    return renderHook(
      (props: Parameters<typeof useHomeTonightActions>[0]) => useHomeTonightActions(props),
      {
        initialProps: {
          router: { push } as unknown as Parameters<typeof useHomeTonightActions>[0]['router'],
          calendar: mocks.calendar,
          plan: emptyPlan(),
          assignRecipe,
          markOrderedIn,
          sync,
          startAction,
          setRetryStart,
          ...overrides,
        },
      }
    );
  }

  describe('bootstrap sync', () => {
    it('does not call sync when bootstrap is ready and calendar is present', () => {
      mocks.activeGotoChecked = true;
      renderActions();
      expect(sync).not.toHaveBeenCalled();
    });

    it('does not call sync while bootstrap is loading', () => {
      mocks.bootstrapStatus = 'loading';
      mocks.weekState.calendar = null;
      renderActions({ calendar: null });
      expect(sync).not.toHaveBeenCalled();
    });

    it('calls sync when bootstrap status is error', () => {
      mocks.bootstrapStatus = 'error';
      mocks.activeGotoChecked = true;
      renderActions();
      expect(sync).toHaveBeenCalledTimes(1);
    });

    it('calls sync when calendar is missing after bootstrap settles', () => {
      mocks.weekState.calendar = null;
      mocks.activeGotoChecked = true;
      renderActions({ calendar: null });
      expect(sync).toHaveBeenCalledTimes(1);
    });
  });

  describe('loadActiveGoTo and SSE recipe_ready', () => {
    it('loads active GOTO when empty tonight and not yet checked', async () => {
      const gotoItem: GoToItem = {
        recipeId: 'goto-1',
        description: 'Pasta Bake',
        imageUrl: '/pasta.jpg',
        status: 'ready',
      };
      mocks.loadActiveGoTo.mockResolvedValueOnce(gotoItem);

      const { result } = renderActions();

      await waitFor(() => {
        expect(result.current.hasCheckedActive).toBe(true);
      });
      expect(mocks.loadActiveGoTo).toHaveBeenCalledTimes(1);
      expect(result.current.gotoRecipeId).toBe('goto-1');
      expect(result.current.gotoDescription).toBe('Pasta Bake');
      expect(result.current.gotoImageUrl).toBe('/pasta.jpg');
      expect(result.current.gotoStatus).toBe('ready');
    });

    it('re-fetches active GOTO when SSE recipe_ready fires for a pending GOTO', async () => {
      mocks.activeGoto = {
        recipeId: 'goto-1',
        description: 'Pasta Bake',
        imageUrl: null,
        status: 'pending',
      };
      mocks.activeGotoChecked = true;
      const readyGoto: GoToItem = {
        recipeId: 'goto-1',
        description: 'Pasta Bake',
        imageUrl: '/ready.jpg',
        status: 'ready',
      };
      mocks.loadActiveGoTo.mockResolvedValueOnce(readyGoto);

      const { result, rerender } = renderActions();
      expect(mocks.loadActiveGoTo).not.toHaveBeenCalled();

      mocks.readyRecipeIds = new Set(['goto-1']);
      rerender({
        router: { push } as unknown as Parameters<typeof useHomeTonightActions>[0]['router'],
        calendar: mocks.calendar,
        plan: emptyPlan(),
        assignRecipe,
        markOrderedIn,
        sync,
        startAction,
        setRetryStart,
      });

      await waitFor(() => {
        expect(result.current.gotoStatus).toBe('ready');
      });
      expect(mocks.loadActiveGoTo).toHaveBeenCalledTimes(1);
      expect(result.current.gotoImageUrl).toBe('/ready.jpg');
    });
  });

  describe('handleCookMode', () => {
    it('opens cook mode for the matching targetRecipeId or primary uncooked dish', () => {
      const mainRecipe = { id: 'main-1', name: 'Roast Chicken', image: '' };
      const sideRecipe = { id: 'side-1', name: 'Salad', image: '' };
      const plan = {
        kind: 'meal' as const,
        dishes: [
          { role: 'main' as const, recipe: mainRecipe },
          { role: 'side' as const, recipe: sideRecipe },
        ],
      };
      mocks.weekState.schedule = [
        {
          date: '2026-05-09',
          status: 0,
          occurrenceId: 'occ-99',
          plan,
          recipe: mainRecipe,
        },
      ];

      const { result } = renderActions({ plan });

      act(() => {
        result.current.handleCookMode('side-1');
      });

      expect(result.current.showCooksMode).toBe(true);
      expect(result.current.cookingRecipe).toEqual(sideRecipe);
      expect(result.current.cookingContext).toEqual({
        context: 'assigned',
        supperDate: '2026-05-09',
        occurrenceId: 'occ-99',
      });

      act(() => {
        result.current.closeCooksMode();
      });
      expect(result.current.showCooksMode).toBe(false);
    });

    it('omits assigned context and syncs today silently when occurrenceId is not yet populated', () => {
      const mainRecipe = { id: 'main-1', name: 'Roast Chicken', image: '' };
      const plan = mealPlan(mainRecipe);
      const syncToday = vi.fn().mockResolvedValue(undefined);
      (mocks.weekState as Record<string, unknown>).syncToday = syncToday;
      mocks.weekState.schedule = [
        {
          date: '2026-05-09',
          status: 0,
          occurrenceId: null,
          plan,
          recipe: mainRecipe,
        },
      ];

      const { result } = renderActions({ plan });

      act(() => {
        result.current.handleCookMode();
      });

      expect(result.current.showCooksMode).toBe(true);
      expect(result.current.cookingRecipe).toEqual(mainRecipe);
      expect(result.current.cookingContext).toBeUndefined();
      expect(syncToday).toHaveBeenCalledWith({ silent: true });
    });
  });

  describe('replaceMysteryWithTakeOut', () => {
    it('saves order_in and applies slot update when tonight is mystery', async () => {
      const mPlan = mysteryPlan();
      mocks.weekState.schedule = [
        {
          date: '2026-05-09',
          status: 3,
          occurrenceId: null,
          plan: mPlan,
          recipe: null,
        },
      ];

      const { result } = renderActions({ plan: mPlan });

      await act(async () => {
        await result.current.replaceMysteryWithTakeOut();
      });

      expect(mocks.saveNonCookingDay).toHaveBeenCalledWith('2026-05-09', {
        kind: 'order_in',
        customLabel: null,
      });
      expect(mocks.weekState.applySlotUpdate).toHaveBeenCalledWith({
        date: '2026-05-09',
        plan: notCookingPlan({ kind: 'order_in', customLabel: null }),
        status: 3,
      });
      expect(result.current.takeOutPending).toBe(false);
      expect(result.current.takeOutError).toBeNull();
    });

    it('syncs and sets takeOutError when saving mystery take-out fails', async () => {
      const mPlan = mysteryPlan();
      mocks.weekState.schedule = [
        {
          date: '2026-05-09',
          status: 3,
          occurrenceId: null,
          plan: mPlan,
          recipe: null,
        },
      ];
      mocks.saveNonCookingDay.mockRejectedValueOnce(new Error('network error'));

      const { result } = renderActions({ plan: mPlan });

      await act(async () => {
        await result.current.replaceMysteryWithTakeOut();
      });

      expect(sync).toHaveBeenCalledTimes(1);
      expect(result.current.takeOutError).toEqual({
        date: '2026-05-09',
        recipe: null,
        planKind: 'mystery',
      });
      expect(result.current.takeOutPending).toBe(false);
    });
  });

  describe('handleConfirmGoto and handleDiscover', () => {
    it('assigns the active GOTO recipe when gotoRecipeId exists', () => {
      mocks.activeGoto = {
        recipeId: 'goto-1',
        description: 'Family Lasagna',
        imageUrl: '/lasagna.jpg',
        status: 'ready',
      };
      mocks.activeGotoChecked = true;

      const { result } = renderActions();

      act(() => {
        result.current.handleConfirmGoto();
      });

      expect(assignRecipe).toHaveBeenCalledWith({
        id: 'goto-1',
        name: 'Family Lasagna',
        image: '/lasagna.jpg',
      });
    });

    it('opens quick_find when gotoRecipeId is missing', () => {
      mocks.activeGotoChecked = true;
      const { result } = renderActions();

      act(() => {
        result.current.handleConfirmGoto();
      });

      expect(startAction).toHaveBeenCalledWith('quick_find');
    });

    it('opens quick_find on mystery night and navigates to today search otherwise', async () => {
      const { result: mysteryResult } = renderActions({ plan: mysteryPlan() });
      act(() => {
        mysteryResult.current.handleDiscover();
      });
      expect(startAction).toHaveBeenCalledWith('quick_find');

      const { result: emptyResult } = renderActions({ plan: emptyPlan() });
      await act(async () => {
        emptyResult.current.handleDiscover();
      });
      expect(setRetryStart).toHaveBeenCalledWith(null);
      expect(push).toHaveBeenCalledWith(
        '/recipes?focus=search&addToDay=5&weekOffset=0&referenceWeekStartDate=2026-05-04'
      );
    });
  });

  describe('handleOrderIn and openTodaySearch', () => {
    it('marks ordered in directly when no currentRecipe exists', async () => {
      const { result } = renderActions({ plan: emptyPlan() });

      await act(async () => {
        await result.current.handleOrderIn();
      });

      expect(markOrderedIn).toHaveBeenCalledWith(mocks.calendar);
    });

    it('sets takeOutPending while empty-night handleOrderIn is in flight and clears on resolve or failure', async () => {
      let resolveCal!: (c: typeof mocks.calendar) => void;
      mocks.weekState.calendarIsFresh.mockReturnValue(false);
      mocks.weekState.ensureCalendar.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveCal = resolve;
          })
      );

      const { result } = renderActions({ plan: emptyPlan() });
      expect(result.current.takeOutPending).toBe(false);

      let orderPromise!: Promise<void>;
      act(() => {
        orderPromise = result.current.handleOrderIn();
      });
      expect(result.current.takeOutPending).toBe(true);

      await act(async () => {
        resolveCal(mocks.calendar);
        await orderPromise;
      });
      expect(result.current.takeOutPending).toBe(false);

      let rejectCal!: (err: Error) => void;
      mocks.weekState.ensureCalendar.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectCal = reject;
          })
      );
      act(() => {
        orderPromise = result.current.handleOrderIn();
      });
      expect(result.current.takeOutPending).toBe(true);

      await act(async () => {
        rejectCal(new Error('offline'));
        await orderPromise;
      });
      expect(result.current.takeOutPending).toBe(false);
    });

    it('opens step1 recovery when a recipe is planned', async () => {
      const recipe = { id: 'r1', name: 'Soup', image: '' };
      const { result } = renderActions({ plan: mealPlan(recipe) });

      await act(async () => {
        await result.current.handleOrderIn();
      });

      expect(startAction).toHaveBeenCalledWith('step1');
      expect(markOrderedIn).not.toHaveBeenCalled();
    });

    it('delegates to replaceMysteryWithTakeOut on mystery night', async () => {
      const mPlan = mysteryPlan();
      mocks.weekState.schedule = [
        {
          date: '2026-05-09',
          status: 3,
          occurrenceId: null,
          plan: mPlan,
          recipe: null,
        },
      ];

      const { result } = renderActions({ plan: mPlan });

      await act(async () => {
        await result.current.handleOrderIn();
      });

      expect(mocks.saveNonCookingDay).toHaveBeenCalledTimes(1);
    });

    it('sets retryStart when ensureCalendar fails in handleDiscover / openTodaySearch', async () => {
      mocks.weekState.ensureCalendar.mockRejectedValueOnce(new Error('calendar failed'));
      const { result } = renderActions({ plan: emptyPlan() });

      await act(async () => {
        result.current.handleDiscover();
      });

      expect(push).not.toHaveBeenCalled();
      expect(setRetryStart).toHaveBeenCalledWith(expect.any(Function));
    });

    it('preserves activeGoto status when activeGoto is already populated even before checked flag flips', () => {
      mocks.activeGoto = {
        recipeId: 'goto-1',
        description: 'Family Lasagna',
        imageUrl: '/lasagna.jpg',
        status: 'ready',
      };
      mocks.activeGotoChecked = false;
      mocks.todayLoading = true;

      const { result } = renderActions();
      expect(result.current.gotoStatus).toBe('ready');
    });

    it('gates concurrent openTodaySearch calls with an in-flight ref', async () => {
      let resolveCalendar!: (ctx: CalendarContext) => void;
      mocks.weekState.ensureCalendar.mockImplementationOnce(
        () =>
          new Promise<CalendarContext>((resolve) => {
            resolveCalendar = resolve;
          })
      );

      const { result } = renderActions({ plan: emptyPlan() });

      act(() => {
        result.current.handleDiscover();
        result.current.handleDiscover();
      });

      expect(mocks.weekState.ensureCalendar).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveCalendar(mocks.calendar);
      });
      expect(push).toHaveBeenCalledTimes(1);
    });

    it('gates concurrent non-mystery handleOrderIn calls and sets retryStart on ensureCalendar failure', async () => {
      mocks.weekState.calendarIsFresh.mockReturnValue(false);
      let rejectCalendar!: (err: Error) => void;
      mocks.weekState.ensureCalendar.mockImplementationOnce(
        () =>
          new Promise<CalendarContext>((_, reject) => {
            rejectCalendar = reject;
          })
      );

      const { result } = renderActions({ plan: emptyPlan() });

      let firstCall!: Promise<void>;
      let secondCall!: Promise<void>;
      act(() => {
        firstCall = result.current.handleOrderIn();
        secondCall = result.current.handleOrderIn();
      });

      expect(mocks.weekState.ensureCalendar).toHaveBeenCalledTimes(1);

      await act(async () => {
        rejectCalendar(new Error('offline'));
        await Promise.all([firstCall, secondCall]);
      });

      expect(mocks.weekState.markOrderedIn).not.toHaveBeenCalled();
      expect(markOrderedIn).not.toHaveBeenCalled();
      expect(setRetryStart).toHaveBeenCalledWith(expect.any(Function));
    });
  });
});
