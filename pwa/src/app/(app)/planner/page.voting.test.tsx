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
import { type CalendarContext } from '@/lib/deployment-calendar';
import { emptyPlan, headlineDish, mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';

const ensureCalendar = vi.fn();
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

const mockClipboardWriteText = vi.fn().mockResolvedValue(undefined);
const mockShare = vi.fn().mockResolvedValue(undefined);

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

describe('PlannerPage voting and detail', () => {
  it('opens the change menu from Home once and can edit the saved plan', async () => {
    mocks.setSearchParams('weekOffset=0&planDate=2026-05-12');
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    state.schedule[1] = {
      ...state.schedule[1],
      status: 3,
      plan: notCookingPlan({ kind: 'custom', customLabel: 'Supper at Grandma’s' }),
    };
    mocks.setWeekState({ ...state, schedule: [...state.schedule] });
    view.rerender(<PlannerPage />);
    const pivot = await screen.findByTestId('mock-planning-pivot-sheet');
    expect(pivot).toHaveAttribute('data-day-index', '1');
    expect(screen.queryByTestId('non-cooking-sheet')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue('Supper at Grandma’s');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('non-cooking-sheet')).not.toBeInTheDocument();
    expect(mocks.saveNonCookingDay).not.toHaveBeenCalled();
  });

  it('does not apply a late save response to the newly selected week', async () => {
    let resolveSave!: () => void;
    mocks.saveNonCookingDay.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const view = renderPlanner(0);
    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    fireEvent.click(screen.getByTestId('non-cooking-save'));
    await waitFor(() =>
      expect(mocks.saveNonCookingDay).toHaveBeenCalledWith('2026-05-12', {
        kind: 'mystery',
        customLabel: null,
      })
    );
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    mocks.setWeekState({
      ...mocks.getWeekState(),
      weekOffset: 1,
      schedule: makeSchedule('2026-05-24'),
    });
    view.rerender(<PlannerPage />);
    await act(async () => resolveSave());
    await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledWith(0, undefined));
    expect(mocks.applySnapshot).not.toHaveBeenCalled();
  });

  it('refreshes a conflicting recipe assignment and retains the editable custom draft', async () => {
    const refreshed = {
      weekOffset: 0,
      status: 0,
      locked: false,
      days: makeAssignedSchedule('2026-05-17', 1),
    };
    mocks.getSchedule.mockResolvedValue(refreshed);
    mocks.saveNonCookingDay.mockRejectedValue({ responseStatusCode: 409 });
    renderPlanner(0);
    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    fireEvent.change(screen.getByTestId('non-cooking-custom-label'), {
      target: { value: 'Birthday' },
    });
    fireEvent.click(screen.getByTestId('non-cooking-save'));
    await waitFor(() => expect(mocks.applySnapshot).toHaveBeenCalledWith(refreshed));
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue('Birthday');
    expect(screen.getByRole('alert')).toHaveTextContent('plan changed');
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(mocks.removeRecipe).not.toHaveBeenCalled();
  });

  it('shows Ask the Family for a locked non-past week', () => {
    renderPlanner(2);

    expect(screen.getByTestId('ask-family-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
  });

  it('shows live voting controls for a voting-open week', () => {
    renderPlanner(1);

    expect(screen.queryByTestId('ask-family-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-status-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('close-voting-btn')).toBeInTheDocument();
    expect(screen.getByTestId('nudge-family-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();

    const actionRow = screen.getByTestId('planner-action-row');
    expect(within(actionRow).getAllByRole('button')[0]).toBe(
      screen.getByTestId('nudge-family-cta')
    );
  });

  describe('converged voting presentation', () => {
    const convergedSession = (overrides: Record<string, unknown> = {}) => ({
      phase: 'converged',
      roundId: 'round-1',
      weekStartDate: '2026-05-11',
      ...overrides,
    });
    const renderVoting = (
      session: any,
      opts: { pending?: boolean; extra?: Record<string, unknown> } = {}
    ) => {
      discoveryMock.session = session;
      const view = renderPlanner(1);
      const schedule = makeSchedule('2026-05-17').map((day, index) =>
        index === 0 && opts.pending !== false ? { ...day, _isPending: true } : day
      );
      mocks.setWeekState({
        ...mocks.getWeekState(),
        weekStartDate: '2026-05-11',
        votingRoundId: 'round-1',
        schedule,
        closeVoting: vi.fn().mockResolvedValue(undefined),
        ...opts.extra,
      });
      view.rerender(<PlannerPage />);
      return view;
    };
    afterEach(() => {
      discoveryMock.session = null;
    });

    it.each([
      ['absent', null],
      ['collecting', { ...convergedSession(), phase: 'collecting' }],
      ['mismatched round', convergedSession({ roundId: 'other' })],
      ['mismatched week', convergedSession({ weekStartDate: '2026-05-18' })],
    ])('keeps the collecting controls for a %s session', (_n, session) => {
      renderVoting(session);
      expect(screen.getByTestId('nudge-family-cta')).toBeInTheDocument();
      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveTextContent('Close Voting');
      expect(close).not.toHaveClass('bg-garden-fill');
      expect(close).toHaveClass('text-hearth-ink');
      expect(document.querySelector('.animate-ping')).toHaveClass('motion-reduce:animate-none');
    });

    it.each([
      ['en', 'Save menu & close voting'],
      ['fr', 'Enregistrer et fermer le vote'],
    ] as const)('promotes Save and close for confirmed convergence (%s)', (loc, label) => {
      mocks.setLocale(loc);
      renderVoting(convergedSession());
      expect(screen.queryByTestId('nudge-family-cta')).not.toBeInTheDocument();
      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveClass('bg-garden-fill', 'text-white', 'py-2');
      expect(close).toHaveTextContent(label);
      expect(close.querySelector('.lucide-check')).toBeInTheDocument();
      expect(close.querySelector('.lucide-ban')).not.toBeInTheDocument();
      expect(document.querySelector('.animate-ping')).not.toBeInTheDocument();
      expect(document.querySelector('.bg-garden-fill.rounded-full.h-2')).toBeInTheDocument();
    });

    it('labels the converged button Close Voting when nothing is pending', () => {
      renderVoting(convergedSession(), { pending: false });
      expect(screen.queryByTestId('nudge-family-cta')).not.toBeInTheDocument();
      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveClass('bg-garden-fill');
      expect(close).toHaveTextContent('Close Voting');
      expect(close.querySelector('.lucide-check')).toBeInTheDocument();
    });

    it('labels the converged button Close Voting when only past dates have pending suggestions', () => {
      const view = renderVoting(convergedSession({ weekStartDate: '2026-05-04' }), {
        pending: false,
      });
      const pastOnlyPendingSchedule = makeSchedule('2026-05-10').map((day, index) =>
        index === 0 ? { ...day, _isPending: true } : day
      );
      mocks.setWeekState({
        ...mocks.getWeekState(),
        weekStartDate: '2026-05-04',
        schedule: pastOnlyPendingSchedule,
      });
      view.rerender(<PlannerPage />);

      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveTextContent('Close Voting');
      expect(close).not.toHaveTextContent('Save menu & close voting');
    });

    it('confirms persisted closure with Menu saved!', async () => {
      renderVoting(convergedSession());
      fireEvent.click(screen.getByTestId('close-voting-btn'));
      expect(await screen.findByTestId('planner-week-finalized')).toHaveTextContent('Menu saved!');
    });
  });

  it('hides Ask the Family for past draft and locked weeks', () => {
    const { unmount } = renderPlanner(0, '2026-05-03');
    expect(screen.queryByTestId('ask-family-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planner-action-row')).not.toBeInTheDocument();

    unmount();
    renderPlanner(2, '2026-05-03');
    expect(screen.queryByTestId('ask-family-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planner-action-row')).not.toBeInTheDocument();
  });

  it('copies and shares the generated nudge link', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: mockClipboardWriteText },
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: mockShare,
      configurable: true,
    });
    renderPlanner(1);

    fireEvent.click(screen.getByTestId('nudge-family-cta'));

    expect(screen.getByTestId('planner-nudge-dialog')).toBeInTheDocument();
    await screen.findByText('http://example.com/discovery');

    fireEvent.click(screen.getByTestId('planner-nudge-copy'));

    await waitFor(() => {
      expect(mockClipboardWriteText).toHaveBeenCalledWith('http://example.com/discovery');
    });
    expect(screen.getByTestId('planner-nudge-copied-feedback')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('planner-nudge-share'));

    await waitFor(() => {
      expect(mockShare).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://example.com/discovery' })
      );
    });
  });

  it('hydrates week offset from URL query on load', async () => {
    mocks.setSearchParams('weekOffset=1');
    renderPlanner(0);

    await waitFor(() => {
      expect(mocks.setWeekOffset).toHaveBeenCalledWith(1);
    });
  });

  it.each([true, false])(
    'captures pending=%s explicitly rather than treating a missing saved occurrence as undated',
    (pending) => {
      const schedule = makeAssignedSchedule(
        '2026-05-10',
        0
      ) as import('@/store/weekStore').UILocalScheduleDay[];
      const firstDay = schedule[0];
      expect(firstDay).toBeDefined();
      if (!firstDay) return;
      schedule[0] = { ...firstDay, _isPending: pending };
      mocks.setWeekState({
        ...mocks.getWeekState(),
        calendar: { referenceWeekStartDate: '2026-05-04' },
        schedule,
        isLoading: false,
      });
      render(<PlannerPage />);
      fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
      expect(screen.getByTestId('mock-ingredient-context')).toHaveTextContent(
        pending ? '"context":"proposed"' : '"context":"assigned"'
      );
      const context = JSON.parse(screen.getByTestId('mock-ingredient-context').textContent!);
      expect(context.supperDate).toBe('2026-05-04');
      expect(context.context).toBe(pending ? 'proposed' : 'assigned');
      if (!pending) expect(context.occurrenceId).toBe('');
    }
  );

  it('shows recipe details sheet when clicking the recipe name', async () => {
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: makeAssignedSchedule('2026-05-10', 0),
    });
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    const nameBtn = within(card).getByTestId('edit-recipe-button');
    fireEvent.click(nameBtn);

    const detailSheet = screen.getByTestId('mock-recipe-detail-sheet');
    expect(detailSheet).toBeInTheDocument();
    expect(detailSheet.getAttribute('data-recipe-id')).toBe('11111111-1111-1111-1111-111111111111');
    expect(detailSheet).toHaveTextContent('May 4');
    expect(detailSheet).toHaveAttribute('data-planning-loading', 'true');
    expect(await screen.findByTestId('mock-planned')).toHaveTextContent('May 4');
    expect(detailSheet).toHaveAttribute('data-planning-loading', 'false');
    fireEvent.click(screen.getByTestId('mock-planned'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it('opens Similar search from Planner detail without reopening detail', () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-find-similar'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/recipes?similarTo=11111111-1111-1111-1111-111111111111'
    );
  });

  it('does not claim Planned when the captured Planner occurrence changed', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });
    const changed = makeAssignedSchedule('2026-05-10', 0);
    const changedFirst = changed[0];
    expect(changedFirst).toBeDefined();
    if (!changedFirst) return;
    changedFirst.plan = mealPlan({
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Replacement',
      image: '',
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: changed,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalled());
    expect(screen.queryByTestId('mock-planned')).not.toBeInTheDocument();
    expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent('Review plan');
    expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
      'data-planning-needs-check',
      'true'
    );
    fireEvent.click(screen.getByTestId('mock-review-plan'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
  });

  it('opens the captured Sunday in a later week across calendar rollover', async () => {
    mocks.setSearchParams(
      'detailRecipe=11111111-1111-1111-1111-111111111111&planDate=2026-05-17&referenceWeekStartDate=2026-05-04'
    );
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 6),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-18',
        capturedAtUtc: '2026-05-18T12:00:00Z',
        currentWeekStartDate: '2026-05-18',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-19T00:00:00Z',
      },
      days: makeAssignedSchedule('2026-05-17', 6),
    });
    render(<PlannerPage />);
    expect(await screen.findByTestId('mock-planned')).toHaveTextContent('May 17');
    fireEvent.click(screen.getByTestId('mock-planned'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?dayIndex=6&weekOffset=1&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it('retires Planned after the displayed occurrence changes in a background refresh', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: makeAssignedSchedule('2026-05-10', 0),
    });
    const view = render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    expect(await screen.findByTestId('mock-planned')).toBeInTheDocument();
    const changed = makeAssignedSchedule('2026-05-10', 0);
    const changedFirst = changed[0];
    expect(changedFirst).toBeDefined();
    if (!changedFirst) return;
    changedFirst.plan = mealPlan({
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Replacement',
      image: '',
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: changed,
    });
    mocks.setWeekState({ ...mocks.getWeekState(), schedule: changed });
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('mock-planned')).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
      'data-planning-loading',
      'true'
    );
    expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent('Review plan');
    expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
      'data-planning-message-tone',
      'alert'
    );
  });

  it.each([
    {
      mealStatus: 2,
      preparedOn: '2026-05-03',
      expectedMessage: 'Prepared on Sun, May 3',
      expectedTone: 'prepared',
      expectedPrimary: 'Plan for another day',
      expectedSecondary: 'Open Mon, May 4 in Planner',
      secondaryTestId: 'action-open-day-in-planner',
    },
    {
      mealStatus: 4,
      preparedOn: undefined,
      expectedMessage: 'Your household is still voting on Mon, May 4.',
      expectedTone: 'status',
      expectedPrimary: 'Open voting in Planner',
      expectedSecondary: 'Plan for another day',
      secondaryTestId: 'action-plan-another-day',
    },
  ])(
    'shows distinct calm status messaging and actions for status $mealStatus without a false Planned claim',
    async ({
      mealStatus,
      preparedOn,
      expectedMessage,
      expectedTone,
      expectedPrimary,
      expectedSecondary,
      secondaryTestId,
    }) => {
      mocks.setPlannerState({
        currentWeekOffset: 0,
        activeTab: 'planner',
        setWeekOffset: mocks.setWeekOffset,
        setActiveTab: mocks.setActiveTab,
        setGroceryState: mocks.setGroceryState,
      });
      const days = makeAssignedSchedule('2026-05-10', 0);
      const firstDay = days[0];
      expect(firstDay).toBeDefined();
      if (!firstDay) return;
      firstDay.status = mealStatus;
      if (preparedOn) {
        (firstDay as { preparation?: { preparedOn: string } }).preparation = { preparedOn };
      }
      mocks.setWeekState({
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
      });
      mocks.getSchedule.mockResolvedValue({
        calendar: {
          timeZone: 'UTC',
          today: '2026-05-04',
          capturedAtUtc: '2026-05-04T12:00:00Z',
          currentWeekStartDate: '2026-05-04',
          referenceWeekStartDate: '2026-05-04',
          nextDayAtUtc: '2026-05-05T00:00:00Z',
        },
        days,
      });
      render(<PlannerPage />);
      fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
      expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent(expectedPrimary);
      expect(screen.getByTestId(secondaryTestId)).toHaveTextContent(expectedSecondary);
      expect(screen.getByTestId('mock-planning-message')).toHaveTextContent(expectedMessage);
      expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
        'data-planning-message-tone',
        expectedTone
      );
      expect(screen.queryByTestId('mock-planned')).not.toBeInTheDocument();
      expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
        'data-planning-needs-check',
        'false'
      );
      expect(mocks.assignRecipe).not.toHaveBeenCalled();
    }
  );

  it('hides the prepared notification in RecipeDetailSheet once past the planned meal date while preserving recovery actions', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    const days = makeAssignedSchedule('2026-05-10', 0);
    const firstDay = days[0];
    expect(firstDay).toBeDefined();
    if (!firstDay) return;
    firstDay.status = 2;
    (firstDay as { preparation?: { preparedOn: string } }).preparation = {
      preparedOn: '2026-05-03',
    };
    mocks.setWeekState({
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
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-05',
        capturedAtUtc: '2026-05-05T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-06T00:00:00Z',
      },
      days,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent('Plan for another day');
    expect(screen.getByTestId('action-open-day-in-planner')).toHaveTextContent(
      'Open Mon, May 4 in Planner'
    );
    expect(screen.queryByTestId('mock-planning-message')).not.toBeInTheDocument();
  });

  it('ignores a late Planned click read after detail closes', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    const days = makeAssignedSchedule('2026-05-10', 0);
    mocks.setWeekState({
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
    });
    const response = {
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days,
    };
    let finish!: (value: typeof response) => void;
    mocks.getSchedule.mockResolvedValueOnce(response).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(await screen.findByTestId('mock-planned'));
    fireEvent.click(screen.getByTestId('mock-recipe-detail-close'));
    await act(async () => finish(response));
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('shows planning pivot sheet when clicking the change recipe button', () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    const changeBtn = within(card).getByTestId('change-recipe-button');
    fireEvent.click(changeBtn);

    const pivotSheet = screen.getByTestId('mock-planning-pivot-sheet');
    expect(pivotSheet).toBeInTheDocument();
    expect(pivotSheet.getAttribute('data-day-index')).toBe('0');
  });

  it('hides the change recipe button for a pending family suggestion', () => {
    const schedule = makeAssignedSchedule('2026-05-10', 0) as any[];
    schedule[0]._isPending = true;

    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      schedule,
      isLoading: false,
      status: 1,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    expect(card).toHaveTextContent('Pasta Carbonara');
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
    expect(within(card).queryByTestId('change-recipe-button')).not.toBeInTheDocument();
    expect(within(card).getByTestId('edit-recipe-button')).toBeInTheDocument();
  });

  it('does not render start-cook-mode or view-recipe-button on the cards', () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });

    render(<PlannerPage />);

    expect(screen.queryByTestId('view-recipe-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('start-cook-mode')).not.toBeInTheDocument();
  });

  it('shows pivot sheet for Ordered In days with remove recipe visible but plan later disabled', () => {
    const schedule = makeAssignedSchedule('2026-05-10', 0) as any[];
    schedule[0].status = 3;
    schedule[0].plan = notCookingPlan({ kind: 'order_in' });

    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      schedule,
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    const orderedInBtn = within(card).getByTestId('ordered-in-indicator');
    fireEvent.click(orderedInBtn);

    const pivotSheet = screen.getByTestId('mock-planning-pivot-sheet');
    expect(pivotSheet).toBeInTheDocument();
    expect(pivotSheet.getAttribute('data-has-recipe')).toBe('true');
    expect(pivotSheet.getAttribute('data-has-plan-later')).toBe('false');
  });
});
