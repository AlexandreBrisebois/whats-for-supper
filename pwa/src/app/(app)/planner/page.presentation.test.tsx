import { useSyncExternalStore } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    ingredientContext,
    planning = {},
    onClose,
  }: {
    recipeId: string;
    ingredientContext?: unknown;
    planning?: {
      sourceDayLabel?: string;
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
    };
    onFindSimilar?: (recipeId: string) => void;
    onClose: () => void;
  }) => {
    const {
      sourceDayLabel,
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
    } = planning;
    return (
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
        <button data-testid="mock-recipe-detail-close" onClick={onClose}>
          Close
        </button>
      </div>
    );
  },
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

describe('Planner presentation composition', () => {
  it('preserves the grocery tab and week through loading and resize', () => {
    const doc = document; // Production declaration and coordinator use the same document.
    vi.spyOn(doc, 'visibilityState', 'get').mockReturnValue('visible');
    const view = renderPlanner(0, '2026-05-17', 1);

    fireEvent.click(screen.getByTestId('grocery-tab'));
    expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery');

    // click alone is not presentation
    mocks.setPlannerState({ ...mocks.getPlannerState(), activeTab: 'grocery' });
    mocks.setWeekState({ ...mocks.getWeekState(), isLoading: true, schedule: [] });
    view.rerender(<PlannerPage />);

    expect(screen.queryByTestId('mock-grocery')).toBeNull();
    // still the loading shell
    mocks.setWide(true);
    view.rerender(<PlannerPage />);

    expect(screen.getAllByTestId('mock-grocery')).toHaveLength(1);
    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-embedded', 'true');

    mocks.setWide(false);
    view.rerender(<PlannerPage />);

    mocks.setWeekState({ ...mocks.getWeekState(), isLoading: false });
    view.rerender(<PlannerPage />);

    expect(screen.getAllByTestId('mock-grocery')).toHaveLength(1);

    mocks.setWide(true);
    view.rerender(<PlannerPage />);

    expect(screen.getAllByTestId('mock-grocery')).toHaveLength(1);
    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-embedded', 'true');

    mocks.setWide(false);
    view.rerender(<PlannerPage />);

    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-embedded', 'false');
    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-week', '1');
    expect(mocks.getPlannerState().activeTab).toBe('grocery');
  });
});

describe('Planner meal-preserving PlanningDayChooser recovery', () => {
  const calendarFixture = {
    timeZone: 'UTC',
    today: '2026-05-04',
    capturedAtUtc: '2026-05-04T12:00:00Z',
    currentWeekStartDate: '2026-05-04',
    referenceWeekStartDate: '2026-05-04',
    nextDayAtUtc: '2026-05-05T00:00:00Z',
  };

  function setupPlannerWeek(overrideDays?: (days: any[]) => any[]) {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    const days = overrideDays
      ? overrideDays(makeAssignedSchedule('2026-05-10', 0))
      : makeAssignedSchedule('2026-05-10', 0);
    mocks.setWeekState({
      weekOffset: 0,
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: days,
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
      applySnapshot: mocks.applySnapshot,
      applySlotUpdate: vi.fn(),
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: calendarFixture,
      days,
    });
    return days;
  }

  it('opens PlanningDayChooser from a pre-commit SkipRecoveryDialog conflict and assigns to an open day', async () => {
    setupPlannerWeek();
    mocks.resolveOccupiedSlot.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.guardedAssign.mockResolvedValueOnce(undefined);

    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(screen.getByTestId('mock-quick-find-select'));
    fireEvent.click(screen.getByTestId('mock-recovery-drop'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveAttribute(
        'data-phase',
        'conflict'
      )
    );
    fireEvent.click(screen.getByTestId('mock-recovery-choose-another-day'));
    expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('planning-day-3'));
    await waitFor(() =>
      expect(mocks.guardedAssign).toHaveBeenCalledWith(
        0,
        3,
        expect.objectContaining({ id: '22222222-2222-2222-2222-222222222222' }),
        '2026-05-04',
        true
      )
    );
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?success=1&dayIndex=3&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
  });

  it('routes PlanningDayChooser selection to replace, non-cooking confirmation, or locked feedback without mutation', async () => {
    setupPlannerWeek((days) => {
      days[0].status = 2; // Cooked source
      days[1].plan = mealPlan({
        id: '33333333-3333-3333-3333-333333333333',
        name: 'Other Meal',
        image: '',
      });
      days[2].status = 3;
      days[2].plan = notCookingPlan({ kind: 'order_in', customLabel: null });
      days[4].status = 4;
      days[4].plan = mealPlan({
        id: '44444444-4444-4444-4444-444444444444',
        name: 'Voting Meal',
        image: '',
      });
      return days;
    });

    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    const planAnotherBtn = await screen.findByTestId('mock-review-plan');
    expect(planAnotherBtn).toHaveTextContent('Plan for another day');

    // Locked target stays blocked with dated feedback
    fireEvent.click(planAnotherBtn);
    expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('planning-day-4'));
    expect(mocks.addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: expect.stringContaining('Fri, May 8'),
      })
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();

    // Non-cooking target opens NonCookingReplacementConfirmation
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(await screen.findByTestId('mock-review-plan'));
    fireEvent.click(await screen.findByTestId('planning-day-2'));
    expect(await screen.findByTestId('non-cooking-confirmation')).toBeInTheDocument();

    // Occupied recipe target opens SkipRecoveryDialog
    fireEvent.click(screen.getByTestId('non-cooking-cancel'));
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(await screen.findByTestId('mock-review-plan'));
    fireEvent.click(await screen.findByTestId('planning-day-1'));
    expect(await screen.findByTestId('mock-skip-recovery')).toBeInTheDocument();
  });
});

describe('Planner review landing without false success receipt', () => {
  it('scrolls to, focuses, and highlights day-card-<dayIndex> without a success banner when opening with ?dayIndex= and no success=1', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    mocks.setSearchParams('dayIndex=3&weekOffset=0&referenceWeekStartDate=2026-05-04');
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      weekOffset: 0,
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-10', 0),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
      applySnapshot: mocks.applySnapshot,
      applySlotUpdate: vi.fn(),
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-3');
    await waitFor(() => expect(card).toHaveAttribute('data-review-highlight', 'true'));
    expect(card).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
  });

  it('closes SkipRecoveryDialog on Review plan without reopening RecipeDetailSheet', async () => {
    mocks.setSearchParams('');
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      weekOffset: 0,
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-10', 0),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
      applySnapshot: mocks.applySnapshot,
      applySlotUpdate: vi.fn(),
    });
    mocks.resolveOccupiedSlot.mockRejectedValueOnce({ responseStatusCode: 409 });

    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(screen.getByTestId('mock-quick-find-select'));
    fireEvent.click(screen.getByTestId('mock-recovery-drop'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveAttribute(
        'data-phase',
        'conflict'
      )
    );
    fireEvent.click(screen.getByTestId('mock-recovery-review-plan'));

    expect(screen.queryByTestId('mock-skip-recovery')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
  });
});

describe('Planner compact prepared pill lifecycle', () => {
  it('shows Prepared without vote/chosen on today/future prepared rows and switches back to vote/chosen on past rows', () => {
    setCalendar('2026-05-13');
    const view = renderPlanner(0, '2026-05-17');
    const schedule = mocks.getWeekState().schedule;
    for (const [index, voteCount] of [
      [0, 2],
      [2, 0],
      [4, 3],
    ] as const) {
      schedule[index] = {
        ...schedule[index],
        status: 2,
        plan: mealPlan({
          id: `00000000-0000-0000-0000-00000000000${index + 1}`,
          name: `Meal ${index}`,
          image: '',
          voteCount,
        }),
        preparation: { preparedOn: '2026-05-12' as any, servings: 4 },
      };
    }
    view.rerender(<PlannerPage />);

    // Past prepared row (Monday, May 11 < today May 13): switches back to vote/chosen, hides Prepared
    const pastRow = screen.getByTestId('day-card-0');
    expect(pastRow).toHaveAttribute('data-temporal', 'past');
    expect(within(pastRow).queryByTestId('preparation-status')).not.toBeInTheDocument();
    expect(within(pastRow).getByTestId('vote-count')).toHaveTextContent('2 voted');

    // Today prepared row (Wednesday, May 13): shows compact Prepared pill without weekday or vote-count
    const todayRow = screen.getByTestId('day-card-2');
    expect(todayRow).toHaveAttribute('data-temporal', 'today');
    expect(within(todayRow).getByTestId('preparation-status').textContent).toBe('Prepared');
    expect(within(todayRow).queryByTestId('vote-count')).not.toBeInTheDocument();

    // Future prepared row (Friday, May 15): shows compact Prepared pill without weekday or vote-count
    const futureRow = screen.getByTestId('day-card-4');
    expect(futureRow).toHaveAttribute('data-temporal', 'neutral');
    expect(within(futureRow).getByTestId('preparation-status').textContent).toBe('Prepared');
    expect(within(futureRow).queryByTestId('vote-count')).not.toBeInTheDocument();
  });

  it.each([
    { locale: 'en', todayLabel: 'Cooked', aheadLabel: 'Prepared' },
    { locale: 'fr', todayLabel: 'Cuisiné', aheadLabel: 'Préparé' },
  ])(
    'shows $todayLabel when prepared on the planned date and $aheadLabel when prepared ahead ($locale)',
    ({ locale, todayLabel, aheadLabel }) => {
      mocks.setLocale(locale as 'en' | 'fr');
      try {
        setCalendar('2026-05-13');
        const view = renderPlanner(0, '2026-05-17');
        const schedule = mocks.getWeekState().schedule;
        schedule[2] = {
          ...schedule[2],
          status: 2,
          plan: mealPlan({
            id: '00000000-0000-0000-0000-000000000003',
            name: 'Today Meal',
            image: '',
            voteCount: 1,
          }),
          preparation: { preparedOn: '2026-05-13' as any, servings: 4 },
        };
        schedule[4] = {
          ...schedule[4],
          status: 2,
          plan: mealPlan({
            id: '00000000-0000-0000-0000-000000000005',
            name: 'Future Meal',
            image: '',
            voteCount: 2,
          }),
          preparation: { preparedOn: '2026-05-13' as any, servings: 4 },
        };
        view.rerender(<PlannerPage />);

        const todayRow = screen.getByTestId('day-card-2');
        expect(within(todayRow).getByTestId('preparation-status').textContent).toBe(todayLabel);
        expect(within(todayRow).queryByTestId('vote-count')).not.toBeInTheDocument();

        const futureRow = screen.getByTestId('day-card-4');
        expect(within(futureRow).getByTestId('preparation-status').textContent).toBe(aheadLabel);
      } finally {
        mocks.setLocale('en');
      }
    }
  );
});
