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
import { emptyPlan, headlineDish, mealPlan } from '@/lib/planner/supperPlan';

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

describe('Planner result trust', () => {
  const query = 'success=1&dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-11';
  const receipt = {
    weekOffset: 0,
    dayIndex: 0,
    referenceWeekStartDate: '2026-05-11',
    date: '2026-05-11',
    recipeId: '11111111-1111-1111-1111-111111111111',
    recipeName: 'Pasta Carbonara',
  };
  const remember = (overrides = {}) =>
    sessionStorage.setItem('wfs.planning-result', JSON.stringify({ ...receipt, ...overrides }));
  const noWrites = () => {
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    expect(mocks.resolveOccupiedSlot).not.toHaveBeenCalled();
    expect(mocks.commitMove).not.toHaveBeenCalled();
  };
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    sessionStorage.clear();
    mocks.setSearchParams(query);
    mocks.getSchedule.mockReset().mockResolvedValue({ days: makeSchedule('2026-05-17') });
  });
  it('does not invent confirmation or emphasis from a success query alone', async () => {
    renderPlanner(0);
    await act(async () => {});
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(mocks.getSchedule).not.toHaveBeenCalled();
    noWrites();
  });
  it('ignores an incoherent receipt whose date differs from its week and index', async () => {
    remember({ date: '2026-05-12' });
    renderPlanner(0);
    await act(async () => {});
    expect(mocks.getSchedule).not.toHaveBeenCalled();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
  it('reads authoritative state then confirms once transiently, retiring old URL/reload receipts', async () => {
    remember();
    const view = renderPlanner(0);
    await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledWith(0, '2026-05-11', true));
    await waitFor(() =>
      expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).toHaveClass(
        'ring-4'
      )
    );
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planner-confirmation-refresh')).not.toBeInTheDocument();
    expect(mocks.applySnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ days: makeSchedule('2026-05-17') })
    );
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-11',
      { scroll: false }
    );
    view.rerender(<PlannerPage />);
    view.unmount();
    renderPlanner(0);
    await act(async () => {});
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(mocks.getSchedule).toHaveBeenCalledTimes(1);
    noWrites();
  });
  it('fades the planning highlight ring after about three seconds, then removes it', async () => {
    remember();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const meal = () => within(screen.getByTestId('day-card-0')).getByTestId('planner-meal');
    await waitFor(() => expect(meal()).toHaveClass('ring-4', 'ring-sage'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(meal()).toHaveClass('ring-4', 'ring-sage');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(meal()).toHaveClass('ring-transparent', 'transition-shadow');
    expect(meal()).not.toHaveClass('ring-sage');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(meal()).not.toHaveClass('ring-4');
    expect(meal()).not.toHaveClass('ring-transparent');
  });
  it('removes the planning highlight ring without a transition under reduced motion', async () => {
    remember();
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const meal = () => within(screen.getByTestId('day-card-0')).getByTestId('planner-meal');
    await waitFor(() => expect(meal()).toHaveClass('ring-4', 'ring-sage'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2800);
    });
    expect(meal()).toHaveClass('ring-sage');
    expect(meal()).not.toHaveClass('ring-transparent');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(meal()).not.toHaveClass('ring-4');
  });
  it('keeps a replacement receipt after the highlight ring has faded', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    await screen.findByTestId('planner-planning-confirmation');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).not.toHaveClass(
      'ring-4'
    );
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
  });
  it('keeps replacement spillover readable without Refresh until keyboard dismissal, then prevents replay', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    const view = renderPlanner(0);
    expect(await screen.findByTestId('planner-planning-confirmation')).toHaveTextContent(
      'The following week was full. Lasagna moved to Monday, May 25.'
    );
    expect(screen.getByTestId('planner-planning-confirmation')).toHaveTextContent(
      'Pasta Carbonara'
    );
    expect(screen.queryByTestId('planner-confirmation-refresh')).not.toBeInTheDocument();
    expect(mocks.addToast).not.toHaveBeenCalled();
    const dismiss = screen.getByTestId('planner-confirmation-dismiss');
    expect(dismiss).toHaveAccessibleName('Close');
    fireEvent.click(dismiss);
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    view.unmount();
    renderPlanner(0);
    await act(async () => {});
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    noWrites();
  });
  it('shows a routine drop replacement as a concise toast without an inline banner', async () => {
    remember({ original: { action: 'drop', recipeName: 'Lasagna', sourceDate: receipt.date } });
    renderPlanner(0);
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Lasagna was removed from Monday, May 11. The recipe remains in your library.',
      })
    );
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-11',
      { scroll: false }
    );
    noWrites();
  });
  it('shows a same-week replacement move as a concise toast without repeating the new plan', async () => {
    remember({
      original: {
        action: 'tomorrow',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-12',
      },
    });
    renderPlanner(0);
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Lasagna moved to Tuesday, May 12.',
      })
    );
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    noWrites();
  });
  it('keeps off-screen cross-week replacement persistent below the sticky header with top spacing', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-18',
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const card = await screen.findByTestId('planner-planning-confirmation');
    expect(card).toHaveAttribute('role', 'status');
    expect(card).toHaveClass('bg-sage-50', 'border-garden-line');
    expect(card.parentElement).toHaveClass('mt-3');
    const header = document.querySelector('header')!;
    expect(header.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
  it('keeps spillover receipts persistent with a 48px Close control and Garden styling', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const card = await screen.findByTestId('planner-planning-confirmation');
    expect(card).toHaveClass('bg-sage-50', 'border-garden-line');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
    expect(screen.getByTestId('planner-confirmation-dismiss')).toHaveAccessibleName('Close');
  });
  it('shows a failed refresh as a persistent Hearth alert with a primary Refresh button', async () => {
    remember();
    mocks.getSchedule.mockRejectedValueOnce(new Error('offline'));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const card = await screen.findByTestId('planner-planning-confirmation');
    expect(card).toHaveAttribute('role', 'alert');
    expect(card).toHaveClass('bg-terracotta-50', 'border-hearth-line');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
    expect(screen.getByTestId('planner-confirmation-refresh')).toHaveAccessibleName('Refresh');
  });
  it('retires replacement feedback on context departure without replay on Back', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    const view = renderPlanner(0);
    expect(await screen.findByTestId('planner-planning-confirmation')).toHaveTextContent(
      'moved to Monday, May 25'
    );
    mocks.setSearchParams('weekOffset=1&referenceWeekStartDate=2026-05-11');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    mocks.setSearchParams(query);
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 0 });
    view.rerender(<PlannerPage />);
    await act(async () => {});
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(mocks.getSchedule).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, new Error('offline')])(
    'retains saved-but-unrefreshed context and retries reads only: %s',
    async (failure) => {
      remember();
      if (failure instanceof Error) mocks.getSchedule.mockRejectedValueOnce(failure);
      else mocks.getSchedule.mockResolvedValueOnce(failure);
      renderPlanner(0);
      expect(await screen.findByTestId('planner-planning-confirmation')).toHaveTextContent(
        'was saved'
      );
      expect(screen.getByTestId('planner-planning-confirmation')).toHaveTextContent(
        'could not refresh'
      );
      expect(sessionStorage.getItem('wfs.planning-result')).not.toBeNull();
      expect(mocks.addToast).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('planner-confirmation-refresh'));
      await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
      expect(mocks.addToast).not.toHaveBeenCalled();
      noWrites();
    }
  );
  it('shows current state and changed-plan guidance after retry, without old success or another Refresh', async () => {
    remember();
    mocks.getSchedule.mockRejectedValueOnce(new Error('offline'));
    renderPlanner(0);
    await screen.findByTestId('planner-confirmation-refresh');
    const changed = makeSchedule('2026-05-17');
    const changedFirst = changed[0];
    const firstDish = headlineDish(changedFirst?.plan)?.recipe;
    expect(firstDish).toBeTruthy();
    if (!changedFirst || !firstDish) return;
    changedFirst.plan = mealPlan({
      ...firstDish,
      id: '22222222-2222-2222-2222-222222222222',
    });
    mocks.getSchedule.mockResolvedValue({ days: changed });
    fireEvent.click(screen.getByTestId('planner-confirmation-refresh'));
    await waitFor(() =>
      expect(screen.getByTestId('planner-planning-confirmation')).toHaveTextContent('has changed')
    );
    expect(mocks.applySnapshot).toHaveBeenCalledWith(expect.objectContaining({ days: changed }));
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(screen.queryByTestId('planner-confirmation-refresh')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).not.toHaveClass(
      'ring-4'
    );
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    noWrites();
  });
  it('treats adding a secondary dish to an existing meal as confirmed without a changed-plan warning', async () => {
    const multiDish = makeSchedule('2026-05-17');
    const firstDay = multiDish[0];
    const primaryDish = headlineDish(firstDay?.plan)?.recipe;
    expect(primaryDish).toBeTruthy();
    if (!firstDay || !primaryDish) return;
    const sideId = '33333333-3333-3333-3333-333333333333';
    firstDay.plan = {
      kind: 'meal',
      dishes: [
        { role: 'main', recipe: primaryDish },
        {
          role: 'side',
          recipe: {
            ...primaryDish,
            id: sideId,
            name: 'Garlic Bread',
          },
        },
      ],
    };
    mocks.getSchedule.mockResolvedValue({ days: multiDish });
    remember({ recipeId: sideId, recipeName: 'Garlic Bread' });
    renderPlanner(0);
    await waitFor(() =>
      expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).toHaveClass(
        'ring-4'
      )
    );
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    noWrites();
  });
  it('names the affected date and offers Review day recovery when the saved plan genuinely changed', async () => {
    remember();
    const changed = makeSchedule('2026-05-17');
    const changedFirst = changed[0];
    const firstDish = headlineDish(changedFirst?.plan)?.recipe;
    expect(firstDish).toBeTruthy();
    if (!changedFirst || !firstDish) return;
    changedFirst.plan = mealPlan({
      ...firstDish,
      id: '22222222-2222-2222-2222-222222222222',
    });
    mocks.getSchedule.mockResolvedValue({ days: changed });
    renderPlanner(0);
    const banner = await screen.findByTestId('planner-planning-confirmation');
    expect(banner).toHaveTextContent('Monday, May 11');
    expect(banner).toHaveTextContent('has changed');
    const reviewBtn = screen.getByTestId('planner-confirmation-review');
    expect(reviewBtn).toHaveAccessibleName('Review day');
    const dayCard = screen.getByTestId('day-card-0');
    const focusSpy = vi.spyOn(dayCard, 'focus');
    fireEvent.click(reviewBtn);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    expect(focusSpy).toHaveBeenCalled();
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
  });
  it.each(['week', 'reference', 'receipt'])(
    'rejects a late reconciliation after changing %s',
    async (departure) => {
      remember();
      let finish!: (value: unknown) => void;
      mocks.getSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const view = renderPlanner(0);
      await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledTimes(1));
      if (departure === 'week') {
        mocks.setSearchParams('weekOffset=1&referenceWeekStartDate=2026-05-11');
        mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
        view.rerender(<PlannerPage />);
      } else if (departure === 'reference') {
        mocks.setSearchParams(
          'success=1&dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-18'
        );
        view.rerender(<PlannerPage />);
      } else
        remember({ recipeName: 'Newer return', recipeId: '22222222-2222-2222-2222-222222222222' });
      await act(async () => finish({ days: makeSchedule('2026-05-17') }));
      expect(mocks.applySnapshot).not.toHaveBeenCalled();
      expect(mocks.addToast).not.toHaveBeenCalled();
      expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
      if (departure === 'receipt')
        expect(sessionStorage.getItem('wfs.planning-result')).toContain('Newer return');
      noWrites();
    }
  );
});
