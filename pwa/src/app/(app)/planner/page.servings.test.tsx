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
import {
  emptyPlan,
  headlineDish,
  mealPlan,
  notCookingPlan,
  planFromNonCooking,
} from '@/lib/planner/supperPlan';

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

describe('PlannerPage servings and week navigation', () => {
  it('keeps an uncommitted uncertain draft through failed checking until explicit retry and one deliberate save', async () => {
    mocks.servingsGet.mockReset();
    mocks.servingsPut.mockReset();
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'before',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d) => ({
        date: d.date,
        servings: 4,
        overrideServings: null,
        editable: true,
      })),
    };
    mocks.servingsGet
      .mockResolvedValueOnce({ data: baseline })
      .mockRejectedValueOnce(new Error('read unavailable'));
    mocks.servingsPut.mockRejectedValueOnce(new Error('reply lost'));
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    fireEvent.change(await screen.findByTestId('portion-input-2026-05-13'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByTestId('save-portions'));
    expect(screen.queryByTestId('portions-review')).not.toBeInTheDocument();
    const retryBtn = await screen.findByTestId('portions-retry-review');
    expect(screen.getByTestId('save-portions')).toBeDisabled();
    mocks.servingsGet.mockResolvedValue({ data: { ...baseline, version: 'fresh' } });
    fireEvent.click(retryBtn);
    const review = await screen.findByTestId('portions-saved-review');
    expect(screen.getByTestId('portion-input-2026-05-13')).toHaveValue(6);
    expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
    mocks.servingsPut.mockResolvedValueOnce({ data: { ...baseline, version: 'saved' } });
    fireEvent.click(within(review).getByTestId('portions-save-recovered'));
    await waitFor(() => expect(screen.getByTestId('at-the-table-mode')).toBeVisible());
    expect(mocks.servingsPut).toHaveBeenCalledTimes(2);
    expect(mocks.servingsPut.mock.calls[1]?.[0]).toMatchObject({
      expectedVersion: 'fresh',
      days: [{ date: expect.anything(), servings: 6 }],
    });
  });

  it.each(['count', 'departure'])(
    'accepts an authoritative matching %s intent automatically without replay',
    async (kind) => {
      mocks.servingsGet.mockReset();
      mocks.servingsPut.mockReset();
      const baseline = {
        referenceWeekStartDate: '2026-05-11',
        weekStartDate: '2026-05-11',
        weekOffset: 0,
        version: 'before',
        defaultServings: 4,
        days: makeSchedule('2026-05-17').map((d) => ({
          date: d.date,
          servings: 4,
          overrideServings: null,
          editable: true,
        })),
      };
      const saved = {
        ...baseline,
        version: 'committed',
        defaultServings: 4,
        days: baseline.days.map((d) =>
          d.date === '2026-05-13'
            ? {
                ...d,
                servings: 6,
                overrideServings: 6,
              }
            : d
        ),
      };
      mocks.servingsGet
        .mockResolvedValueOnce({ data: baseline })
        .mockResolvedValue({ data: saved });
      mocks.servingsPut.mockRejectedValue(new Error('reply lost'));
      renderPlanner(0);
      fireEvent.click(screen.getByTestId('at-the-table-mode'));
      await screen.findByTestId('portion-input-2026-05-13');
      fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), {
        target: { value: '6' },
      });
      if (kind === 'departure') fireEvent.click(screen.getByTestId('grocery-tab'));
      else fireEvent.click(screen.getByTestId('save-portions'));

      await waitFor(() => expect(screen.getByTestId('at-the-table-mode')).toBeVisible());
      expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
      if (kind === 'departure')
        await waitFor(() => expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery'));
    }
  );

  it.each(['lost reply', 'in-flight reload'])(
    'reconciles an uncertain portions save after %s automatically without replay',
    async (failure) => {
      mocks.servingsGet.mockReset();
      mocks.servingsPut.mockReset();
      const baseline = {
        referenceWeekStartDate: '2026-05-11',
        weekStartDate: '2026-05-11',
        weekOffset: 0,
        version: 'before',
        defaultServings: 4,
        days: makeSchedule('2026-05-17').map((d) => ({
          date: d.date,
          servings: 4,
          overrideServings: null,
          editable: true,
        })),
      };
      const saved = {
        ...baseline,
        version: 'committed',
        days: baseline.days.map((d) =>
          d.date === '2026-05-13' ? { ...d, servings: 6, overrideServings: 6 } : d
        ),
        groceryRefresh: { status: 'failed', version: 'committed' },
      };
      mocks.servingsGet
        .mockResolvedValueOnce({ data: baseline })
        .mockRejectedValueOnce(new Error('read temporarily down'));
      mocks.servingsPut.mockImplementation(() =>
        failure === 'lost reply' ? Promise.reject(new Error('reply lost')) : new Promise(() => {})
      );
      const first = renderPlanner(0);
      fireEvent.click(screen.getByTestId('at-the-table-mode'));
      fireEvent.change(await screen.findByTestId('portion-input-2026-05-13'), {
        target: { value: '6' },
      });
      fireEvent.click(screen.getByTestId('save-portions'));
      await waitFor(() => expect(mocks.servingsPut).toHaveBeenCalledTimes(1));
      if (failure === 'lost reply') await screen.findByTestId('portions-retry-review');
      first.unmount();
      mocks.servingsGet.mockReset();
      mocks.servingsGet.mockResolvedValue({ data: saved });
      renderPlanner(0);
      await waitFor(() =>
        expect(mocks.getWeekState().groceryRefresh).toMatchObject({
          status: 'failed',
          version: 'committed',
        })
      );
      await waitFor(() =>
        expect(sessionStorage.getItem('wfs-portions-draft:2026-05-11')).toBeNull()
      );
      expect(screen.getByTestId('at-the-table-mode')).toBeVisible();
      expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
    }
  );

  it('requires exact override intent when reconciling a count edit', async () => {
    mocks.servingsGet.mockReset();
    mocks.servingsPut.mockReset();
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'before',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d) => ({
        date: d.date,
        servings: 4,
        overrideServings: null,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValueOnce({ data: baseline }).mockResolvedValue({
      data: {
        ...baseline,
        version: 'other',
        defaultServings: 6,
        days: baseline.days.map((d) => ({
          ...d,
          servings: 6,
          overrideServings: null,
        })),
      },
    });
    mocks.servingsPut.mockRejectedValue(new Error('reply lost'));
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByTestId('save-portions'));
    await screen.findByTestId('portions-saved-review');
    expect(screen.getByTestId('save-portions')).toBeDisabled();
    expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
  });

  it('saves one dated draft and returns before grocery work is current', async () => {
    const days = makeSchedule('2026-05-17').map((d) => ({
      date: d.date,
      servings: 2,
      overrideServings: null,
      editable: true,
    }));
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'baseline',
      defaultServings: null,
      days,
      groceryRefresh: { status: 'current', version: 'baseline' },
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({
      data: {
        ...baseline,
        version: 'saved',
        days: days.map((d, i) => (i === 2 ? { ...d, servings: 6, overrideServings: 6 } : d)),
        groceryRefresh: { status: 'updating', version: 'saved' },
      },
    });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), { target: { value: '6' } });
    expect(mocks.servingsPut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('save-portions'));
    await waitFor(() =>
      expect(mocks.servingsPut).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedVersion: 'baseline',
          days: [{ date: '2026-05-13', servings: 6 }],
        }),
        expect.anything()
      )
    );
    await waitFor(() =>
      expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('at-the-table-mode')).toBeVisible();
  });

  it('saves only a date portion edit without usual mutation or unchanged rows', async () => {
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'baseline',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d, i) => ({
        date: d.date,
        servings: i === 2 ? 6 : 4,
        overrideServings: i === 2 ? 6 : null,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({ data: { ...baseline, version: 'saved' } });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const input = await screen.findByTestId('portion-input-2026-05-13');
    expect(screen.queryByTestId('usual-portions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reset-portions-2026-05-13')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: '4' } });
    expect(input).toHaveValue(4);
    fireEvent.click(screen.getByTestId('save-portions'));
    await waitFor(() =>
      expect(mocks.servingsPut).toHaveBeenCalledWith(
        expect.objectContaining({
          days: [{ date: '2026-05-13', servings: 4 }],
        }),
        expect.anything()
      )
    );
    expect(mocks.servingsPut.mock.calls[0]?.[0]).not.toHaveProperty('defaultServings');
  });
  it('auto-saves valid edits on tab departure and pauses invalid departure with Hearth discard escape', async () => {
    mocks.servingsGet.mockReset();
    mocks.servingsPut.mockReset();
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      version: 'baseline',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d) => ({
        date: d.date,
        servings: 4,
        overrideServings: null,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({ data: { ...baseline, version: 'saved' } });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const input = await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(screen.getByTestId('grocery-tab'));
    expect(mocks.setActiveTab).not.toHaveBeenCalledWith('grocery');
    expect(screen.getByTestId('portions-departure')).toBeInTheDocument();
    expect(screen.getByTestId('portions-save-continue')).toBeDisabled();
    fireEvent.click(screen.getByTestId('portions-discard'));
    await waitFor(() => expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery'));
    expect(mocks.servingsPut).not.toHaveBeenCalled();

    mocks.setActiveTab.mockClear();
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const secondInput = await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(secondInput, { target: { value: '6' } });
    fireEvent.click(screen.getByTestId('grocery-tab'));
    await waitFor(() => expect(mocks.servingsPut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery'));
    expect(screen.queryByTestId('portions-departure')).not.toBeInTheDocument();
  });

  it('keeps confirmed saves usable when draft storage is unavailable', async () => {
    const originalGet = Storage.prototype.getItem;
    const originalRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key.startsWith('wfs-portions-draft:')) throw new Error('denied');
      return originalGet.call(this, key);
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) {
      if (key.startsWith('wfs-portions-draft:')) throw new Error('denied');
      return originalRemove.call(this, key);
    });
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      version: 'before',
      days: makeSchedule('2026-05-17').map((d) => ({ date: d.date, servings: 4, editable: true })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({
      data: {
        ...baseline,
        version: 'saved',
        groceryRefresh: { status: 'updating', version: 'saved' },
      },
    });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    fireEvent.change(await screen.findByTestId('portion-input-2026-05-13'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByTestId('save-portions'));
    await waitFor(() => expect(screen.getByTestId('at-the-table-mode')).toBeVisible());
    expect(mocks.getWeekState().groceryRefresh).toMatchObject({ version: 'saved' });
  });
  it('removes an obsolete persisted draft when a date override is changed back', async () => {
    mocks.servingsGet.mockResolvedValue({
      data: {
        referenceWeekStartDate: '2026-05-11',
        version: 'before',
        defaultServings: 4,
        days: makeSchedule('2026-05-17').map((d) => ({
          date: d.date,
          servings: 4,
          overrideServings: 4,
          editable: true,
        })),
      },
    });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const dateInput = await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(dateInput, { target: { value: '5' } });
    expect(sessionStorage.getItem('wfs-portions-draft:2026-05-11')).toContain('"2026-05-13":"5"');
    fireEvent.change(dateInput, { target: { value: '4' } });
    expect(sessionStorage.getItem('wfs-portions-draft:2026-05-11')).toBeNull();
  });

  it('does not restore an older session over a newly opened serving read', async () => {
    const key = '2026-05-11';
    sessionStorage.setItem(
      `wfs-portions-draft:${key}`,
      JSON.stringify({
        key,
        state: {
          referenceWeekStartDate: '2026-05-11',
          weekStartDate: '2026-05-11',
          version: 'stored',
          weekOffset: 0,
          days: makeSchedule('2026-05-17').map((d) => ({
            date: d.date,
            servings: 4,
            editable: true,
          })),
        },
        draft: { '2026-05-13': '8' },
      })
    );
    mocks.servingsGet.mockReturnValue(new Promise(() => {}));
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument();
  });

  it('does not show retained old-week rows while opening another week', async () => {
    mocks.servingsGet.mockResolvedValueOnce({
      data: {
        version: 'old',
        weekOffset: 0,
        referenceWeekStartDate: '2026-05-11',
        days: makeSchedule('2026-05-17').map((day) => ({
          date: day.date,
          servings: 2,
          editable: true,
        })),
      },
    });
    const view = renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    view.rerender(<PlannerPage />);
    mocks.servingsGet.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument();
  });
  it('does not install an old serving read after changing the displayed week', async () => {
    let resolve!: (value: unknown) => void;
    mocks.servingsGet.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const view = renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    view.rerender(<PlannerPage />);
    await act(async () =>
      resolve({
        data: {
          version: 'old',
          weekOffset: 0,
          referenceWeekStartDate: '2026-05-11',
          days: makeSchedule('2026-05-17').map((day) => ({
            date: day.date,
            servings: 6,
            editable: true,
          })),
        },
      })
    );
    expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument();
    expect(screen.getByTestId('at-the-table-mode')).toBeVisible();
  });
  it('does not install an old save acknowledgement into another week grocery state', async () => {
    const baseline = {
      version: 'old',
      weekOffset: 0,
      referenceWeekStartDate: '2026-05-11',
      days: makeSchedule('2026-05-17').map((day) => ({
        date: day.date,
        servings: 2,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    let resolve!: (value: unknown) => void;
    mocks.servingsPut.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const view = renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), { target: { value: '6' } });
    fireEvent.click(screen.getByTestId('save-portions'));
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    mocks.setWeekState({
      ...mocks.getWeekState(),
      weekOffset: 1,
      groceryRefresh: { status: 'current', version: 'new-week' },
    });
    view.rerender(<PlannerPage />);
    await act(async () =>
      resolve({
        data: {
          ...baseline,
          version: 'saved',
          groceryRefresh: { status: 'updating', version: 'old-week' },
        },
      })
    );
    expect(mocks.getWeekState().groceryRefresh).toEqual({ status: 'current', version: 'new-week' });
  });
  it('offers the separate inline Portions control without hiding voting', () => {
    renderPlanner(0);
    expect(screen.getByTestId('at-the-table-mode')).toHaveAccessibleName('Portions');
    expect(screen.getByTestId('ask-family-cta')).toBeVisible();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
    mocks.setLocale('en');
    mocks.getVotingLink.mockResolvedValue('http://example.com/discovery');
    mocks.assignRecipe.mockResolvedValue(undefined);
    mocks.resolveOccupiedSlot.mockResolvedValue(undefined);
    mocks.saveNonCookingDay.mockResolvedValue(undefined);
    mocks.getSchedule.mockResolvedValue({
      weekOffset: 0,
      status: 0,
      locked: false,
      days: makeSchedule('2026-05-17'),
    });

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query) => ({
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

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mockClipboardWriteText },
    });

    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: mockShare,
    });
  });

  for (const locale of ['en', 'fr'] as const) {
    it.each([
      [1, '1 voted', '1 vote'],
      [2, '2 voted', '2 votes'],
      [12, '12 voted', '12 votes'],
      [0, 'Chosen', 'Choisie'],
      [undefined, 'Chosen', 'Choisie'],
    ] as const)(`localizes assigned and pending counts in ${locale}: %s`, (count, en, fr) => {
      mocks.setLocale(locale);
      const view = renderPlanner(0);
      const state = mocks.getWeekState();
      const firstDish = headlineDish(state.schedule[0].plan)?.recipe;
      expect(firstDish).toBeTruthy();
      state.schedule[0] = {
        ...state.schedule[0],
        plan: mealPlan({ ...firstDish!, voteCount: count }),
      };
      // Missing metadata falls back to the recipe count; missing both uses chosen.
      state.schedule[1] = {
        ...state.schedule[1],
        plan: mealPlan({ ...firstDish!, voteCount: count === undefined ? undefined : 12 }),
        _isPending: true,
        _voteCount: count,
      };
      mocks.setWeekState({ ...state });
      view.rerender(<PlannerPage />);
      for (const index of [0, 1]) {
        const row = within(screen.getByTestId(`day-card-${index}`));
        expect(row.getByTestId('vote-count').textContent).toBe(locale === 'fr' ? fr : en);
        expect(row.queryByTestId('change-recipe-button') !== null).toBe(index === 0);
      }
      expect(mocks.assignRecipe).not.toHaveBeenCalled();
    });
  }

  it.each([
    ['en', '2026-05-10', 'May 4 — 10', 'Mon', 'May'],
    ['fr', '2026-05-10', '4 — 10 mai', 'lun.', 'mai'],
    ['en', '2026-06-07', 'Jun 1 — 7', 'Mon', 'Jun'],
    ['fr', '2026-05-03', '27 avr. — 3 mai', 'lun.', 'avr.'],
  ] as const)('localizes planner dates in %s for %s', (locale, sunday, range, weekday, month) => {
    mocks.setLocale(locale);
    renderPlanner(0, sunday);
    expect(screen.getByRole('heading', { name: range })).toBeInTheDocument();
    const date = within(screen.getByTestId('day-card-0')).getByTestId('planner-date');
    expect(within(date).getByText(weekday)).toBeInTheDocument();
    expect(within(date).getByText(month)).toBeInTheDocument();
  });

  it.each(['en', 'fr'] as const)('uses localized readable planner labels in %s', (locale) => {
    mocks.setLocale(locale);
    renderPlanner(0);
    expect(screen.getByTestId('week-range')).toHaveTextContent(
      locale === 'fr' ? 'Cette semaine' : 'This week'
    );
    for (const action of screen.getAllByTestId('plan-meal-button')) {
      expect(action).toHaveAccessibleName(locale === 'fr' ? 'Planifier le souper' : 'Plan supper');
    }
  });

  it.each([-3, -1, 1, 3])('points the return control toward this week from offset %s', (offset) => {
    mocks.setSearchParams(`weekOffset=${offset}&view=family`);
    renderPlanner(0, '2026-05-17', offset);
    const button = screen.getByTestId('planner-this-week-pill');
    expect(button).toHaveAccessibleName('Back to this week');
    expect(button).toHaveAttribute('title', 'Back to this week');
    const arrow = button.querySelector('svg')!;
    expect(arrow).toHaveClass(offset < 0 ? 'lucide-chevron-right' : 'lucide-chevron-left');
    expect(arrow).toHaveAttribute('aria-hidden', 'true');
    expect(offset < 0 ? button.lastChild : button.firstChild).toBe(arrow);
    expect(button.textContent).toBe('Back to this week');
    fireEvent.click(button);
    expect(mocks.replace).toHaveBeenCalledWith('/planner?view=family');
  });

  it('follows the selected offset while retaining loaded dates, and hides at zero', () => {
    mocks.setSearchParams('weekOffset=1');
    const view = renderPlanner(0, '2026-05-17', 1);
    const retainedSchedule = mocks.getWeekState().schedule;
    expect(screen.getByTestId('planner-this-week-pill').firstChild).toHaveClass(
      'lucide-chevron-left'
    );
    mocks.setSearchParams('weekOffset=-2');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: -2 });
    view.rerender(<PlannerPage />);
    expect(mocks.getWeekState().schedule).toBe(retainedSchedule);
    expect(screen.getByTestId('planner-this-week-pill').lastChild).toHaveClass(
      'lucide-chevron-right'
    );
    mocks.setSearchParams('');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 0 });
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('planner-this-week-pill')).not.toBeInTheDocument();
  });

  it('shows Ask the Family for a draft non-past week', () => {
    renderPlanner(0);

    const askBtn = screen.getByTestId('ask-family-cta');
    expect(askBtn).toBeInTheDocument();
    expect(askBtn).toHaveClass('bg-garden-fill', 'text-white', 'text-xs', 'min-h-12');
    expect(askBtn).not.toHaveClass('bg-sage', 'text-[9px]', 'uppercase');
    expect(screen.getByTestId('planner-tab')).toHaveClass('text-xs');
    expect(screen.getByTestId('planner-tab')).not.toHaveClass('text-[10px]', 'uppercase');
    expect(screen.getByTestId('grocery-tab')).toHaveClass('text-xs', 'text-ink-muted');
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nudge-family-cta')).not.toBeInTheDocument();
  });

  it('shows an explanatory error toast when Ask the Family fails with 409 or generic error', async () => {
    renderPlanner(0);

    mocks.openVoting.mockRejectedValueOnce(
      Object.assign(new Error('Failed to open voting'), { responseStatusCode: 409 })
    );
    fireEvent.click(screen.getByTestId('ask-family-cta'));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'error',
        message:
          'Another week is already open for voting. Close it first to ask the family for this week.',
      })
    );

    mocks.addToast.mockClear();
    mocks.openVoting.mockRejectedValueOnce(new Error('Failed to open voting'));
    fireEvent.click(screen.getByTestId('ask-family-cta'));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'Could not open voting right now. Please try again.',
      })
    );
  });

  it('keeps fixed dates outside recipe surfaces and gives empty/non-cooking slots no handle', () => {
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    state.schedule[2] = {
      ...state.schedule[2],
      status: 3,
      plan: notCookingPlan({ kind: 'order_in' }),
    };
    view.rerender(<PlannerPage />);
    const row = screen.getByTestId('day-card-0');
    const date = within(row).getByTestId('planner-date');
    const content = within(row).getByTestId('planner-meal');
    expect(content).not.toContainElement(date);
    expect(within(content).getByTestId('planner-drag-handle')).toBeVisible();
    expect(
      within(screen.getByTestId('day-card-1')).queryByTestId('planner-drag-handle')
    ).toBeNull();
    expect(
      within(screen.getByTestId('day-card-2')).queryByTestId('planner-drag-handle')
    ).toBeNull();
  });

  it('renders seven empty days without a weekly progress indicator', () => {
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    mocks.setWeekState({
      ...state,
      schedule: state.schedule.map((day: any) => ({ ...day, plan: emptyPlan() })),
    });
    view.rerender(<PlannerPage />);
    expect(screen.getAllByTestId('plan-meal-button')).toHaveLength(7);
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('ask-family-cta')).toBeInTheDocument();
  });

  it('does not offer the empty-day conversion on a legacy recipe-backed skipped day', () => {
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    state.schedule[0] = {
      ...state.schedule[0],
      status: 3,
      plan: mealPlan({ id: '11111111-1111-1111-1111-111111111111', name: 'Pasta', image: '' }),
    };
    view.rerender(<PlannerPage />);
    const day0 = within(screen.getByTestId('day-card-0'));
    expect(day0.queryByTestId('ordered-in-indicator')).not.toBeInTheDocument();
    fireEvent.click(day0.getByTestId('change-recipe-button'));
    expect(screen.getByTestId('mock-planning-pivot-sheet')).toHaveAttribute(
      'data-has-no-cooking',
      'false'
    );
  });

  it.each([0, 1, 2] as const)('allows the empty-day action in week state %s', (status) => {
    renderPlanner(status);
    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    expect(screen.getByTestId('non-cooking-sheet')).toHaveTextContent('Tuesday, May 12');
  });

  it.each(['order_in', 'eating_out', 'mystery', 'custom'] as const)(
    'renders the saved %s icon on the meal plan',
    (kind) => {
      const view = renderPlanner(0);
      const state = mocks.getWeekState();
      state.schedule[1] = {
        ...state.schedule[1],
        status: 3,
        plan: planFromNonCooking({ kind, customLabel: kind === 'custom' ? 'Family supper' : null }),
      };
      mocks.setWeekState({ ...state, schedule: [...state.schedule] });
      view.rerender(<PlannerPage />);
      const indicator = within(screen.getByTestId('day-card-1')).getByTestId(
        'ordered-in-indicator'
      );
      const iconClass =
        kind === 'custom'
          ? 'lucide-calendar-days'
          : kind === 'eating_out'
            ? 'lucide-utensils-crossed'
            : kind === 'mystery'
              ? 'lucide-sparkles'
              : 'lucide-shopping-bag';
      expect(indicator.querySelector(`.${iconClass}`)).not.toBeNull();
      expect(indicator).not.toHaveTextContent('🥡');
      expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
      if (kind === 'mystery') {
        expect(indicator).toHaveTextContent('We’ll figure out supper that day.');
        expect(indicator).not.toHaveTextContent('No cook tonight');
      } else {
        expect(indicator).not.toHaveTextContent('No cook tonight');
        expect(indicator).not.toHaveTextContent('We’ll figure out supper that day.');
      }
    }
  );

  it.each(['order_in', 'eating_out'] as const)(
    'shows the %s note beneath its preset heading',
    (kind) => {
      const view = renderPlanner(0);
      const state = mocks.getWeekState();
      state.schedule[1] = {
        ...state.schedule[1],
        status: 3,
        plan: notCookingPlan({ kind, customLabel: 'Try Luigi’s' }),
      };
      mocks.setWeekState({ ...state, schedule: [...state.schedule] });
      view.rerender(<PlannerPage />);
      const day = within(screen.getByTestId('day-card-1'));
      expect(day.getByTestId('non-cooking-indicator')).toHaveTextContent(
        kind === 'order_in' ? 'Take Out' : 'Eating out'
      );
      expect(day.getByTestId('non-cooking-note')).toHaveTextContent('Try Luigi’s');
      expect(day.getByTestId('ordered-in-indicator')).not.toHaveTextContent('No cook tonight');
    }
  );
});
