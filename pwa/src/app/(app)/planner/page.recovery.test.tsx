import { useSyncExternalStore } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  let wide = false;
  const push = vi.fn();
  const replace = vi.fn();
  const setWeekOffset = vi.fn();
  const setActiveTab = vi.fn();
  const setGroceryState = vi.fn();
  const setHasPendingCards = vi.fn();
  const weekInit = vi.fn().mockResolvedValue(undefined);
  const openVoting = vi.fn().mockResolvedValue(undefined);
  const lockWeek = vi.fn().mockResolvedValue(undefined);
  const getVotingLink = vi.fn().mockResolvedValue('http://example.com/discovery');
  const assignRecipe = vi.fn();
  const removeRecipe = vi.fn();
  const reorderLocally = vi.fn();
  const commitMove = vi.fn();
  const resolveOccupiedSlot = vi.fn();
  const guardedAssign = vi.fn();
  const addToast = vi.fn();
  const saveNonCookingDay = vi.fn();
  const getSchedule = vi.fn();
  const applySnapshot = vi.fn();
  const movePost = vi.fn();
  const servingsGet = vi.fn();
  const servingsPut = vi.fn();
  let weekState: any;
  let plannerState: any;
  let searchParams = '';
  let locale: 'en' | 'fr' = 'en';

  return {
    getWide: () => wide,
    setWide: (value: boolean) => {
      wide = value;
    },
    getLocale: () => locale,
    setLocale: (value: 'en' | 'fr') => {
      locale = value;
    },
    push,
    replace,
    setWeekOffset,
    setActiveTab,
    setGroceryState,
    setHasPendingCards,
    weekInit,
    openVoting,
    lockWeek,
    getVotingLink,
    assignRecipe,
    removeRecipe,
    reorderLocally,
    commitMove,
    resolveOccupiedSlot,
    guardedAssign,
    addToast,
    saveNonCookingDay,
    getSchedule,
    applySnapshot,
    movePost,
    servingsGet,
    servingsPut,
    getWeekState: () => weekState,
    getPlannerState: () => plannerState,
    setWeekState: (value: any) => {
      weekState = value;
    },
    setPlannerState: (value: any) => {
      plannerState = value;
    },
    setSearchParams: (value: string) => {
      searchParams = value;
    },
    getSearchParams: () => searchParams,
  };
});

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => mocks.getWide() }));

const plannerRouter = { push: mocks.push, replace: mocks.replace };
vi.mock('next/navigation', () => ({
  usePathname: () => '/planner',
  useRouter: () => plannerRouter,
  useSearchParams: () => new URLSearchParams(mocks.getSearchParams()),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
    button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
      <button {...props}>{children}</button>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/locales', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/locales')>();
  return {
    ...actual,
    t: (key: string, fallback: string) => actual.t(key, fallback, mocks.getLocale()),
    tWithVars: (key: string, fallback: string, vars: Record<string, string | number>) =>
      actual.tWithVars(key, fallback, vars, mocks.getLocale()),
    getLocale: mocks.getLocale,
  };
});

vi.mock('@/lib/utils', () => ({
  cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
}));

vi.mock('@/lib/imageUtils', () => ({
  getTodayString: () => '2026-05-10',
  getImageUrl: (value: string) => value,
}));

vi.mock('@/lib/auth', () => ({
  getVotingLink: (...args: unknown[]) => mocks.getVotingLink(...args),
}));

vi.mock('@/store/plannerStore', () => ({
  usePlannerStore: Object.assign(() => mocks.getPlannerState(), {
    getState: () => mocks.getPlannerState(),
  }),
}));

const calendarMock = vi.hoisted(() => ({
  calendar: { today: '2026-05-10' } as any,
  calendarAnchor: null as any,
  calendarVersion: 0,
  ensureCalendar: vi.fn(),
  assignRecipe: vi.fn(),
  listeners: new Set<() => void>(),
  version: 0,
}));

vi.mock('@/store/weekStore', () => {
  const getMergedState = () => {
    const w = mocks.getWeekState() ?? {};
    return {
      ...calendarMock,
      ...w,
      calendar: w.calendar
        ? { ...(calendarMock.calendar ?? {}), ...w.calendar }
        : calendarMock.calendar,
    };
  };
  const subscribe = (listener: () => void) => {
    calendarMock.listeners.add(listener);
    return () => {
      calendarMock.listeners.delete(listener);
    };
  };
  return {
    useWeekStore: Object.assign(
      (selector: (state: any) => unknown) => {
        useSyncExternalStore(
          subscribe,
          () => calendarMock.version,
          () => calendarMock.version
        );
        return selector(getMergedState());
      },
      {
        getState: getMergedState,
        subscribe,
        setState: (update: any) => {
          const merged = getMergedState();
          const patch = typeof update === 'function' ? update(merged) : update;
          if ('calendar' in patch) calendarMock.calendar = patch.calendar;
          if ('calendarAnchor' in patch) calendarMock.calendarAnchor = patch.calendarAnchor;
          if ('calendarVersion' in patch) calendarMock.calendarVersion = patch.calendarVersion;
          if ('ensureCalendar' in patch) calendarMock.ensureCalendar = patch.ensureCalendar;
          if ('assignRecipe' in patch) calendarMock.assignRecipe = patch.assignRecipe;
          mocks.setWeekState({
            ...mocks.getWeekState(),
            ...patch,
          });
          calendarMock.version++;
          for (const listener of calendarMock.listeners) listener();
        },
      }
    ),
  };
});

const discoveryMock = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/store/discoveryStore', () => ({
  useDiscoveryStore: () => ({
    setHasPendingCards: mocks.setHasPendingCards,
    session: discoveryMock.session,
  }),
}));

vi.mock('@/store/uiStore', () => ({
  useUiStore: {
    getState: () => ({ addToast: mocks.addToast }),
  },
}));

vi.mock('@/lib/api/planner', () => ({
  lockSchedule: vi.fn().mockResolvedValue(undefined),
  referenceRequest: (reference: string) => ({
    queryParameters: { referenceWeekStartDate: reference },
  }),
  assignRecipeToDay: (...args: unknown[]) => mocks.guardedAssign(...args),
  openVoting: vi.fn().mockResolvedValue(undefined),
  saveNonCookingDay: (...args: unknown[]) => mocks.saveNonCookingDay(...args),
  getSchedule: (...args: unknown[]) => mocks.getSchedule(...args),
  normalizeScheduleRecipe: (recipe: unknown) => recipe ?? null,
  removeRecipeFromDay: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      schedule: {
        servings: {
          get: (...args: unknown[]) => mocks.servingsGet(...args),
          put: (...args: unknown[]) => mocks.servingsPut(...args),
        },
        move: { post: (...args: unknown[]) => mocks.movePost(...args) },
        day: {
          byDate: () => ({
            validate: { post: vi.fn().mockResolvedValue(undefined) },
          }),
        },
      },
    },
  },
}));

vi.mock('@/lib/planner/slotAssignment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/planner/slotAssignment')>();
  return {
    ...actual,
    assignRecipeToEmptySlot: (w: number, d: number, r: unknown, ref: string) =>
      mocks.guardedAssign(w, d, r, ref, true),
    disposeReplacementOriginal: async (slot: any, action: string) => {
      await mocks.resolveOccupiedSlot(slot, action);
      return {
        action,
        sourceDate: slot.date,
        recipeName: headlineDish(slot.plan)?.recipe?.name ?? '',
        destinationDate: '2026-10-26',
      };
    },
  };
});

vi.mock('@microsoft/kiota-abstractions', () => ({
  DateOnly: { parse: (value: string) => value },
}));

vi.mock('@/components/ui/button', () => ({
  Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...props}>{children}</button>
  ),
}));

vi.mock('@/components/planner/PlanningPivotSheet', () => ({
  PlanningPivotSheet: ({
    isOpen,
    dayIndex,
    hasRecipe,
    onPlanLater,
    onQuickFind,
    onNoCooking,
    onClose,
  }: {
    isOpen: boolean;
    dayIndex: number;
    hasRecipe: boolean;
    onPlanLater?: () => void;
    onQuickFind: () => void;
    onNoCooking?: () => void;
    onClose: () => void;
  }) =>
    isOpen ? (
      <div
        data-testid="mock-planning-pivot-sheet"
        data-day-index={dayIndex}
        data-has-recipe={hasRecipe ? 'true' : 'false'}
        data-has-plan-later={onPlanLater ? 'true' : 'false'}
        data-has-no-cooking={onNoCooking ? 'true' : 'false'}
      >
        <button onClick={onClose}>Close</button>
        {onPlanLater && (
          <button data-testid="mock-pivot-plan-later" onClick={onPlanLater}>
            Plan later
          </button>
        )}
        <button data-testid="mock-pivot-quick-find" onClick={onQuickFind}>
          Quick replace
        </button>
        {onNoCooking && (
          <button data-testid="mock-pivot-no-cooking" onClick={onNoCooking}>
            Other plans
          </button>
        )}
      </div>
    ) : null,
}));

vi.mock('@/components/planner/QuickFindModal', () => ({
  QuickFindModal: ({
    onSelect,
    onClose,
  }: {
    onSelect: (recipe: any) => void;
    onClose: () => void;
  }) => (
    <>
      <button
        data-testid="mock-quick-find-select"
        onClick={() =>
          onSelect({
            id: '22222222-2222-2222-2222-222222222222',
            name: 'Replacement recipe',
            image: '',
          })
        }
      >
        Select replacement
      </button>
      <button data-testid="mock-quick-find-close" onClick={onClose}>
        Close Quick Find
      </button>
    </>
  ),
}));

vi.mock('@/components/ui/SolarLoader', () => ({
  SolarLoader: () => null,
}));

vi.mock('@/components/planner/CooksMode', () => ({
  CooksMode: () => null,
}));

vi.mock('@/components/recipes/RecipeDetailSheet', () => ({
  RecipeDetailSheet: ({
    recipeId,
    sourceDayLabel,
    ingredientContext,
    plannedDayLabel,
    onOpenPlannedDay,
    planningLoading,
    planningNeedsCheck,
    planningActionLabel,
    planningMessage,
    planningMessageTone,
    onRetryTarget,
    secondaryPlanningActionLabel,
    onSecondaryPlanningAction,
    secondaryPlanningTestId,
    onFindSimilar,
    onClose,
  }: {
    recipeId: string;
    sourceDayLabel?: string;
    ingredientContext?: unknown;
    plannedDayLabel?: string;
    onOpenPlannedDay?: () => void;
    planningLoading?: boolean;
    planningNeedsCheck?: boolean;
    planningActionLabel?: string;
    planningMessage?: string;
    planningMessageTone?: 'prepared' | 'status' | 'alert';
    onRetryTarget?: () => void;
    secondaryPlanningActionLabel?: string;
    onSecondaryPlanningAction?: () => void;
    secondaryPlanningTestId?: string;
    onFindSimilar?: (recipeId: string) => void;
    onClose: () => void;
  }) => (
    <div
      data-testid="mock-recipe-detail-sheet"
      data-recipe-id={recipeId}
      data-planning-loading={String(!!planningLoading)}
      data-planning-needs-check={String(!!planningNeedsCheck)}
      data-planning-message-tone={planningMessageTone ?? (onRetryTarget ? 'alert' : 'status')}
    >
      <span>{sourceDayLabel}</span>
      <span data-testid="mock-ingredient-context">{JSON.stringify(ingredientContext)}</span>
      {planningMessage && <span data-testid="mock-planning-message">{planningMessage}</span>}
      {plannedDayLabel && (
        <button data-testid="mock-planned" onClick={onOpenPlannedDay}>
          Planned for {plannedDayLabel}
        </button>
      )}
      {onRetryTarget && (
        <button data-testid="mock-review-plan" onClick={onRetryTarget}>
          {planningActionLabel}
        </button>
      )}
      {secondaryPlanningActionLabel && onSecondaryPlanningAction && (
        <button
          data-testid={secondaryPlanningTestId ?? 'mock-secondary-planning-action'}
          onClick={onSecondaryPlanningAction}
        >
          {secondaryPlanningActionLabel}
        </button>
      )}
      <button data-testid="mock-find-similar" onClick={() => onFindSimilar?.(recipeId)}>
        Find Similar
      </button>
      <button data-testid="mock-recipe-detail-close" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

vi.mock('@/components/planner/GroceryList', () => ({
  GroceryList: ({ weekOffset, isEmbedded }: { weekOffset: number; isEmbedded?: boolean }) => (
    <div data-testid="mock-grocery" data-week={weekOffset} data-embedded={!!isEmbedded} />
  ),
}));

vi.mock('@/components/home/SkipRecoveryDialog', () => ({
  SkipRecoveryDialog: ({
    onAction,
    replacement,
    onRetryReplacement,
    onReviewPlan,
    onChooseAnotherDay,
    onClose,
  }: {
    replacement?: { message: string; phase?: string };
    onRetryReplacement?: () => void;
    onReviewPlan?: () => void;
    onChooseAnotherDay?: () => void;
    onClose?: () => void;
    onAction: (action: 'tomorrow' | 'next_week' | 'drop') => void;
  }) => (
    <div data-testid="mock-skip-recovery">
      {replacement && (
        <p data-testid="mock-replacement-feedback" data-phase={replacement.phase}>
          {replacement.message}
        </p>
      )}
      <button data-testid="mock-retry-replacement" onClick={onRetryReplacement}>
        Retry
      </button>
      {onChooseAnotherDay && (
        <button data-testid="mock-recovery-choose-another-day" onClick={onChooseAnotherDay}>
          Choose a day for this meal
        </button>
      )}
      {onReviewPlan && (
        <button data-testid="mock-recovery-review-plan" onClick={onReviewPlan}>
          Review plan
        </button>
      )}
      {onClose && (
        <button data-testid="mock-recovery-close" onClick={onClose}>
          Close
        </button>
      )}
      <button data-testid="mock-recovery-next-week" onClick={() => onAction('next_week')}>
        Save for Next Week
      </button>
      <button data-testid="mock-recovery-drop" onClick={() => onAction('drop')}>
        Drop
      </button>
      <button data-testid="mock-recovery-tomorrow" onClick={() => onAction('tomorrow')}>
        Move to Tomorrow
      </button>
    </div>
  ),
}));

import PlannerPage from './page';
import { useWeekStore } from '@/store/weekStore';
import { calendarTime, type CalendarContext } from '@/lib/deployment-calendar';
import { builders } from '@/testing/builders';
import { emptyPlan, headlineDish, mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';

const ensureCalendar = vi.fn();
function setCalendar(today = '2026-05-13', lifetime = 60_000) {
  const monday = new Date(`${today}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const calendar = builders.deploymentCalendar({
    today,
    capturedAtUtc: `${today}T12:00:00Z`,
    nextDayAtUtc: next.toISOString(),
    currentWeekStartDate: monday.toISOString().slice(0, 10),
    referenceWeekStartDate: '2026-05-11',
  });
  useWeekStore.setState({
    calendar,
    calendarAnchor: { receivedAtElapsed: calendarTime.elapsed(), expiresAfterMs: lifetime },
    calendarVersion: useWeekStore.getState().calendarVersion + 1,
  });
  return calendar;
}
beforeEach(() => {
  mocks.setWide(false);
  mocks.setLocale('en');
  ensureCalendar.mockReset().mockRejectedValue(new Error('Calendar unavailable'));
  useWeekStore.setState({
    calendar: { today: '2026-05-10' } as CalendarContext,
    calendarAnchor: null,
    ensureCalendar,
    assignRecipe: vi.fn(),
  });
});
afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makeSchedule(sundayDate: string) {
  const sunday = new Date(`${sundayDate}T00:00:00.000Z`);
  const monday = new Date(sunday);
  monday.setUTCDate(sunday.getUTCDate() - 6);

  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(monday);
    date.setUTCDate(monday.getUTCDate() + index);
    return {
      _uiId: `day-${index}`,
      day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][index],
      date: date.toISOString().slice(0, 10),
      status: 0,
      plan:
        index === 0
          ? mealPlan({
              id: '11111111-1111-1111-1111-111111111111',
              name: 'Pasta Carbonara',
              image: '',
            })
          : emptyPlan(),
    };
  });
}

function makeAssignedSchedule(sundayDate: string, assignedDayIndex: number) {
  return makeSchedule(sundayDate).map((day, index) => ({
    ...day,
    plan:
      index === assignedDayIndex
        ? mealPlan({
            id: '11111111-1111-1111-1111-111111111111',
            name: index === 0 ? 'Pasta Carbonara' : 'Homemade Lasagna',
            image: '',
          })
        : emptyPlan(),
  }));
}

function renderPlanner(
  status: 0 | 1 | 2,
  sundayDate = '2026-05-17',
  offset = 0,
  capturedReference?: string
) {
  mocks.setPlannerState({
    currentWeekOffset: offset,
    activeTab: 'planner',
    setWeekOffset: mocks.setWeekOffset,
    setActiveTab: mocks.setActiveTab,
    setGroceryState: mocks.setGroceryState,
  });
  mocks.setWeekState({
    weekOffset: offset,
    calendar:
      capturedReference || offset
        ? { referenceWeekStartDate: capturedReference ?? '2026-10-12' }
        : undefined,
    applySnapshot: mocks.applySnapshot,
    applySlotUpdate: vi.fn(),
    schedule: makeSchedule(sundayDate),
    isLoading: false,
    status,
    groceryItems: [],
    init: mocks.weekInit,
    openVoting: mocks.openVoting,
    lockWeek: mocks.lockWeek,
    assignRecipe: mocks.assignRecipe,
    removeRecipe: mocks.removeRecipe,
    reorderLocally: mocks.reorderLocally,
    commitMove: mocks.commitMove,
  });

  return render(<PlannerPage />);
}

describe('Planner keyboard movement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
  });

  it('moves an eligible meal one slot through the existing optimistic commit path', () => {
    renderPlanner(0);
    const handle = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');
    const snapshot = mocks.getWeekState().schedule;

    fireEvent.keyDown(handle, { key: 'ArrowDown' });

    expect(mocks.reorderLocally).toHaveBeenCalledWith(0, 1, snapshot);
    expect(mocks.commitMove).toHaveBeenCalledWith(0, 1, snapshot);
  });

  it('does not let delayed move focus override a newer focus choice', () => {
    let finishFrame!: FrameRequestCallback;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      finishFrame = callback;
      return 1;
    });
    const rendered = renderPlanner(0);
    const source = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');
    source.focus();
    fireEvent.keyDown(source, { key: 'ArrowDown' });
    // The destination becomes occupied after the optimistic render.
    const state = mocks.getWeekState();
    mocks.setWeekState({ ...state, schedule: makeAssignedSchedule('2026-05-17', 1) });
    rendered.rerender(<PlannerPage />);
    const view = screen.getByTestId('next-week');
    view.focus();
    act(() => finishFrame(16));
    expect(view).toHaveFocus();
  });

  it('follows the moved recipe when its source handle disappears and focus is otherwise unclaimed', () => {
    let finishFrame!: FrameRequestCallback;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      finishFrame = callback;
      return 1;
    });
    const view = renderPlanner(0);
    const source = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');
    source.focus();
    fireEvent.keyDown(source, { key: 'ArrowDown' });
    const state = mocks.getWeekState();
    mocks.setWeekState({ ...state, schedule: makeAssignedSchedule('2026-05-17', 1) });
    view.rerender(<PlannerPage />);
    expect(source).not.toBeInTheDocument();
    act(() => finishFrame(16));
    expect(
      within(screen.getByTestId('day-card-1')).getByTestId('planner-drag-handle')
    ).toHaveFocus();
  });

  it('does not submit a keyboard move beyond the week boundary', () => {
    renderPlanner(0);
    const handle = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');

    fireEvent.keyDown(handle, { key: 'ArrowUp' });

    expect(mocks.reorderLocally).not.toHaveBeenCalled();
    expect(mocks.commitMove).not.toHaveBeenCalled();
  });
});

describe('PlannerPage quick replacement recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.guardedAssign.mockReset().mockResolvedValue(undefined);
    mocks.assignRecipe.mockReset().mockResolvedValue(undefined);
    mocks.getSchedule.mockReset().mockResolvedValue({
      days: makeSchedule('2026-05-17').map((day) => ({
        ...day,
        plan: emptyPlan(),
      })),
    });
    mocks.resolveOccupiedSlot.mockResolvedValue(undefined);
  });

  it('captures future-week recovery and awaits defer before assigning the exact source slot', async () => {
    mocks.setSearchParams('weekOffset=1');
    let completeDefer!: () => void;
    mocks.resolveOccupiedSlot.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          completeDefer = resolve;
        })
    );
    renderPlanner(0, '2026-10-25', 1);
    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-next-week'));
    await waitFor(() =>
      expect(mocks.resolveOccupiedSlot).toHaveBeenCalledWith(
        expect.objectContaining({
          weekOffset: 1,
          referenceWeekStartDate: '2026-10-12',
          date: '2026-10-19',
          dayIndex: 0,
        }),
        'next_week'
      )
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    await act(async () => completeDefer());
    await waitFor(() =>
      expect(mocks.guardedAssign).toHaveBeenCalledWith(1, 0, expect.anything(), '2026-10-12', true)
    );
    mocks.setSearchParams('');
  });

  it('blocks blind assignment replay after a lost reply until authoritative checking', async () => {
    mocks.guardedAssign.mockRejectedValueOnce(new Error('Reply lost'));
    mocks.getSchedule.mockRejectedValue(new Error('Read unavailable'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('mock-recovery-tomorrow'));
    await act(async () => {});
    expect(mocks.guardedAssign).toHaveBeenCalledTimes(1);
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
  });

  it('guards replacement assignment against a competing fill', async () => {
    mocks.guardedAssign.mockResolvedValue(undefined);
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));
    await waitFor(() =>
      expect(mocks.guardedAssign).toHaveBeenCalledWith(0, 0, expect.anything(), '2026-05-11', true)
    );
  });

  it('opens Quick Find from the pivot in the same interaction, without waiting on a timer', () => {
    vi.useFakeTimers();
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));

    expect(screen.queryByTestId('mock-planning-pivot-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-quick-find-select')).toBeInTheDocument();
  });

  it('returns focus to the page, not a day card, when Quick Find is dismissed', () => {
    vi.useFakeTimers();
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    const close = screen.getByTestId('mock-quick-find-close');
    close.focus();
    fireEvent.click(close);

    expect(screen.queryByTestId('mock-quick-find-select')).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it('returns focus to the page, not a day card, when the Quick Find assignment completes', async () => {
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    const select = await screen.findByTestId('mock-quick-find-select');
    select.focus();
    fireEvent.click(select);

    await waitFor(() =>
      expect(screen.queryByTestId('mock-quick-find-select')).not.toBeInTheDocument()
    );
    expect(mocks.assignRecipe).toHaveBeenCalledWith(1, expect.anything());
    expect(document.body).toHaveFocus();
  });

  it('keeps Quick Find open, shows an error, and reconciles when an empty-slot assignment fails', async () => {
    mocks.assignRecipe.mockRejectedValue(new Error('assignment failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeAssignment = mocks.weekInit.mock.calls.length;

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          message: expect.stringContaining('could not be added'),
        })
      )
    );
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeAssignment + 1);
    expect(screen.getByTestId('mock-quick-find-select')).toBeInTheDocument();
  });

  it('keeps recovery open, shows an error, and reconciles when moving the current recipe fails', async () => {
    mocks.resolveOccupiedSlot.mockRejectedValue(new Error('move failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        'original meal could not be confirmed'
      )
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-tomorrow')).toBeInTheDocument();
  });

  it('reconciles after a successful move when replacement assignment fails and keeps recovery open', async () => {
    mocks.guardedAssign.mockRejectedValue(new Error('assignment failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        "new meal wasn't saved"
      )
    );
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-tomorrow')).toBeInTheDocument();

    mocks.guardedAssign.mockResolvedValue(undefined);
    fireEvent.click(screen.getByTestId('mock-recovery-tomorrow'));
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(2));
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
  });

  it('submits an occupied-slot recovery action only once while it is in flight', async () => {
    let completeMove!: () => void;
    mocks.resolveOccupiedSlot.mockImplementation(
      () => new Promise<void>((resolve) => (completeMove = resolve))
    );
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    const recoveryAction = await screen.findByTestId('mock-recovery-tomorrow');
    fireEvent.click(recoveryAction);
    fireEvent.click(recoveryAction);

    await waitFor(() => expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1));
    await act(async () => completeMove());
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
  });

  it('next-week: keeps recovery open, shows an error, and reconciles when moving the current recipe fails', async () => {
    mocks.resolveOccupiedSlot.mockRejectedValue(new Error('move failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-next-week'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        'original meal could not be confirmed'
      )
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-next-week')).toBeInTheDocument();
  });

  it('next-week: reconciles after a successful move when replacement assignment fails and keeps recovery open', async () => {
    mocks.guardedAssign.mockRejectedValue(new Error('assignment failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-next-week'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        "new meal wasn't saved"
      )
    );
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-next-week')).toBeInTheDocument();

    mocks.guardedAssign.mockResolvedValue(undefined);
    fireEvent.click(screen.getByTestId('mock-recovery-next-week'));
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(2));
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
  });

  it('next-week: submits an occupied-slot recovery action only once while it is in flight', async () => {
    let completeMove!: () => void;
    mocks.resolveOccupiedSlot.mockImplementation(
      () => new Promise<void>((resolve) => (completeMove = resolve))
    );
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    const recoveryAction = await screen.findByTestId('mock-recovery-next-week');
    fireEvent.click(recoveryAction);
    fireEvent.click(recoveryAction);

    await waitFor(() => expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1));
    await act(async () => completeMove());
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
  });

  it('waits for the replacement assignment before refreshing the week', async () => {
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    let completeAssignment!: () => void;
    mocks.guardedAssign.mockImplementation(
      () => new Promise<void>((resolve) => (completeAssignment = resolve))
    );

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    await screen.findByTestId('mock-quick-find-select');
    fireEvent.click(screen.getByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));

    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);

    await act(async () => completeAssignment());
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery + 1));
  });
});

describe('Planner Plan later completion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
    mocks.setLocale('en');
  });

  it('warns about incomplete refresh after a committed move and sends defer movement only once', async () => {
    mocks.movePost.mockResolvedValue({
      data: {
        moved: true,
        sourceDate: '2026-05-11',
        destinationDate: '2026-05-18',
        scheduledWeekOffset: 2,
        affectedWeekStartDates: ['2026-05-11', '2026-05-18'],
        refreshComplete: false,
        message: 'Moved Pasta Carbonara to Monday, May 18.',
      },
    });
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 0),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'warning',
        message: 'Meal moved. Some updates could not refresh. Refresh your plan to check it.',
      })
    );
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({
        weekOffset: 1,
        fromIndex: 0,
        sourceDate: '2026-05-11',
        targetWeekOffset: 2,
        intent: 'defer',
      }),
      expect.anything()
    );
    expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument();
    expect(mocks.weekInit).toHaveBeenCalled();
  });

  it('defers uncooked meals immediately and reports spillover confirmation', async () => {
    mocks.movePost.mockResolvedValue({
      data: {
        moved: true,
        sourceDate: '2026-05-11',
        destinationDate: '2026-05-25',
        scheduledWeekOffset: 3,
        affectedWeekStartDates: ['2026-05-11', '2026-05-25'],
        refreshComplete: true,
        message: 'Next week is full. Moved Pasta Carbonara to Monday, May 25.',
      },
    });
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 0).map((day, idx) =>
        idx === 0 ? { ...day, status: 1 } : day
      ),
      isLoading: false,
      status: 2,
      groceryItems: [],
      init: mocks.weekInit,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith(
        'Next week is full. Moved Pasta Carbonara to Monday, May 25.'
      )
    );
    expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument();
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(mocks.movePost.mock.calls[0]?.[0]).not.toHaveProperty('cookedDisposition');
  });

  it.each([
    ['cooked-defer-reset', 'reset'],
    ['cooked-defer-preserve', 'preserve'],
  ] as const)(
    'prompts on a cooked day and submits cookedDisposition %s when choosing %s',
    async (testId, expectedDisposition) => {
      mocks.movePost.mockResolvedValue({
        data: {
          moved: true,
          sourceDate: '2026-05-11',
          destinationDate: '2026-05-18',
          scheduledWeekOffset: 2,
          affectedWeekStartDates: ['2026-05-11', '2026-05-18'],
          refreshComplete: true,
          message: 'Moved Pasta Carbonara to Monday, May 18.',
        },
      });
      mocks.setPlannerState({
        currentWeekOffset: 1,
        activeTab: 'planner',
        setWeekOffset: mocks.setWeekOffset,
        setActiveTab: mocks.setActiveTab,
        setGroceryState: mocks.setGroceryState,
      });
      mocks.setWeekState({
        calendar: { referenceWeekStartDate: '2026-05-04' },
        schedule: makeAssignedSchedule('2026-05-17', 0).map((day, idx) =>
          idx === 0 ? { ...day, status: 2 } : day
        ),
        isLoading: false,
        status: 0,
        groceryItems: [],
        init: mocks.weekInit,
      });
      render(<PlannerPage />);
      fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
      fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));

      expect(mocks.movePost).not.toHaveBeenCalled();
      expect(screen.getByTestId('cooked-defer-sheet')).toBeInTheDocument();
      expect(screen.getByTestId('cooked-defer-sheet')).toHaveTextContent(
        'This meal is marked cooked. How should we move it?'
      );

      fireEvent.click(screen.getByTestId(testId));

      await waitFor(() => expect(mocks.movePost).toHaveBeenCalledTimes(1));
      expect(mocks.movePost).toHaveBeenCalledWith(
        expect.objectContaining({
          weekOffset: 1,
          fromIndex: 0,
          sourceDate: '2026-05-11',
          targetWeekOffset: 2,
          intent: 'defer',
          cookedDisposition: expectedDisposition,
        }),
        expect.anything()
      );
      await waitFor(() =>
        expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument()
      );
    }
  );

  it('submits nothing when the cooked-move prompt is dismissed', () => {
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 0).map((day, idx) =>
        idx === 0 ? { ...day, status: 2 } : day
      ),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));

    expect(screen.getByTestId('cooked-defer-sheet')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('cooked-defer-sheet'), { key: 'Escape' });
    expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument();
    expect(mocks.movePost).not.toHaveBeenCalled();
  });
});

describe('Planner day emphasis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
  });

  it.each(['empty', 'recipe', 'pending', 'non-cooking', 'cooked'])(
    'identifies the fixed Today date with %s content',
    (content) => {
      setCalendar();
      const view = renderPlanner(0);
      const schedule = mocks.getWeekState().schedule;
      schedule[2] = {
        ...schedule[2],
        plan:
          content === 'recipe' || content === 'pending' || content === 'cooked'
            ? mealPlan({
                id: '11111111-1111-1111-1111-111111111111',
                name: 'Wednesday supper',
                image: '',
              })
            : content === 'non-cooking'
              ? notCookingPlan({ kind: 'order_in' })
              : emptyPlan(),
        _isPending: content === 'pending',
        status: content === 'cooked' ? 2 : content === 'non-cooking' ? 3 : 0,
      };
      view.rerender(<PlannerPage />);
      const row = screen.getByTestId('day-card-2');
      expect(within(row).getByTestId('planner-date')).toHaveAttribute('aria-current', 'date');
      const today = within(row).getByText('Today');
      expect(within(row).getByTestId('planner-meal')).not.toContainElement(today);
      expect(screen.getAllByText('Today')).toHaveLength(1);
      expect(screen.getByTestId('planner-today-separator')).toHaveAttribute('aria-hidden', 'true');
      expect(ensureCalendar).not.toHaveBeenCalled();
      expect(mocks.assignRecipe).not.toHaveBeenCalled();
    }
  );

  it('localizes Today and leaves past uncooked actions usable', () => {
    mocks.setLocale('fr');
    setCalendar();
    renderPlanner(0);
    expect(screen.getByText('Aujourd’hui')).toBeVisible();
    const monday = screen.getByTestId('day-card-0');
    expect(monday).toHaveAttribute('data-temporal', 'past');
    expect(monday).toHaveTextContent('Pasta Carbonara');
    expect(within(monday).getByTestId('planner-drag-handle')).toBeEnabled();
    const tuesday = screen.getByTestId('day-card-1');
    fireEvent.click(within(tuesday).getByTestId('plan-meal-button'));
    expect(screen.getByTestId('mock-planning-pivot-sheet')).toBeVisible();
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it.each(['absent', 'invalid', 'expired'])(
    'keeps %s context neutral without a guessed date',
    (kind) => {
      setCalendar();
      if (kind === 'absent') useWeekStore.setState({ calendar: null, calendarAnchor: null });
      if (kind === 'invalid')
        useWeekStore.setState({
          calendar: { ...useWeekStore.getState().calendar!, today: '2026-02-30' },
        });
      if (kind === 'expired')
        useWeekStore.setState({
          calendarAnchor: {
            receivedAtElapsed: calendarTime.elapsed() - 2000,
            expiresAfterMs: 1000,
          },
        });
      renderPlanner(0);
      expect(screen.queryByText('Today')).toBeNull();
      expect(document.querySelector('[aria-current="date"]')).toBeNull();
      for (const row of screen.getAllByTestId(/^day-card-/))
        expect(row).toHaveAttribute('data-temporal', 'neutral');
      expect(screen.getByText('Pasta Carbonara')).toBeVisible();
    }
  );

  it('uses authoritative dates, including retained content while another week loads', () => {
    setCalendar();
    vi.spyOn(calendarTime, 'instant').mockReturnValue(Date.parse('2026-05-14T12:00:00Z'));
    const view = renderPlanner(0);
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    mocks.setWeekState({ ...mocks.getWeekState(), isLoading: true });
    view.rerender(<PlannerPage />);
    expect(within(screen.getByTestId('day-card-2')).getByText('Today')).toBeVisible();
    mocks.setWeekState({
      ...mocks.getWeekState(),
      schedule: makeSchedule('2026-05-24'),
      isLoading: false,
    });
    view.rerender(<PlannerPage />);
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('keeps Today with its date through a recipe swap', () => {
    setCalendar();
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    [state.schedule[0].plan, state.schedule[2].plan] = [
      state.schedule[2].plan,
      state.schedule[0].plan,
    ];
    mocks.setWeekState({ ...state, schedule: [...state.schedule] });
    view.rerender(<PlannerPage />);
    expect(within(screen.getByTestId('day-card-2')).getByText('Today')).toBeVisible();
    expect(screen.getByTestId('day-card-2')).toHaveTextContent('Pasta Carbonara');
    expect(screen.getByTestId('day-card-0')).toHaveAttribute('data-temporal', 'past');
  });

  it('expires to neutral after a failed refresh, requesting once for the page', async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
    setCalendar('2026-05-13', 1000);
    renderPlanner(0);
    expect(screen.getByText('Today')).toBeVisible();
    elapsed = 1001;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(screen.queryByText('Today')).toBeNull();
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Pasta Carbonara')).toBeVisible();
  });

  it('accepts a Sunday-to-Monday refresh without changing retained meal state', async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
    setCalendar('2026-05-17', 1000);
    ensureCalendar.mockImplementation(async () => setCalendar('2026-05-18'));
    const view = renderPlanner(0);
    expect(within(screen.getByTestId('day-card-6')).getByText('Today')).toBeVisible();
    elapsed = 1001;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(screen.queryByText('Today')).toBeNull();
    expect(mocks.getWeekState().schedule[0].status).toBe(0);
    mocks.setWeekState({ ...mocks.getWeekState(), schedule: makeSchedule('2026-05-24') });
    view.rerender(<PlannerPage />);
    expect(within(screen.getByTestId('day-card-0')).getByText('Today')).toBeVisible();
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
  });

  it('retires an older expiry timer when context changes and on unmount', async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
    setCalendar('2026-05-13', 1000);
    const view = renderPlanner(0);
    elapsed = 500;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      setCalendar('2026-05-14', 2000);
    });
    elapsed = 1100;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(within(screen.getByTestId('day-card-3')).getByText('Today')).toBeVisible();
    expect(ensureCalendar).not.toHaveBeenCalled();
    view.unmount();
    elapsed = 3000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(ensureCalendar).not.toHaveBeenCalled();
  });

  it('requests missing context once without a per-row burst or mutation', async () => {
    useWeekStore.setState({ calendar: null, calendarAnchor: null });
    renderPlanner(0);
    await act(async () => {});
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(mocks.commitMove).not.toHaveBeenCalled();
  });
});
