import { DateOnly } from '@microsoft/kiota-abstractions';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { nonCookingLabel } from '@/lib/planner/nonCooking';
import {
  emptyPlan,
  headlineDish,
  mealPlan,
  mysteryPlan,
  notCookingPlan,
  type SupperPlan,
} from '@/lib/planner/supperPlan';

const mocks = vi.hoisted(() => ({
  markOrderedIn: vi.fn(),
  applySlotUpdate: vi.fn(),
  weekInit: vi.fn().mockResolvedValue(undefined),
  loadSetting: vi.fn(),
  push: vi.fn(),
  assignRecipe: vi.fn(),
  saveRecoveryRecipe: vi.fn().mockResolvedValue(undefined),
  sync: vi.fn(),
  readSchedule: vi.fn(),
  captureSlot: vi.fn(),
  movePost: vi.fn().mockImplementation(async (body?: any) =>
    body?.intent === 'defer'
      ? {
          data: {
            moved: true,
            sourceDate: body.sourceDate,
            destinationDate: '2026-05-18',
            scheduledWeekOffset: 2,
            refreshComplete: true,
            message: 'Moved meal to Monday, May 18.',
          },
        }
      : { data: { moved: true, refreshComplete: true } }
  ),
  deferPost: vi.fn().mockResolvedValue({
    data: {
      scheduledDate: '2026-05-18',
      scheduledWeekOffset: 2,
      message: 'Moved meal to Monday, May 18.',
    },
  }),
  addToast: vi.fn(),
  removeDelete: vi.fn().mockResolvedValue(undefined),
  validatePost: vi.fn().mockResolvedValue(undefined),
  loadActiveGoTo: vi.fn().mockResolvedValue(null),
  activeGoto: null as any,
  activeGotoChecked: false,
  changeHostingDish: vi.fn().mockResolvedValue({ id: 'occ-today' }),
  cancelHostingOccasion: vi.fn().mockResolvedValue({ id: 'occ-today', status: 'cancelled' }),
  getHostingOverview: vi.fn().mockResolvedValue({
    id: 'occ-today',
    status: 'chosen',
    chosenRecipeId: 'lasagna-1',
    shortlist: [
      { recipeId: 'lasagna-1', title: 'Homemade Lasagna', heroUrl: '', ingredientLines: [] },
      {
        recipeId: 'salmon-1',
        title: 'Garlic Butter Salmon',
        heroUrl: '/img/salmon',
        ingredientLines: [],
      },
    ],
  }),
  searchRecipes: vi.fn().mockResolvedValue({
    topPick: null,
    results: [{ id: 'salmon-1', name: 'Garlic Butter Salmon', imageUrl: '/img/salmon' }],
  }),
  plan: { kind: 'empty' } as SupperPlan,
  occurrenceId: 'saved-today' as string | null,
  todayStatus: 0 as 0 | 2 | 3,
  todayString: '2026-05-07',
  calendarFailure: false,
  calendarWait: null as Promise<void> | null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, fallback: string) => fallback,
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    Object.entries(vars).reduce(
      (acc, [name, val]) => acc.replaceAll(`{{${name}}}`, String(val)),
      fallback
    ),
}));

vi.mock('@/lib/imageUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/imageUtils')>()),
  getTodayString: () => mocks.todayString,
}));

vi.mock('@/components/home/HomeSections', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./HomeSections')>()),
  QuickCaptureTrigger: () => (
    <a data-testid="quick-capture-trigger" href="/capture">
      Capture a Recipe
    </a>
  ),
  CookedSuccessCard: () => <div data-testid="cooked-success-card" />,
  BrowseLibraryTrigger: () => null,
}));

vi.mock('@/components/home/TonightPivotCard', () => ({
  TonightPivotCard: ({
    onOrderIn,
    onDiscover,
    onConfirmGoto,
    onChangePlan,
    plan,
    hasCheckedActive,
    actionPending,
  }: {
    hasCheckedActive?: boolean;
    actionPending?: boolean;
    plan?: SupperPlan | null;
    onOrderIn: () => void;
    onDiscover: () => void;
    onConfirmGoto: () => void;
    onChangePlan?: () => void;
  }) => (
    <div data-testid="tonight-pivot-card">
      <p data-testid="active-read-state">{hasCheckedActive ? 'settled' : 'pending'}</p>
      <p data-testid="pivot-context">
        {plan?.kind === 'mystery'
          ? `${nonCookingLabel(plan)} ${plan.kind}`
          : plan?.kind === 'hosting'
            ? `${plan.title} ${plan.votedCount}/${plan.voterCount}`
            : ''}
      </p>
      {plan?.kind === 'hosting' && plan.status === 'open' && onChangePlan && (
        <button data-testid="skip-tonight-btn" onClick={onChangePlan}>
          Change plan
        </button>
      )}
      <button data-testid="order-in-btn" disabled={actionPending} onClick={onOrderIn}>
        Take Out
      </button>
      <button data-testid="discover-btn" onClick={onDiscover}>
        Quick Find
      </button>
      <button data-testid="confirm-goto-btn" onClick={onConfirmGoto}>
        Make This Tonight
      </button>
    </div>
  ),
}));

vi.mock('@/components/home/TonightMenuCard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./TonightMenuCard')>()),
  TonightMenuCard: ({
    onSkip,
    onCookMode,
    ingredientContext,
    hostingTitle,
  }: {
    onSkip: () => void;
    onCookMode: () => void;
    ingredientContext?: unknown;
    hostingTitle?: string | null;
  }) => (
    <>
      {hostingTitle && <div data-testid="tonight-hosting-badge">{hostingTitle}</div>}
      <button data-testid="cook-mode-btn" onClick={onCookMode}>
        Cook
      </button>
      <div data-testid="home-ingredient-context">{JSON.stringify(ingredientContext)}</div>
      <button data-testid="skip-btn" onClick={onSkip}>
        Skip
      </button>
    </>
  ),
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    changeHostingDish: mocks.changeHostingDish,
    cancelHostingOccasion: mocks.cancelHostingOccasion,
    getHostingOverview: mocks.getHostingOverview,
  };
});

vi.mock('@/lib/api/recipes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/recipes')>();
  return {
    ...actual,
    searchRecipes: mocks.searchRecipes,
  };
});

vi.mock('@/components/hosting/HostingFindDateSheet', () => ({
  HostingFindDateSheet: ({
    isOpen,
    occasionId,
    currentDate,
    onClose,
  }: {
    isOpen: boolean;
    occasionId: string;
    currentDate: string;
    onClose: () => void;
  }) =>
    isOpen ? (
      <div data-testid="hosting-find-date-sheet">
        <span>{occasionId}</span>
        <span>{currentDate}</span>
        <button data-testid="hosting-find-date-cancel" onClick={onClose}>
          Close
        </button>
      </div>
    ) : null,
}));

vi.mock('@/components/home/SkipRecoveryDialog', () => ({
  SkipRecoveryDialog: ({
    step,
    hosting,
    onAction,
    onCustomPlan,
    onClose,
    replacement,
    onRetryReplacement,
    onReviewPlan,
    onChooseAnotherDay,
    confirmAbandon,
    searchError,
    onRetrySearch,
    backupIntent,
  }: {
    step: 1 | 2;
    hosting?: { occasionId: string; status?: 'open' | 'chosen'; title: string } | null;
    onAction: (action: any) => void;
    onCustomPlan?: (label: string) => void;
    onClose: () => void;
    replacement?: any;
    onRetryReplacement?: () => void;
    onReviewPlan?: () => void;
    onChooseAnotherDay?: () => void;
    confirmAbandon?: boolean;
    searchError?: string | null;
    onRetrySearch?: () => void;
    backupIntent?: any;
  }) => (
    <div>
      {backupIntent && (
        <span data-testid="recovery-backup-intent">{JSON.stringify(backupIntent)}</span>
      )}
      {confirmAbandon && <span data-testid="recovery-confirm-abandon">Confirm abandon</span>}
      {replacement && <p data-testid="replacement-feedback">{replacement.message}</p>}
      {replacement && (
        <button data-testid="retry-replacement" onClick={onRetryReplacement}>
          Retry
        </button>
      )}
      {replacement?.phase === 'conflict' && !replacement.original && onChooseAnotherDay && (
        <button data-testid="recovery-choose-another-day" onClick={onChooseAnotherDay}>
          Choose a day for this meal
        </button>
      )}
      {replacement?.phase === 'conflict' && onReviewPlan && (
        <button data-testid="recovery-review-plan" onClick={onReviewPlan}>
          Review plan
        </button>
      )}
      {searchError && (
        <button data-testid="search-calendar-retry" onClick={onRetrySearch}>
          Retry Search
        </button>
      )}
      <button data-testid="recovery-close" onClick={onClose}>
        Close
      </button>
      {hosting ? (
        <>
          {hosting.status !== 'open' && (
            <button
              data-testid="recovery-action-hosting-add-dish"
              onClick={() => onAction('hosting_add_dish')}
            >
              Add a dish
            </button>
          )}
          <button
            data-testid="recovery-action-hosting-manage"
            onClick={() => onAction('hosting_manage')}
          >
            Manage guests & votes
          </button>
          {hosting.status !== 'open' && (
            <button
              data-testid="recovery-action-hosting-cook-else"
              onClick={() => onAction('hosting_cook_else')}
            >
              Cook something else
            </button>
          )}
          <button
            data-testid="recovery-action-hosting-find-date"
            onClick={() => onAction('hosting_find_date')}
          >
            Find a new date
          </button>
          <button
            data-testid="recovery-action-hosting-cancel"
            onClick={() => onAction('hosting_cancel')}
          >
            Cancel hosting
          </button>
        </>
      ) : step === 1 ? (
        <>
          <button data-testid="recovery-action-order-in" onClick={() => onAction('order_in')}>
            Take Out
          </button>
          <button data-testid="recovery-action-eating-out" onClick={() => onAction('eating_out')}>
            Eating out
          </button>
          <button
            data-testid="recovery-action-made-plans"
            onClick={() => onCustomPlan?.("Supper at Grandma's")}
          >
            Made plans
          </button>
          <button data-testid="recovery-action-pick-else" onClick={() => onAction('pick_else')}>
            Pick Else
          </button>
          <button data-testid="recovery-action-search" onClick={() => onAction('search')}>
            Search
          </button>
        </>
      ) : (
        <>
          <button data-testid="recovery-action-tomorrow" onClick={() => onAction('tomorrow')}>
            Tomorrow
          </button>
          <button data-testid="recovery-action-next-week" onClick={() => onAction('next_week')}>
            Next Week
          </button>
          <button data-testid="recovery-action-drop" onClick={() => onAction('drop')}>
            Drop
          </button>
        </>
      )}
    </div>
  ),
}));

vi.mock('@/components/planner/QuickFindModal', () => ({
  QuickFindModal: ({ onSelect }: { onSelect: (recipe: any) => void }) => (
    <button
      data-testid="quick-find-select"
      onClick={() =>
        onSelect({
          id: 'replacement-recipe',
          name: 'Replacement Recipe',
          image: '/img/replacement',
        })
      }
    >
      Select
    </button>
  ),
}));

vi.mock('@/components/planner/CooksMode', () => ({
  CooksMode: ({ ingredientContext }: { ingredientContext: unknown }) => (
    <div data-testid="home-cooking-context">{JSON.stringify(ingredientContext)}</div>
  ),
}));

vi.mock('@/components/ui/SolarLoader', () => ({
  SolarLoader: () => null,
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const fixtureCalendar = () => ({
  timeZone: 'UTC',
  today: mocks.todayString,
  capturedAtUtc: '2026-05-07T12:00:00Z',
  currentWeekStartDate: '2026-05-04',
  referenceWeekStartDate: '2026-05-04',
  nextDayAtUtc: '2026-05-08T00:00:00Z',
});

vi.mock('@/store/weekStore', () => {
  const getToday = () => ({
    calendar: fixtureCalendar(),
    calendarError: mocks.calendarFailure ? 'Calendar unavailable' : null,
    plan: mocks.plan,
    occurrenceId: mocks.occurrenceId,
    status: mocks.todayStatus,
    isLoading: false,
  });
  const getState = () => ({
    ...getToday(),
    calendarIsFresh: () => true,
    ensureCalendar: async () => {
      await mocks.calendarWait;
      if (mocks.calendarFailure) throw new Error('Calendar unavailable');
      return fixtureCalendar();
    },
    assignTonightRecipe: mocks.assignRecipe,
    saveRecoveryRecipe: mocks.saveRecoveryRecipe,
    markCooked: vi.fn(),
    markOrderedIn: mocks.markOrderedIn,
    syncToday: mocks.sync,
    applySlotUpdate: mocks.applySlotUpdate,
    init: mocks.weekInit,
  });
  return {
    useTodayPlan: () => getToday(),
    selectTodayState: (s: any) => s,
    useWeekStore: Object.assign(
      (selector?: (s: any) => any) => {
        const s = getState();
        return selector ? selector(s) : s;
      },
      { getState }
    ),
  };
});

vi.mock('@/store/uiStore', () => ({
  useUiStore: Object.assign(() => ({}), { getState: () => ({ addToast: mocks.addToast }) }),
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector?: (state: any) => any) => {
    const state = {
      selectedFamilyMemberId: 'member-1',
      loadSetting: mocks.loadSetting,
      loadActiveGoTo: mocks.loadActiveGoTo,
      activeGoto: mocks.activeGoto,
      activeGotoChecked: mocks.activeGotoChecked,
      loadGoTo: vi.fn().mockResolvedValue({ items: [] }),
      saveGoTo: vi.fn().mockResolvedValue(undefined),
      familySettings: {},
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('@/store/gotoStore', () => ({
  useGotoStore: (selector?: (state: any) => any) => {
    const state = {
      readyRecipeIds: new Set(['goto-recipe']),
      isReady: vi.fn().mockReturnValue(false),
    };
    return selector ? selector(state) : state;
  },
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      schedule: {
        move: {
          post: mocks.movePost,
        },
        defer: {
          post: mocks.deferPost,
        },
        day: {
          byDate: () => ({
            validate: { post: mocks.validatePost },
            remove: { delete: mocks.removeDelete },
          }),
        },
      },
      recipes: {
        byId: () => ({
          status: { get: vi.fn() },
          get: vi.fn(),
        }),
      },
    },
  },
}));

vi.mock('@/lib/planner/slotAssignment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/planner/slotAssignment')>()),
  getPlannerSlot: (...args: unknown[]) => mocks.captureSlot(...args),
}));

vi.mock('@/lib/api/planner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/planner')>()),
  assignRecipeToDay: vi.fn(),
  getSchedule: mocks.readSchedule,
}));

import { HomeCommandCenter } from './HomeCommandCenter';
import { useDiscoveryStore } from '@/store/discoveryStore';
import type { VotingSessionSnapshot } from '@/lib/api/generated/models';

const votingSession = (
  week = '2026-05-04',
  phase: NonNullable<VotingSessionSnapshot['phase']> = 'collecting'
): VotingSessionSnapshot => ({
  incarnationId: '00000000-0000-4000-8000-000000000001',
  revision: 1,
  roundId: '00000000-0000-4000-8000-000000000002',
  weekStartDate: DateOnly.parse(week),
  phase,
  requiredSlots: 3,
  coveredSlots: phase === 'converged' ? 3 : 1,
  candidateCount: 3,
  smartDefaults: { preSelectedRecipes: [], openSlots: [] },
});

beforeEach(() => {
  mocks.captureSlot
    .mockReset()
    .mockImplementation(async (weekOffset, dayIndex, referenceWeekStartDate) => ({
      weekOffset,
      dayIndex,
      referenceWeekStartDate,
      date: mocks.todayString,
      plan: mocks.plan,
      recipe: headlineDish(mocks.plan)?.recipe ?? null,
      status: mocks.todayStatus,
      removalToken: 'v1.' + 'a'.repeat(43),
    }));
  mocks.movePost.mockReset().mockImplementation(async (body?: any, config?: any) => {
    if (body?.intent === 'defer') {
      const ref = config?.queryParameters?.referenceWeekStartDate?.toString() ?? '2026-05-04';
      const destinationDate = '2026-05-18';
      const scheduledWeekOffset = Math.floor(
        (Date.parse(`${destinationDate}T00:00:00Z`) - Date.parse(`${ref}T00:00:00Z`)) /
          (7 * 86400000)
      );
      return {
        data: {
          moved: true,
          sourceDate: body.sourceDate,
          destinationDate,
          scheduledWeekOffset,
          refreshComplete: true,
          message: 'Moved meal to Monday, May 18.',
        },
      };
    }
    return {
      data: { moved: true, refreshComplete: true, destinationDate: '2026-05-08' },
    };
  });
  mocks.deferPost.mockReset().mockResolvedValue({
    data: {
      scheduledDate: '2026-05-18',
      scheduledWeekOffset: 2,
      message: 'Moved meal to Monday, May 18.',
    },
  });
  mocks.saveRecoveryRecipe.mockReset().mockResolvedValue(undefined);
  mocks.readSchedule.mockReset().mockImplementation(async () => ({
    days: [
      {
        date: mocks.todayString,
        status: 0,
        plan: mealPlan({ id: 'replacement-recipe' }),
        recipe: { id: 'replacement-recipe' },
      },
    ],
  }));
});

describe('HomeCommandCenter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDiscoveryStore.setState({
      session: null,
      sessionStatus: 'ready',
      refreshSession: vi.fn().mockResolvedValue(undefined),
    });
    mocks.plan = emptyPlan();
    mocks.todayStatus = 0;
    mocks.todayString = '2026-05-07';
    mocks.calendarFailure = false;
    mocks.calendarWait = null;
    mocks.loadActiveGoTo.mockResolvedValue(null);
    mocks.activeGoto = null;
    mocks.activeGotoChecked = false;
    mocks.saveRecoveryRecipe.mockReset().mockResolvedValue(undefined);
    mocks.readSchedule.mockReset().mockImplementation(async () => ({
      days: [
        {
          date: mocks.todayString,
          status: 0,
          plan: mealPlan({ id: 'replacement-recipe' }),
          recipe: { id: 'replacement-recipe' },
        },
      ],
    }));
  });

  it('passes completion of the initial active read to the empty pivot without another request', async () => {
    let finish!: (value: null) => void;
    mocks.loadActiveGoTo.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    render(<HomeCommandCenter todaysRecipe={null} />);
    expect(screen.getByTestId('active-read-state')).toHaveTextContent('pending');
    await act(async () => finish(null));
    expect(screen.getByTestId('active-read-state')).toHaveTextContent('settled');
    expect(mocks.loadActiveGoTo).toHaveBeenCalledOnce();
  });

  it.each([
    { state: 'planned', recipe: { id: 'planned-recipe', name: 'Pasta' }, target: 'skip-btn' },
    { state: 'pivot', recipe: null, target: 'tonight-pivot-card' },
  ])(
    'places the single Capture link before the $state decision in DOM order',
    ({ recipe, target }) => {
      mocks.plan = recipe ? mealPlan(recipe) : emptyPlan();
      const view = render(<HomeCommandCenter todaysRecipe={recipe} todayStatus={0} />);
      const capture = screen.getByTestId('quick-capture-trigger');
      const decision = screen.getByTestId(target);
      expect(capture).toHaveAttribute('href', '/capture');
      expect(view.container.querySelectorAll('[data-testid="quick-capture-trigger"]')).toHaveLength(
        1
      );
      expect(
        capture.compareDocumentPosition(decision) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    }
  );

  it.each([
    ['collecting', votingSession('2026-05-04', 'collecting'), 'ready'],
    ['converged', votingSession('2026-05-11', 'converged'), 'ready'],
    ['unowned', { ...votingSession(), phase: 'unowned' }, 'ready'],
    ['loading', null, 'loading'],
    ['unavailable', votingSession('2026-05-11', 'converged'), 'unavailable'],
  ] as const)(
    'renders no voting status, handoff or retry UI on Home while voting is %s',
    async (_name, session, sessionStatus) => {
      useDiscoveryStore.setState({ session: session as any, sessionStatus });
      render(<HomeCommandCenter todaysRecipe={null} />);
      expect(await screen.findByTestId('quick-capture-trigger')).toBeVisible();
      expect(screen.getByTestId('tonight-pivot-card')).toBeVisible();
      for (const id of [
        'voting-nudge-card',
        'home-voting-status',
        'voting-nudge-vote-now',
        'home-see-matches',
      ])
        expect(screen.queryByTestId(id)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Vote Now' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'See your matches' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Checking voting|Voting status unavailable/)
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/Menu's In/)).not.toBeInTheDocument();
    }
  );

  it.each(['order_in', 'eating_out'])('shows the saved %s note on Home', async (kind) => {
    mocks.todayStatus = 3;
    mocks.plan = notCookingPlan({ kind, customLabel: 'Try Luigi’s' });
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    expect(await screen.findByTestId('today-non-cooking-label')).toHaveTextContent(
      kind === 'order_in' ? 'Take Out' : 'Eating out'
    );
    expect(screen.getByTestId('non-cooking-status-pill')).toHaveTextContent('Plan set');
    expect(screen.getByTestId('today-non-cooking-note')).toHaveTextContent('Try Luigi’s');
    expect(screen.getByTestId('saved-plan-illustration')).toHaveAttribute(
      'data-vignette-kind',
      kind
    );
    expect(screen.getByRole('button', { name: /Edit supper plan/ })).toHaveAccessibleName(
      `Tonight ${kind === 'order_in' ? 'Take Out' : 'Eating out'} Try Luigi’s Edit supper plan`
    );
  });

  it.each([
    ['order_in', null, 'Take Out'],
    ['eating_out', null, 'Eating out'],
    ['custom', 'Supper at Grandma’s', 'Supper at Grandma’s'],
    ['custom', 'Emma’s birthday supper', 'Emma’s birthday supper'],
  ])(
    'shows the saved %s plan on Home without meal recovery controls',
    async (kind, customLabel, label) => {
      mocks.todayStatus = 3;
      mocks.plan = notCookingPlan({ kind, customLabel });

      render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);

      expect(await screen.findByTestId('today-non-cooking-label')).toHaveTextContent(label!);
      const iconClass =
        kind === 'custom'
          ? 'lucide-calendar-days'
          : kind === 'eating_out'
            ? 'lucide-utensils-crossed'
            : 'lucide-shopping-bag';
      expect(
        screen.getByTestId('today-non-cooking-plan').querySelector(`.${iconClass}`)
      ).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: `Tonight ${label} Edit supper plan` }));
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?weekOffset=0&referenceWeekStartDate=2026-05-04&planDate=2026-05-07'
      );
      expect(screen.queryByRole('summary')).not.toBeInTheDocument();
      expect(screen.queryByTestId('order-in-btn')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tonight-menu-card')).not.toBeInTheDocument();
    }
  );

  it('gives a long custom plan the cookbook shell, Cookbook Bookmark vignette, status pill and full content', async () => {
    mocks.todayStatus = 3;
    const title = 'Family supper\n' + 'A'.repeat(66);
    mocks.plan = notCookingPlan({ kind: 'custom', customLabel: title });
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    const card = await screen.findByTestId('today-non-cooking-plan');
    expect(card).toHaveClass('rounded-[3rem]', 'bg-white');
    expect(screen.getByTestId('non-cooking-status-pill')).toHaveTextContent('We made plans');
    const illustration = screen.getByTestId('saved-plan-illustration');
    expect(illustration).toHaveClass('aspect-[25/11]', 'w-full');
    expect(illustration).toHaveAttribute('data-vignette-kind', 'custom');
    expect(illustration.querySelector('.lucide-calendar-days')).not.toBeNull();
    expect(screen.getByTestId('today-non-cooking-label')).not.toHaveClass('line-clamp-2');
    expect(screen.getByTestId('today-non-cooking-label').textContent).toBe(title);
    expect(screen.getByRole('button', { name: /Edit supper plan/ })).toHaveTextContent(
      'Edit supper plan'
    );
    expect(mocks.validatePost).not.toHaveBeenCalled();
  });

  it('offers empty-night recipe choices for Mystery night without clearing its saved plan', async () => {
    mocks.todayStatus = 3;
    mocks.plan = mysteryPlan();
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    expect(screen.getByTestId('tonight-pivot-card')).toBeInTheDocument();
    expect(screen.queryByTestId('today-non-cooking-plan')).not.toBeInTheDocument();
    expect(mocks.plan).toEqual(mysteryPlan());
    expect(screen.getByTestId('pivot-context')).toHaveTextContent('Mystery night mystery');
    fireEvent.click(screen.getByTestId('discover-btn'));
    expect(await screen.findByTestId('quick-find-select')).toBeInTheDocument();
    expect(mocks.markOrderedIn).not.toHaveBeenCalled();
  });

  it('persists an explicit Take Out replacement once and waits before updating Mystery', async () => {
    mocks.todayStatus = 3;
    mocks.plan = mysteryPlan();
    let finish!: () => void;
    mocks.validatePost.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    fireEvent.click(screen.getByTestId('order-in-btn'));
    await waitFor(() =>
      expect(mocks.validatePost).toHaveBeenCalledWith({
        status: 3,
        nonCooking: { kind: 'order_in', customLabel: null },
      })
    );
    expect(screen.getByTestId('order-in-btn')).toBeDisabled();
    fireEvent.click(screen.getByTestId('order-in-btn'));
    expect(mocks.validatePost).toHaveBeenCalledOnce();
    expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(mocks.applySlotUpdate).toHaveBeenCalledWith({
      date: '2026-05-07',
      plan: notCookingPlan({ kind: 'order_in', customLabel: null }),
      status: 3,
    });
    expect(mocks.markOrderedIn).not.toHaveBeenCalled();
  });

  it('retains Mystery and offers retry when explicit Take Out save fails', async () => {
    mocks.todayStatus = 3;
    mocks.plan = mysteryPlan();
    mocks.validatePost.mockRejectedValueOnce(new Error('Offline'));
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    fireEvent.click(screen.getByTestId('order-in-btn'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not save this plan. Try again.'
    );
    expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
    expect(mocks.markOrderedIn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(mocks.applySlotUpdate).toHaveBeenCalled());
  });

  it('dismisses obsolete save feedback when another plan replaces Mystery', async () => {
    mocks.todayStatus = 3;
    mocks.plan = mysteryPlan();
    mocks.validatePost.mockRejectedValueOnce(new Error('Offline'));
    const view = render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    fireEvent.click(screen.getByTestId('order-in-btn'));
    await screen.findByRole('alert');
    mocks.plan = notCookingPlan({ kind: 'custom', customLabel: 'New plan' });
    view.rerender(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    expect(screen.queryByTestId('take-out-save-error')).not.toBeInTheDocument();
  });

  it('does not submit after the source plan changes while resolving the calendar', async () => {
    mocks.todayStatus = 3;
    mocks.plan = mysteryPlan();
    let finish!: () => void;
    mocks.calendarWait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
    fireEvent.click(screen.getByTestId('order-in-btn'));
    mocks.plan = notCookingPlan({ kind: 'custom', customLabel: 'New plan' });
    await act(async () => finish());
    expect(mocks.validatePost).not.toHaveBeenCalled();
    expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
  });

  it.each(['recipe', 'date', 'plan'])(
    'does not apply a late Take Out completion over a changed %s',
    async (change) => {
      mocks.todayStatus = 3;
      mocks.plan = mysteryPlan();
      let finish!: () => void;
      mocks.validatePost.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          })
      );
      render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
      fireEvent.click(screen.getByTestId('order-in-btn'));
      await waitFor(() => expect(mocks.validatePost).toHaveBeenCalledOnce());
      if (change === 'recipe') mocks.plan = mealPlan({ id: 'new-recipe' });
      if (change === 'date') mocks.todayString = '2026-05-08';
      if (change === 'plan')
        mocks.plan = notCookingPlan({ kind: 'custom', customLabel: 'New plan' });
      await act(async () => finish());
      expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
    }
  );

  it('retries unavailable authoritative calendar before navigating to today Search', async () => {
    mocks.calendarFailure = true;
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('discover-btn'));
    await screen.findByRole('button', { name: 'Try again' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.push).not.toHaveBeenCalled();
    mocks.calendarFailure = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/recipes?focus=search&addToDay=3&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it('opens the existing planner Search for authoritative today without assignment', async () => {
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('discover-btn'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/recipes?focus=search&addToDay=3&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(screen.queryByTestId('quick-find-select')).not.toBeInTheDocument();
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it('keeps the existing empty-day fallback and planned-meal controls', async () => {
    const view = render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);
    expect(screen.getByTestId('order-in-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('today-non-cooking-plan')).not.toBeInTheDocument();
    const planned = { id: '11111111-1111-1111-1111-111111111111', name: 'Pasta' };
    mocks.plan = mealPlan(planned);
    view.rerender(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
    expect(screen.getByTestId('skip-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('order-in-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('today-non-cooking-plan')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('skip-btn'));
    expect(await screen.findByTestId('recovery-action-order-in')).toBeInTheDocument();
  });

  it('re-fetches a pending GOTO when its recipe is already marked ready by SSE', async () => {
    mocks.loadActiveGoTo
      .mockResolvedValueOnce({
        description: 'SSE recipe',
        recipeId: 'goto-recipe',
        imageUrl: null,
        status: 'pending',
      })
      .mockResolvedValueOnce({
        description: 'SSE recipe',
        recipeId: 'goto-recipe',
        imageUrl: null,
        status: 'ready',
      });

    render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);

    await waitFor(() => expect(mocks.loadActiveGoTo).toHaveBeenCalledTimes(2));
  });

  it('marks today as ordered in when ordering in from an empty home slot', () => {
    render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('order-in-btn'));

    expect(mocks.markOrderedIn).toHaveBeenCalledTimes(1);
  });

  it('preserves ordered in locally and refreshes week state after moving skipped tonight recipe to tomorrow', async () => {
    const planned = {
      id: 'recipe-1',
      name: 'Pasta',
      image: '/img/pasta',
    };
    mocks.plan = mealPlan(planned);

    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-order-in'));

    expect(mocks.markOrderedIn).not.toHaveBeenCalled();
    expect(mocks.applySlotUpdate).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
    });

    expect(mocks.applySlotUpdate).toHaveBeenCalledWith({
      date: '2026-05-07',
      plan: notCookingPlan({ kind: 'order_in', customLabel: null }),
      status: 3,
    });
    expect(mocks.validatePost).not.toHaveBeenCalled();
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(mocks.weekInit).toHaveBeenCalledWith(0, '2026-05-04');
      expect(mocks.sync).toHaveBeenCalled();
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?weekOffset=0&referenceWeekStartDate=2026-05-04'
      );
    });
  });

  it('moves a skipped Sunday recipe to next week Monday when planning it later', async () => {
    mocks.todayString = '2026-05-10';
    const planned = {
      id: 'recipe-1',
      name: 'Pasta',
      image: '/img/pasta',
    };
    mocks.plan = mealPlan(planned);

    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-order-in'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
    });

    expect(mocks.movePost).toHaveBeenCalledWith(
      {
        weekOffset: 0,
        fromIndex: 6,
        toIndex: 0,
        targetWeekOffset: 1,
        intent: 'tomorrow',
        sourceNonCooking: { kind: 'order_in', customLabel: null },
        recipeId: 'recipe-1',
      },
      {
        queryParameters: { referenceWeekStartDate: DateOnly.parse('2026-05-04') },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
  });

  it('treats closing the order-in recovery flow as an abort', () => {
    const planned = {
      id: 'recipe-1',
      name: 'Pasta',
      image: '/img/pasta',
    };
    mocks.plan = mealPlan(planned);

    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-order-in'));
    fireEvent.click(screen.getByTestId('recovery-close'));

    expect(mocks.markOrderedIn).not.toHaveBeenCalled();
    expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
    expect(mocks.movePost).not.toHaveBeenCalled();
    expect(mocks.removeDelete).not.toHaveBeenCalled();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('defers tonight to the server-selected next-week date without navigating', async () => {
    const planned = {
      id: 'recipe-1',
      name: 'Pasta',
      image: '/img/pasta',
    };
    mocks.plan = mealPlan(planned);

    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-order-in'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-next-week'));
    });

    await waitFor(() => {
      expect(mocks.movePost).toHaveBeenCalledWith(
        expect.objectContaining({
          recipeId: 'recipe-1',
          intent: 'defer',
          targetWeekOffset: 1,
        }),
        {
          queryParameters: {
            referenceWeekStartDate: DateOnly.parse('2026-05-04'),
          },
          options: [expect.objectContaining({ maxRetries: 0 })],
        }
      );
      expect(mocks.deferPost).not.toHaveBeenCalled();
      expect(mocks.addToast).toHaveBeenCalledWith('Moved meal to Monday, May 18.');
      expect(mocks.push).not.toHaveBeenCalled();
    });
  });

  it('moves the original planned recipe before assigning the pick-else replacement', async () => {
    const planned = {
      id: 'planned-recipe',
      name: 'Pasta',
      image: '/img/pasta',
    };
    mocks.plan = mealPlan(planned);

    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
    fireEvent.click(screen.getByTestId('quick-find-select'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
    });

    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({ recipeId: 'planned-recipe' }),
      {
        queryParameters: { referenceWeekStartDate: DateOnly.parse('2026-05-04') },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'replacement-recipe' }),
      fixtureCalendar()
    );
  });

  it('opens Search for the captured planned day without starting a Home replacement', async () => {
    const planned = { id: 'planned-recipe', name: 'Pasta' };
    mocks.plan = mealPlan(planned);
    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    await screen.findByTestId('recovery-action-search');
    fireEvent.click(screen.getByTestId('recovery-action-search'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/recipes?focus=search&addToDay=3&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(mocks.saveRecoveryRecipe).not.toHaveBeenCalled();
    expect(mocks.movePost).not.toHaveBeenCalled();
    expect(mocks.validatePost).not.toHaveBeenCalled();
    expect(screen.queryByTestId('quick-find-select')).not.toBeInTheDocument();
  });

  it('does not retarget Search if Today or the planned source changed while the sheet was open', async () => {
    const planned = { id: 'planned-recipe', name: 'Pasta' };
    mocks.plan = mealPlan(planned);
    const view = render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    mocks.todayString = '2026-05-08';
    const nextPlanned = { id: 'new-recipe', name: 'Soup' };
    mocks.plan = mealPlan(nextPlanned);
    view.rerender(<HomeCommandCenter todaysRecipe={nextPlanned} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('recovery-action-search'));
    await waitFor(() =>
      expect(screen.queryByTestId('recovery-action-search')).not.toBeInTheDocument()
    );
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.sync).toHaveBeenCalled();
  });

  it('keeps the planned sheet available for a failed calendar read and retries Search', async () => {
    const planned = { id: 'planned-recipe', name: 'Pasta' };
    mocks.plan = mealPlan(planned);
    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    mocks.calendarFailure = true;
    fireEvent.click(screen.getByTestId('recovery-action-search'));
    expect(await screen.findByTestId('search-calendar-retry')).toBeInTheDocument();
    expect(screen.getByTestId('recovery-action-search')).toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
    mocks.calendarFailure = false;
    fireEvent.click(screen.getByTestId('search-calendar-retry'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/recipes?focus=search&addToDay=3&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
  });

  it('navigates to planner after dropping tonight from the plan', async () => {
    const planned = {
      id: 'recipe-1',
      name: 'Pasta',
      image: '/img/pasta',
    };
    mocks.plan = mealPlan(planned);

    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-order-in'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-drop'));
    });

    await waitFor(() => {
      expect(mocks.validatePost).toHaveBeenCalledWith({
        status: 3,
        nonCooking: { kind: 'order_in', customLabel: null },
        replaceRecipe: true,
      });
      expect(mocks.removeDelete).not.toHaveBeenCalled();
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?weekOffset=0&referenceWeekStartDate=2026-05-04'
      );
    });
  });
  it('keeps a started Sunday recovery on its source date after Today changes', async () => {
    mocks.todayString = '2026-05-10';
    const sunday = { id: 'sunday-recipe', name: 'Sunday' };
    mocks.plan = mealPlan(sunday);
    const view = render(<HomeCommandCenter todaysRecipe={sunday} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
    fireEvent.click(screen.getByTestId('quick-find-select'));
    mocks.todayString = '2026-05-11';
    const monday = { id: 'monday-recipe', name: 'Monday' };
    mocks.plan = mealPlan(monday);
    view.rerender(<HomeCommandCenter todaysRecipe={monday} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
    });
    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({
        weekOffset: 0,
        fromIndex: 6,
        toIndex: 0,
        targetWeekOffset: 1,
        recipeId: 'sunday-recipe',
      }),
      {
        queryParameters: { referenceWeekStartDate: DateOnly.parse('2026-05-04') },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'replacement-recipe' }),
      expect.objectContaining({ today: '2026-05-10', referenceWeekStartDate: '2026-05-04' })
    );
  });
});

describe('atomic Tomorrow disposition', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it('does not validate Take Out before a rejected Tomorrow and retains recovery', async () => {
    const planned = { id: 'recipe-1', name: 'Pasta', image: '/img/pasta' };
    mocks.plan = mealPlan(planned);
    mocks.movePost.mockRejectedValueOnce({
      responseStatusCode: 409,
      message: 'A cooked meal blocks this move.',
    });
    render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-order-in'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
    });
    expect(mocks.validatePost).not.toHaveBeenCalled();
    expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: 'tomorrow',
        sourceNonCooking: { kind: 'order_in', customLabel: null },
      }),
      expect.anything()
    );
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(screen.getByTestId('recovery-action-tomorrow')).toBeVisible();
    expect(mocks.addToast).toHaveBeenCalled();
  });

  it.each([
    ['eating-out', { kind: 'eating_out', customLabel: null }],
    ['made-plans', { kind: 'custom', customLabel: "Supper at Grandma's" }],
  ] as const)(
    'persists %s through tomorrow, next_week, and drop without partial failure',
    async (triggerId, expectedPlan) => {
      const planned = { id: 'recipe-1', name: 'Pasta', image: '/img/pasta' };
      mocks.plan = mealPlan(planned);

      // 1. Tomorrow (atomic move with sourceNonCooking)
      const view = render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
      fireEvent.click(screen.getByTestId('skip-btn'));
      fireEvent.click(screen.getByTestId(`recovery-action-${triggerId}`));
      await act(async () => {
        fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
      });
      expect(mocks.movePost).toHaveBeenLastCalledWith(
        expect.objectContaining({ intent: 'tomorrow', sourceNonCooking: expectedPlan }),
        expect.anything()
      );
      expect(mocks.applySlotUpdate).toHaveBeenCalledWith({
        date: mocks.todayString,
        plan: notCookingPlan(expectedPlan),
        status: 3,
      });
      view.unmount();
      vi.clearAllMocks();

      // 2. Save for Next Week (atomic defer with sourceNonCooking)
      const view2 = render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
      fireEvent.click(screen.getByTestId('skip-btn'));
      fireEvent.click(screen.getByTestId(`recovery-action-${triggerId}`));
      await act(async () => {
        fireEvent.click(screen.getByTestId('recovery-action-next-week'));
      });
      expect(mocks.validatePost).not.toHaveBeenCalled();
      expect(mocks.movePost).toHaveBeenLastCalledWith(
        expect.objectContaining({
          recipeId: 'recipe-1',
          intent: 'defer',
          sourceNonCooking: expectedPlan,
        }),
        expect.anything()
      );
      expect(mocks.applySlotUpdate).toHaveBeenCalledWith({
        date: mocks.todayString,
        plan: notCookingPlan(expectedPlan),
        status: 3,
      });
      view2.unmount();
      vi.clearAllMocks();

      // 3. Drop (atomic replaceRecipe validate without DELETE)
      const view3 = render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
      fireEvent.click(screen.getByTestId('skip-btn'));
      fireEvent.click(screen.getByTestId(`recovery-action-${triggerId}`));
      await act(async () => {
        fireEvent.click(screen.getByTestId('recovery-action-drop'));
      });
      expect(mocks.removeDelete).not.toHaveBeenCalled();
      expect(mocks.validatePost).toHaveBeenLastCalledWith({
        status: 3,
        nonCooking: expectedPlan,
        replaceRecipe: true,
      });
      expect(mocks.applySlotUpdate).toHaveBeenCalledWith({
        date: mocks.todayString,
        plan: notCookingPlan(expectedPlan),
        status: 3,
      });
      view3.unmount();
    }
  );
});

it('keeps recovery open until the replacement save is acknowledged', async () => {
  vi.clearAllMocks();
  mocks.readSchedule.mockResolvedValue({
    days: [
      {
        date: mocks.todayString,
        status: 0,
        plan: mealPlan({ id: 'replacement-recipe' }),
        recipe: { id: 'replacement-recipe' },
      },
    ],
  });
  const planned = { id: 'planned-recipe', name: 'Pasta', image: '' };
  mocks.plan = mealPlan(planned);
  let finish!: () => void;
  mocks.saveRecoveryRecipe.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
  });
  expect(mocks.movePost).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('recovery-action-tomorrow')).toBeInTheDocument();
  expect(mocks.push).not.toHaveBeenCalled();
  await act(async () => finish());
  await waitFor(() =>
    expect(screen.queryByTestId('recovery-action-tomorrow')).not.toBeInTheDocument()
  );
});

describe('Home acknowledged replacement recovery', () => {
  const originalRecipe = { id: 'original', name: 'A', image: '' };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.plan = mealPlan(originalRecipe);
    mocks.todayStatus = 0;
    mocks.todayString = '2026-05-07';
    mocks.calendarWait = null;
    mocks.saveRecoveryRecipe.mockReset().mockResolvedValue(undefined);
    mocks.readSchedule.mockReset().mockImplementation(async () => ({
      days: [
        {
          date: '2026-05-07',
          plan: mealPlan({ id: 'replacement-recipe' }),
          recipe: { id: 'replacement-recipe' },
          status: 0,
        },
      ],
    }));
    mocks.movePost.mockReset().mockImplementation(async (body?: any) =>
      body?.intent === 'defer'
        ? {
            data: {
              moved: true,
              sourceDate: body.sourceDate,
              destinationDate: '2026-05-11',
              scheduledWeekOffset: 1,
              refreshComplete: true,
              message: 'Moved',
            },
          }
        : { data: { moved: true, refreshComplete: true } }
    );
    mocks.removeDelete.mockReset().mockResolvedValue(undefined);
  });
  const open = async (action = 'tomorrow') => {
    render(<HomeCommandCenter todaysRecipe={originalRecipe} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
    fireEvent.click(screen.getByTestId('quick-find-select'));
    await act(async () => {
      fireEvent.click(screen.getByTestId(`recovery-action-${action}`));
    });
  };
  it.each(['next-week', 'drop'])(
    'retries only save after %s and keeps the captured date',
    async (action) => {
      mocks.saveRecoveryRecipe.mockRejectedValueOnce({ responseStatusCode: 400 });
      mocks.readSchedule.mockResolvedValueOnce({
        days: [{ date: '2026-05-07', plan: emptyPlan(), recipe: null, status: 0 }],
      });
      await open(action);
      mocks.todayString = '2026-05-08';
      await act(async () => {
        fireEvent.click(screen.getByTestId('retry-replacement'));
      });
      expect(action === 'drop' ? mocks.removeDelete : mocks.movePost).toHaveBeenCalledTimes(1);
      expect(mocks.saveRecoveryRecipe).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'replacement-recipe' }),
        expect.objectContaining({ today: '2026-05-07', referenceWeekStartDate: '2026-05-04' })
      );
    }
  );
  it('does not save after an unconfirmed Next Week destination', async () => {
    mocks.movePost.mockResolvedValueOnce({ data: { message: 'No change' } });
    await open('next-week');
    expect(mocks.saveRecoveryRecipe).not.toHaveBeenCalled();
    expect(screen.getByText(/original meal could not be confirmed/i)).toBeInTheDocument();
  });
  it('reconciles a lost Drop reply without repeating removal', async () => {
    mocks.removeDelete.mockRejectedValueOnce(new Error('Reply lost'));
    mocks.readSchedule.mockResolvedValueOnce({
      days: [
        {
          date: '2026-05-07',
          plan: mealPlan({ id: 'original' }),
          recipe: { id: 'original' },
          status: 0,
          removalToken: 'v1.' + 'a'.repeat(43),
        },
      ],
    });
    mocks.readSchedule.mockResolvedValueOnce({
      days: [{ date: '2026-05-07', plan: emptyPlan(), recipe: null, status: 0 }],
    });
    await open('drop');
    await act(async () => {
      fireEvent.click(screen.getByTestId('retry-replacement'));
    });
    expect(mocks.removeDelete).toHaveBeenCalledTimes(1);
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledTimes(1);
  });
  it('Drop reads and sends the authoritative original token without transport replay', async () => {
    mocks.readSchedule.mockResolvedValueOnce({
      days: [
        {
          date: '2026-05-07',
          plan: mealPlan({ id: 'original' }),
          recipe: { id: 'original' },
          status: 0,
          removalToken: 'v1.' + 'a'.repeat(43),
        },
      ],
    });
    await open('drop');
    expect(mocks.removeDelete).toHaveBeenCalledWith({
      queryParameters: { expectedPlanToken: 'v1.' + 'a'.repeat(43) },
      options: [expect.objectContaining({ maxRetries: 0 })],
    });
  });
  it('Drop keeps the opening guard when the same recipe becomes Cooked or gains votes', async () => {
    const opening = 'v1.' + 'a'.repeat(43);
    const changed = 'v1.' + 'b'.repeat(43);
    mocks.readSchedule.mockResolvedValue({
      days: [
        {
          date: '2026-05-07',
          plan: mealPlan({ id: 'original' }),
          recipe: { id: 'original' },
          status: 2,
          removalToken: changed,
        },
      ],
    });
    mocks.removeDelete.mockImplementationOnce(async (request: any) => {
      if (request.queryParameters.expectedPlanToken === opening) throw { responseStatusCode: 409 };
    });
    await open('drop');
    expect(mocks.removeDelete).toHaveBeenCalledWith(
      expect.objectContaining({ queryParameters: { expectedPlanToken: opening } })
    );
    expect(mocks.saveRecoveryRecipe).not.toHaveBeenCalled();
  });
  it('Drop preserves a concurrent changed original and never saves the replacement', async () => {
    mocks.removeDelete.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.readSchedule.mockResolvedValueOnce({
      days: [
        {
          date: '2026-05-07',
          plan: mealPlan({ id: 'other' }),
          recipe: { id: 'other' },
          status: 0,
          removalToken: 'v1.' + 'b'.repeat(43),
        },
      ],
    });
    await open('drop');
    expect(mocks.removeDelete).toHaveBeenCalledWith(
      expect.objectContaining({ queryParameters: { expectedPlanToken: 'v1.' + 'a'.repeat(43) } })
    );
    expect(mocks.saveRecoveryRecipe).not.toHaveBeenCalled();
  });
  it('recognizes a committed replacement after a lost response without another POST', async () => {
    mocks.saveRecoveryRecipe.mockRejectedValueOnce({ responseStatusCode: 504 });
    await open();
    expect(mocks.readSchedule).toHaveBeenCalledWith(0, '2026-05-04', true);
    expect(screen.queryByTestId('retry-replacement')).not.toBeInTheDocument();
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledTimes(1);
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
  });
  it('offers Retry check when an uncertain save cannot be read', async () => {
    mocks.saveRecoveryRecipe.mockRejectedValueOnce({ responseStatusCode: 504 });
    mocks.readSchedule.mockRejectedValueOnce(new Error('Offline'));
    await open();
    expect(screen.getByText(/could not be confirmed/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('retry-replacement'));
    });
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledTimes(1);
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('retry-replacement')).not.toBeInTheDocument();
  });
  it('protects remote completed or non-cooking content after uncertain save', async () => {
    mocks.saveRecoveryRecipe.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.readSchedule.mockResolvedValue({
      days: [
        {
          date: '2026-05-07',
          plan: notCookingPlan({ kind: 'order_in' }),
          recipe: null,
          status: 3,
          nonCooking: { kind: 'order_in' },
        },
      ],
    });
    await open();
    expect(screen.getByText(/plan changed/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('retry-replacement'));
    });
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledTimes(1);
    expect(mocks.applySlotUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 3, plan: notCookingPlan({ kind: 'order_in' }) })
    );
  });
  it('does not replay an unknown defer even when source is empty', async () => {
    mocks.movePost.mockRejectedValueOnce({ responseStatusCode: 504 });
    mocks.readSchedule.mockResolvedValue({
      days: [{ date: '2026-05-07', plan: emptyPlan(), recipe: null, status: 0 }],
    });
    await open('next-week');
    expect(screen.getByText(/original meal could not be confirmed/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('retry-replacement'));
    });
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(mocks.saveRecoveryRecipe).not.toHaveBeenCalled();
  });
  it('keeps confirmed save after refresh failure and refreshes without another mutation', async () => {
    mocks.readSchedule.mockRejectedValueOnce(new Error('Read failed'));
    await open();
    expect(screen.getByText(/new meal is saved/i)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('retry-replacement'));
    });
    expect(mocks.saveRecoveryRecipe).toHaveBeenCalledTimes(1);
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
  });
});

it('disables transport replay for a Pick Something Else defer', async () => {
  vi.clearAllMocks();
  const original = { id: 'original', name: 'A', image: '' };
  mocks.plan = mealPlan(original);
  mocks.movePost.mockResolvedValueOnce({ data: {} });
  mocks.saveRecoveryRecipe.mockResolvedValueOnce(undefined);
  mocks.readSchedule.mockResolvedValue({
    days: [
      {
        date: mocks.todayString,
        status: 0,
        plan: mealPlan({ id: 'replacement-recipe' }),
        recipe: { id: 'replacement-recipe' },
      },
    ],
  });
  render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-next-week'));
  });
  expect(mocks.movePost).toHaveBeenCalledWith(
    expect.objectContaining({ intent: 'defer' }),
    expect.objectContaining({ options: [expect.objectContaining({ maxRetries: 0 })] })
  );
});

it('ignores a late replacement reconciliation after Home unmounts', async () => {
  vi.clearAllMocks();
  const original = { id: 'original', name: 'A', image: '' };
  mocks.plan = mealPlan(original);
  mocks.saveRecoveryRecipe.mockRejectedValueOnce({ responseStatusCode: 504 });
  let release!: (data: any) => void;
  mocks.readSchedule.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const view = render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
  });
  view.unmount();
  mocks.applySlotUpdate.mockClear();
  await act(async () =>
    release({
      days: [
        {
          date: mocks.todayString,
          status: 0,
          plan: mealPlan({ id: 'replacement-recipe' }),
          recipe: { id: 'replacement-recipe' },
        },
      ],
    })
  );
  expect(mocks.applySlotUpdate).not.toHaveBeenCalled();
  expect(mocks.push).not.toHaveBeenCalled();
});

it.each([400, 504])(
  'recognizes saved state after error %s when Kiota decodes null nonCooking as an empty object',
  async (status) => {
    vi.clearAllMocks();
    const original = { id: 'original', name: 'A', image: '' };
    mocks.plan = mealPlan(original);
    mocks.saveRecoveryRecipe.mockRejectedValueOnce({ responseStatusCode: status });
    mocks.readSchedule.mockResolvedValue({
      days: [
        {
          date: mocks.todayString,
          status: 0,
          plan: mealPlan({ id: 'replacement-recipe' }),
          recipe: { id: 'replacement-recipe' },
          nonCooking: {},
        },
      ],
    });
    render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('skip-btn'));
    fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
    fireEvent.click(screen.getByTestId('quick-find-select'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
    });
    expect(screen.queryByTestId('retry-replacement')).not.toBeInTheDocument();
    expect(mocks.addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringMatching(/plan updates could not be confirmed/),
      })
    );
  }
);

it('can leave after a confirmed save and failed refresh without claiming the meal is unsaved', async () => {
  vi.clearAllMocks();
  const original = { id: 'original', name: 'A', image: '' };
  mocks.plan = mealPlan(original);
  mocks.saveRecoveryRecipe.mockResolvedValueOnce(undefined);
  mocks.readSchedule.mockRejectedValueOnce(new Error('Read failed'));
  render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
  });
  expect(screen.getByText(/new meal is saved/i)).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('recovery-close'));
  expect(screen.queryByTestId('recovery-close')).not.toBeInTheDocument();
  expect(mocks.saveRecoveryRecipe).toHaveBeenCalledTimes(1);
});

it('retains the actual server destination in the replacement confirmation receipt', async () => {
  vi.clearAllMocks();
  const original = { id: 'original', name: 'A', image: '' };
  mocks.plan = mealPlan(original);
  mocks.movePost.mockResolvedValueOnce({
    data: {
      moved: true,
      sourceDate: mocks.todayString,
      destinationDate: '2026-05-18',
      scheduledWeekOffset: 2,
      refreshComplete: true,
      message: 'Moved meal to Monday, May 18.',
    },
  });
  mocks.saveRecoveryRecipe.mockResolvedValueOnce(undefined);
  mocks.readSchedule.mockResolvedValue({
    days: [
      {
        date: mocks.todayString,
        status: 0,
        plan: mealPlan({ id: 'replacement-recipe' }),
        recipe: { id: 'replacement-recipe' },
      },
    ],
  });
  render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-next-week'));
  });
  expect(JSON.parse(sessionStorage.getItem('wfs.planning-result')!)).toMatchObject({
    original: { recipeName: 'A', destinationDate: '2026-05-18', spillover: true },
  });
  expect(mocks.movePost).toHaveBeenCalledTimes(1);
});

it('does not delete after the opening snapshot resolves for an unmounted Home recovery', async () => {
  vi.clearAllMocks();
  const original = { id: 'original', name: 'A', image: '' };
  mocks.plan = mealPlan(original);
  let resolve!: (slot: any) => void;
  mocks.captureSlot.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  const view = render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  fireEvent.click(screen.getByTestId('recovery-action-drop'));
  view.unmount();
  await act(async () => {
    resolve({
      date: mocks.todayString,
      weekOffset: 0,
      dayIndex: 3,
      referenceWeekStartDate: '2026-05-04',
      plan: mealPlan({ id: 'original' }),
      recipe: { id: 'original' },
      status: 0,
      removalToken: 'v1.' + 'a'.repeat(43),
    });
  });
  expect(mocks.removeDelete).not.toHaveBeenCalled();
  expect(mocks.saveRecoveryRecipe).not.toHaveBeenCalled();
});

it.each(['saved-today', null])(
  'captures deployment date and saved identity=%s when Home enters cooking',
  async (occurrence) => {
    const pasta = { id: 'home-pasta', name: 'Pasta', image: '' };
    mocks.plan = mealPlan(pasta);
    mocks.todayStatus = 0;
    mocks.occurrenceId = occurrence;
    render(<HomeCommandCenter todaysRecipe={pasta} todayStatus={0} />);
    fireEvent.click(screen.getByTestId('cook-mode-btn'));
    const contextNode = await screen.findByTestId('home-cooking-context');
    expect(JSON.parse(contextNode.textContent!)).toEqual({
      context: 'assigned',
      supperDate: mocks.todayString,
      occurrenceId: occurrence ?? '',
    });
  }
);

it('captures the same assigned identity for Home ingredients and Cook', async () => {
  mocks.plan = mealPlan({ id: 'recipe-one', name: 'Pasta', ingredients: ['200 g pasta'] });
  mocks.todayStatus = 0;
  mocks.occurrenceId = 'occurrence-one';
  mocks.todayString = '2026-05-07';
  render(<HomeCommandCenter todaysRecipe={null} />);
  expect(screen.getByTestId('home-ingredient-context')).toHaveTextContent(
    JSON.stringify({
      context: 'assigned',
      supperDate: '2026-05-07',
      occurrenceId: 'occurrence-one',
    })
  );
  fireEvent.click(screen.getByTestId('cook-mode-btn'));
  expect(await screen.findByTestId('home-cooking-context')).toHaveTextContent(
    screen.getByTestId('home-ingredient-context').textContent!
  );
});

it('handles pre-commit conflict without abandon gate, opens PlanningDayChooser, and hands off the retained recipe to Recipes', async () => {
  vi.clearAllMocks();
  const original = { id: 'original', name: 'Original Pasta', image: '' };
  mocks.plan = mealPlan(original);
  mocks.todayStatus = 0;
  mocks.movePost.mockRejectedValueOnce({ responseStatusCode: 409 });
  mocks.readSchedule.mockResolvedValue({
    calendar: fixtureCalendar(),
    days: Array.from({ length: 7 }, (_, i) => ({
      date: new Date(Date.parse('2026-05-04T00:00:00Z') + i * 86400000).toISOString().slice(0, 10),
      status: 0,
      plan: emptyPlan(),
      recipe: null,
    })),
  });

  render(<HomeCommandCenter todaysRecipe={original} todayStatus={0} />);
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-pick-else'));
  fireEvent.click(screen.getByTestId('quick-find-select'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
  });

  const chooseBtn = await screen.findByTestId('recovery-choose-another-day');
  expect(screen.queryByTestId('recovery-confirm-abandon')).not.toBeInTheDocument();

  fireEvent.click(chooseBtn);
  expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
  expect(screen.queryByTestId('recovery-confirm-abandon')).not.toBeInTheDocument();

  fireEvent.click(await screen.findByTestId('planning-day-4'));
  expect(mocks.push).toHaveBeenCalledWith(
    '/recipes?open=replacement-recipe&addToDay=4&weekOffset=0&referenceWeekStartDate=2026-05-04'
  );
});

it('skips loadActiveGoTo when Tonight already has a planned, cooked, or non-Mystery skipped meal, and fetches only when transitioning to unplanned', async () => {
  vi.clearAllMocks();
  const planned = { id: 'planned-recipe', name: 'Pasta', image: '' };
  mocks.plan = mealPlan(planned);
  mocks.todayStatus = 0;
  mocks.loadActiveGoTo.mockResolvedValue(null);

  const view = render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);
  await Promise.resolve();
  expect(mocks.loadActiveGoTo).not.toHaveBeenCalled();

  // Cooked meal
  view.unmount();
  mocks.plan = emptyPlan();
  mocks.todayStatus = 2;
  const cookedView = render(<HomeCommandCenter todaysRecipe={null} todayStatus={2} />);
  await Promise.resolve();
  expect(mocks.loadActiveGoTo).not.toHaveBeenCalled();
  cookedView.unmount();

  // Non-Mystery skipped meal
  mocks.todayStatus = 3;
  mocks.plan = notCookingPlan({ kind: 'order_in', customLabel: null });
  const skippedView = render(<HomeCommandCenter todaysRecipe={null} todayStatus={3} />);
  await Promise.resolve();
  expect(mocks.loadActiveGoTo).not.toHaveBeenCalled();

  // Transition into unplanned state triggers active Go-To check once
  mocks.todayStatus = 0;
  mocks.plan = emptyPlan();
  skippedView.rerender(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);
  await waitFor(() => expect(mocks.loadActiveGoTo).toHaveBeenCalledTimes(1));
});

it('does not call sync or loadActiveGoTo on mount when bootstrap already hydrated Tonight and active Go-To', async () => {
  vi.clearAllMocks();
  mocks.plan = emptyPlan();
  mocks.todayStatus = 0;
  mocks.activeGoto = {
    recipeId: 'goto-recipe',
    description: 'Bootstrap GOTO',
    status: 'ready',
  };
  mocks.activeGotoChecked = true;
  mocks.sync.mockClear();
  mocks.loadActiveGoTo.mockClear();

  render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);
  await Promise.resolve();

  expect(mocks.sync).not.toHaveBeenCalled();
  expect(mocks.loadActiveGoTo).not.toHaveBeenCalled();
});

it('shows TonightMenuCard while any dish is unprepared and switches to cooked state once all dishes are prepared', () => {
  const lasagna = { id: 'dish-lasagna', name: 'Lasagna', image: '' };
  const salad = { id: 'dish-salad', name: 'Caesar Salad', image: '' };
  const prepDate = DateOnly.parse('2026-05-07')!;

  mocks.todayStatus = 0;
  mocks.plan = {
    kind: 'meal',
    dishes: [
      {
        role: 'main',
        recipe: lasagna,
        preparation: { preparedOn: prepDate, preparedAtUtc: new Date('2026-05-07T17:00:00Z') },
      },
      { role: 'side', recipe: salad, preparation: null },
    ],
  };

  const view = render(<HomeCommandCenter todaysRecipe={lasagna} todayStatus={0} />);
  expect(screen.getByTestId('cook-mode-btn')).toBeInTheDocument();
  expect(screen.queryByTestId('cooked-success-card')).not.toBeInTheDocument();

  mocks.plan = {
    kind: 'meal',
    dishes: [
      {
        role: 'main',
        recipe: lasagna,
        preparation: { preparedOn: prepDate, preparedAtUtc: new Date('2026-05-07T17:00:00Z') },
      },
      {
        role: 'side',
        recipe: salad,
        preparation: { preparedOn: prepDate, preparedAtUtc: new Date('2026-05-07T18:00:00Z') },
      },
    ],
  };

  view.rerender(<HomeCommandCenter todaysRecipe={lasagna} todayStatus={0} />);
  expect(screen.queryByTestId('cook-mode-btn')).not.toBeInTheDocument();
  expect(screen.getByTestId('cooked-success-card')).toBeInTheDocument();
});

it('renders Chosen Today with hostingTitle and Open Today with TonightPivotCard', () => {
  const lasagna = { id: 'lasagna-1', name: 'Homemade Lasagna', image: '' };
  mocks.todayStatus = 0;
  mocks.plan = {
    kind: 'hosting',
    occasionId: 'occ-today',
    title: "Grandma's Birthday",
    status: 'chosen',
    canShare: true,
    votedCount: 3,
    voterCount: 3,
    headcount: 4,
    dishes: [{ role: 'main', recipe: lasagna }],
  };

  const view = render(<HomeCommandCenter todaysRecipe={lasagna} todayStatus={0} />);
  expect(screen.getByTestId('tonight-hosting-badge')).toHaveTextContent("Grandma's Birthday");
  expect(screen.getByTestId('cook-mode-btn')).toBeInTheDocument();

  mocks.plan = {
    kind: 'hosting',
    occasionId: 'occ-today',
    title: "Grandma's Birthday",
    status: 'open',
    canShare: true,
    votedCount: 2,
    voterCount: 4,
    headcount: 4,
  };

  view.rerender(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);
  expect(screen.getByTestId('pivot-context')).toHaveTextContent("Grandma's Birthday 2/4");
});

it('offers full Chosen hosting parity (Add a dish, Manage guests & votes, Cook something else, Find a new date, Cancel hosting) on a Chosen hosting day', async () => {
  const lasagna = { id: 'lasagna-1', name: 'Homemade Lasagna', image: '' };
  const caesar = { id: 'caesar-1', name: 'Caesar Salad', image: '' };
  mocks.todayStatus = 0;
  mocks.plan = {
    kind: 'hosting',
    occasionId: 'occ-today',
    title: "Grandma's Birthday",
    status: 'chosen',
    canShare: true,
    votedCount: 3,
    voterCount: 3,
    headcount: 4,
    dishes: [
      { role: 'main', recipe: lasagna },
      { role: 'side', recipe: caesar },
    ],
  };

  render(<HomeCommandCenter todaysRecipe={lasagna} todayStatus={0} />);

  fireEvent.click(screen.getByTestId('skip-btn'));
  expect(await screen.findByTestId('recovery-action-hosting-add-dish')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-action-hosting-manage')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-action-hosting-cook-else')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-action-hosting-find-date')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-action-hosting-cancel')).toBeInTheDocument();
  expect(screen.queryByTestId('recovery-action-order-in')).toBeNull();
  expect(screen.queryByTestId('recovery-action-tomorrow')).toBeNull();

  // Add a dish -> opens Recipes in addDish mode for today's slot
  fireEvent.click(screen.getByTestId('recovery-action-hosting-add-dish'));
  expect(mocks.push).toHaveBeenCalledWith(
    '/recipes?addToDay=3&weekOffset=0&referenceWeekStartDate=2026-05-04&intent=addDish'
  );

  // Manage guests & votes -> opens Planner with hostingOccasion overview sheet
  mocks.push.mockClear();
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-hosting-manage'));
  expect(mocks.push).toHaveBeenCalledWith(
    '/planner?weekOffset=0&referenceWeekStartDate=2026-05-04&hostingOccasion=occ-today&hostingSheet=overview'
  );

  // Cook something else -> lists occasion dishes (no search popup) and calls PUT /api/hosting/{id}/dish
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-hosting-cook-else'));
  const option = await screen.findByTestId('home-hosting-change-dish-option-salmon-1');
  expect(screen.queryByPlaceholderText('Search recipes')).toBeNull();
  fireEvent.click(option);

  await waitFor(() => {
    expect(mocks.changeHostingDish).toHaveBeenCalledWith('occ-today', { recipeId: 'salmon-1' });
    expect(mocks.sync).toHaveBeenCalled();
  });

  // Find a new date -> opens HostingFindDateSheet
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-hosting-find-date'));
  expect(await screen.findByTestId('hosting-find-date-sheet')).toHaveTextContent('occ-today');
  fireEvent.click(screen.getByTestId('hosting-find-date-cancel'));

  // Cancel hosting -> opens HostingCancelConfirmDialog with multi-dish context and cancels
  mocks.sync.mockClear();
  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-hosting-cancel'));
  const cancelDialog = await screen.findByTestId('hosting-cancel-dialog');
  expect(cancelDialog).toHaveTextContent('Homemade Lasagna + 1 dish');
  fireEvent.click(screen.getByTestId('hosting-cancel-keep-dish'));

  await waitFor(() => {
    expect(mocks.cancelHostingOccasion).toHaveBeenCalledWith(
      'occ-today',
      expect.objectContaining({ expectedStatus: 'chosen', dishDisposition: 'keep' })
    );
    expect(mocks.sync).toHaveBeenCalled();
  });
});

it('offers Open hosting Change plan on Home with manage, find-date, and open cancel', async () => {
  mocks.todayStatus = 0;
  mocks.plan = {
    kind: 'hosting',
    occasionId: 'occ-open-today',
    title: "Grandma's Birthday",
    status: 'open',
    canShare: false,
    votedCount: 0,
    voterCount: 3,
    headcount: 3,
  };

  render(<HomeCommandCenter todaysRecipe={null} todayStatus={0} />);

  fireEvent.click(screen.getByTestId('skip-tonight-btn'));
  expect(await screen.findByTestId('recovery-action-hosting-manage')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-action-hosting-find-date')).toBeInTheDocument();
  expect(screen.getByTestId('recovery-action-hosting-cancel')).toBeInTheDocument();
  expect(screen.queryByTestId('recovery-action-hosting-add-dish')).toBeNull();
  expect(screen.queryByTestId('recovery-action-hosting-cook-else')).toBeNull();

  mocks.sync.mockClear();
  fireEvent.click(screen.getByTestId('recovery-action-hosting-cancel'));
  expect(await screen.findByTestId('hosting-cancel-dialog')).toBeInTheDocument();
  fireEvent.click(screen.getByTestId('hosting-cancel-confirm'));

  await waitFor(() => {
    expect(mocks.cancelHostingOccasion).toHaveBeenCalledWith(
      'occ-open-today',
      expect.objectContaining({ expectedStatus: 'open' })
    );
    expect(mocks.sync).toHaveBeenCalled();
  });
});

it('shows actual landing date toast when Tomorrow jumps over anchored weekend days', async () => {
  mocks.todayString = '2026-05-08'; // Friday
  const planned = {
    id: 'recipe-1',
    name: 'Pasta',
    image: '/img/pasta',
  };
  mocks.plan = mealPlan(planned);
  mocks.movePost.mockResolvedValueOnce({
    data: {
      moved: true,
      sourceDate: DateOnly.parse('2026-05-08'),
      destinationDate: DateOnly.parse('2026-05-11'),
      refreshComplete: true,
    },
  });

  render(<HomeCommandCenter todaysRecipe={planned} todayStatus={0} />);

  fireEvent.click(screen.getByTestId('skip-btn'));
  fireEvent.click(screen.getByTestId('recovery-action-order-in'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('recovery-action-tomorrow'));
  });

  expect(mocks.addToast).toHaveBeenCalledWith({
    type: 'success',
    message: 'Pasta moved to Monday, May 11.',
  });
});
