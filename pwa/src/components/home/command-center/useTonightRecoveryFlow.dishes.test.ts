import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getRecipe: vi.fn(),
  upsertSupperDish: vi.fn(),
  todayState: {
    plan: {
      kind: 'meal' as const,
      dishes: [{ role: 'main' as const, recipe: { id: 'lasagna', name: 'Lasagna', image: '' } }],
    },
    status: 0 as const,
    occurrenceId: 'occ-today',
  },
  weekState: {
    calendar: {
      timeZone: 'UTC',
      today: '2026-05-09',
      capturedAtUtc: '2026-05-09T12:00:00Z',
      currentWeekStartDate: '2026-05-04',
      referenceWeekStartDate: '2026-05-04',
      nextDayAtUtc: '2026-05-10T00:00:00Z',
    },
    schedule: [
      {
        date: '2026-05-09',
        status: 0,
        occurrenceId: 'occ-today',
        plan: {
          kind: 'meal' as const,
          dishes: [
            { role: 'main' as const, recipe: { id: 'lasagna', name: 'Lasagna', image: '' } },
          ],
        },
        recipe: { id: 'lasagna', name: 'Lasagna', image: '' },
      },
    ],
    calendarIsFresh: (): boolean => true,
    ensureCalendar: vi.fn(),
    applySlotUpdate: vi.fn(),
  },
}));

vi.mock('@/lib/api/recipes', () => ({
  getRecipe: (...args: unknown[]) => mocks.getRecipe(...args),
}));

vi.mock('@/lib/api/planner', () => ({
  upsertSupperDish: (...args: unknown[]) => mocks.upsertSupperDish(...args),
  normalizeScheduleRecipe: (recipe: unknown) =>
    recipe && typeof recipe === 'object' && 'id' in recipe ? recipe : null,
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: { getState: () => mocks.weekState },
  selectTodayState: () => mocks.todayState,
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: { getState: () => ({ addToast: vi.fn() }) },
}));

vi.mock('./useReplacementSessionController', () => ({
  useReplacementSessionController: () => ({
    resetForOpening: vi.fn(),
    startOrContinueReplacement: vi.fn(),
    hasStartedReplacement: () => false,
    replacementFeedback: null,
    confirmAbandon: false,
    dayChooserState: null,
    chooseAnotherDay: vi.fn(),
    continueReplacement: vi.fn(),
    cancelAbandon: vi.fn(),
    abandonReplacement: vi.fn(),
    reviewPlan: vi.fn(),
    closeRecovery: vi.fn(),
    closeDayChooser: vi.fn(),
    selectDayChooserSlot: vi.fn(),
  }),
}));

import { useTonightRecoveryFlow } from './useTonightRecoveryFlow';

describe('useTonightRecoveryFlow role-smart QuickFind', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function setup() {
    const sync = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useTonightRecoveryFlow({
        router: { push: vi.fn() } as unknown as ReturnType<
          typeof import('next/navigation').useRouter
        >,
        currentRecipe: { id: 'lasagna', name: 'Lasagna', image: '' },
        assignRecipe: vi.fn(),
        saveRecoveryRecipe: vi.fn(),
        markOrderedIn: vi.fn(),
        sync,
        setRetryStart: vi.fn(),
      })
    );
    return { result, sync };
  }

  it('sends a main recipe (Roast Chicken) straight to step2 replacement recovery', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.startAction('step1');
    });
    await act(async () => {
      await result.current.onAction('pick_else');
    });
    await act(async () => {
      await result.current.onSelectQuickFind({
        id: 'chicken',
        name: 'Roast Chicken',
        image: '',
        mealTypes: ['Supper'],
      });
    });

    expect(result.current.showRecovery).toBe(true);
    expect(result.current.recoveryStep).toBe(2);
    expect(result.current.addOrReplaceState).toBeNull();
  });

  it('opens Add-primary choice for a side recipe (Caesar Salad) on Home Change plan', async () => {
    const { result } = setup();

    await act(async () => {
      await result.current.startAction('step1');
    });
    await act(async () => {
      await result.current.onAction('pick_else');
    });
    await act(async () => {
      await result.current.onSelectQuickFind({
        id: 'caesar',
        name: 'Caesar Salad',
        image: '',
        mealTypes: ['Sides'],
      });
    });

    expect(result.current.addOrReplaceState).toMatchObject({
      primary: 'add',
      alreadyInMeal: false,
      recipe: { id: 'caesar', name: 'Caesar Salad' },
    });
    expect(result.current.showRecovery).toBe(false);
  });

  it('closes recovery flow after order_in when no actionRecipe is present', async () => {
    mocks.todayState.plan = { kind: 'empty' } as unknown as typeof mocks.todayState.plan;
    const markOrderedIn = vi.fn();
    const { result } = renderHook(() =>
      useTonightRecoveryFlow({
        router: { push: vi.fn() } as unknown as ReturnType<
          typeof import('next/navigation').useRouter
        >,
        currentRecipe: null,
        assignRecipe: vi.fn(),
        saveRecoveryRecipe: vi.fn(),
        markOrderedIn,
        sync: vi.fn().mockResolvedValue(undefined),
        setRetryStart: vi.fn(),
      })
    );

    await act(async () => {
      await result.current.startAction('step1');
    });
    expect(result.current.showRecovery).toBe(true);

    await act(async () => {
      await result.current.onAction('order_in');
    });

    expect(markOrderedIn).toHaveBeenCalledTimes(1);
    expect(result.current.showRecovery).toBe(false);

    mocks.todayState.plan = {
      kind: 'meal',
      dishes: [{ role: 'main', recipe: { id: 'lasagna', name: 'Lasagna', image: '' } }],
    };
  });

  it('guards startAction against concurrent calls so state is not clobbered', async () => {
    let resolveCalendar!: (ctx: typeof mocks.weekState.calendar) => void;
    const origFresh = mocks.weekState.calendarIsFresh;
    mocks.weekState.calendarIsFresh = () => false;
    mocks.weekState.ensureCalendar.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveCalendar = resolve;
        })
    );

    const { result } = setup();

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.startAction('step1');
      second = result.current.startAction('quick_find');
    });

    expect(mocks.weekState.ensureCalendar).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveCalendar(mocks.weekState.calendar);
      await Promise.all([first, second]);
    });

    expect(result.current.showRecovery).toBe(true);
    expect(result.current.showQuickFind).toBe(false);
    mocks.weekState.calendarIsFresh = origFresh;
  });
});
