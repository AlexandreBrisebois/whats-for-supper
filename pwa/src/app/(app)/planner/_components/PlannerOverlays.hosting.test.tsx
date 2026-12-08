import { useMemo, useReducer } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams(''),
  push: vi.fn(),
  replace: vi.fn(),
  getHostingOverview: vi.fn(),
  changeHostingDish: vi.fn(),
  addHostingCandidate: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/planner',
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    getHostingSetupDefaults: vi.fn().mockResolvedValue({ members: [] }),
    getHostingOverview: mocks.getHostingOverview,
    changeHostingDish: mocks.changeHostingDish,
    addHostingCandidate: mocks.addHostingCandidate,
  };
});

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({
      calendar: { today: '2026-12-16', referenceWeekStartDate: '2026-12-14' },
      sync: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

import { renderHook } from '@testing-library/react';
import { setLocale } from '@/locales';
import { plannerOverlayReducer, type PlannerOverlay } from '@/lib/planner/plannerOverlay';
import {
  PlannerOverlays,
  type PlannerOverlayControllerProp,
  type PlannerOverlaySlotActionsProp,
} from './PlannerOverlays';
import { usePlannerReplacementActions } from './usePlannerReplacementActions';

function StatefulPlannerOverlays({
  initialOverlay,
  onCloseSpy,
  ...props
}: Omit<React.ComponentProps<typeof PlannerOverlays>, 'overlayController'> & {
  initialOverlay: PlannerOverlay;
  onCloseSpy?: () => void;
}) {
  const [overlay, dispatch] = useReducer(plannerOverlayReducer, initialOverlay);
  const overlayController: PlannerOverlayControllerProp = useMemo(
    () => ({
      overlay,
      openPivot: (dayIndex) => dispatch({ type: 'openPivot', dayIndex }),
      openQuickFind: (dayIndex) => dispatch({ type: 'openQuickFind', dayIndex }),
      openNonCooking: (target) => dispatch({ type: 'openNonCooking', target }),
      backToPivot: () => dispatch({ type: 'backToPivot' }),
      setCookedDeferSubmitting: (submitting) =>
        dispatch({ type: 'setCookedDeferSubmitting', submitting }),
      openChooseDay: (recipe, reference, weekOffset) =>
        dispatch({ type: 'openChooseDay', recipe, reference, weekOffset }),
      openReplaceRecovery: (slot, recipe) =>
        dispatch({ type: 'openReplaceRecovery', slot, recipe }),
      setAddOrReplaceStatus: (status) => dispatch({ type: 'setAddOrReplaceStatus', ...status }),
      openHostingSetup: (params) => dispatch({ type: 'openHostingSetup', ...params }),
      openHostingOverview: (params) => dispatch({ type: 'openHostingOverview', ...params }),
      setHostingInviteParticipant: (inviteParticipant) =>
        dispatch({ type: 'setHostingInviteParticipant', inviteParticipant }),
      openHostingChangeDish: (params) => dispatch({ type: 'openHostingChangeDish', ...params }),
      openHostingFindDate: (params) => dispatch({ type: 'openHostingFindDate', ...params }),
      openHostingCancel: (params) => dispatch({ type: 'openHostingCancel', ...params }),
      close: () => {
        onCloseSpy?.();
        dispatch({ type: 'close' });
      },
      closeIfCurrent: (isCurrent) => dispatch({ type: 'closeIfCurrent', isCurrent }),
    }),
    [overlay, onCloseSpy]
  );

  return <PlannerOverlays overlayController={overlayController} {...props} />;
}

function makeSlotActions(): PlannerOverlaySlotActionsProp {
  return {
    closeNudgeDialog: vi.fn(),
    closeQuickFind: vi.fn(),
    handleQuickFindSelect: vi.fn(),
    handleSearchPath: vi.fn(),
    handlePivotAddDish: vi.fn(),
    handleRemoveRecipe: vi.fn(),
    handlePlanLater: vi.fn(),
    executePlanLater: vi.fn(),
  };
}

function renderOverlays(day: Record<string, unknown>, weekOffset = 0) {
  const closeOverlay = vi.fn();
  const rendered = render(
    <StatefulPlannerOverlays
      initialOverlay={{ kind: 'pivot', dayIndex: 0 }}
      onCloseSpy={closeOverlay}
      slotActions={makeSlotActions()}
      currentWeekOffset={weekOffset}
      referenceWeekStartDate="2026-12-14"
      schedule={[day as never]}
      calendarVersion={1}
      router={{ push: mocks.push, replace: mocks.replace } as never}
      onChooseDaySelect={vi.fn()}
      recovery={{} as never}
    />
  );
  return { closeOverlay, ...rendered };
}

describe('PlannerOverlays hosting seam', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    mocks.searchParams = new URLSearchParams('');
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'open',
      version: 1,
      title: "We're hosting",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 1,
      portions: 1,
    });
  });

  it("offers We're hosting on empty non-past dates and opens HostingSetupSheet", () => {
    renderOverlays({
      date: '2026-12-19',
      plan: { kind: 'empty' },
    });

    const hostingBtn = screen.getByTestId('pivot-hosting');
    fireEvent.click(hostingBtn);
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
    expect(screen.getByTestId('hosting-setup-sheet')).toBeInTheDocument();
  });

  it("never offers We're hosting on past dates, existing hosting dates, or prepared/voting days", () => {
    const { unmount } = renderOverlays({
      date: '2026-12-15',
      plan: { kind: 'empty' },
    });
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
    unmount();

    const { unmount: unmountHosting } = renderOverlays({
      date: '2026-12-19',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: "We're hosting",
        status: 'open',
        canShare: false,
        votedCount: 0,
        voterCount: 1,
        headcount: 1,
      },
    });
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
    unmountHosting();

    const { unmount: unmountPrepared } = renderOverlays({
      date: '2026-12-19',
      status: 2,
      plan: {
        kind: 'meal',
        dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Lasagna', image: '' } }],
      },
    });
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
    unmountPrepared();

    renderOverlays({
      date: '2026-12-19',
      status: 4,
      plan: { kind: 'empty' },
    });
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
  });

  it("offers We're hosting on unprepared occupied future days and opens HostingSetupSheet with displaced meal prompt", async () => {
    renderOverlays({
      date: '2026-12-19',
      removalToken: 'tok-1',
      plan: {
        kind: 'meal',
        dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } }],
      },
    });

    const hostingBtn = screen.getByTestId('pivot-hosting');
    fireEvent.click(hostingBtn);
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
    expect(await screen.findByTestId('hosting-setup-sheet')).toBeInTheDocument();
    expect(await screen.findByTestId('hosting-setup-displaced')).toHaveTextContent(
      /Homemade Lasagna/
    );
  });

  it('reopens HostingSetupSheet or HostingOverviewSheet when returning from Recipes', () => {
    mocks.searchParams = new URLSearchParams(
      'hostingOccasion=occ-1&hostingSheet=setup&weekOffset=0&referenceWeekStartDate=2026-12-14'
    );
    const { unmount } = renderOverlays({
      date: '2026-12-19',
      plan: { kind: 'empty' },
    });
    expect(screen.getByTestId('hosting-setup-sheet')).toBeInTheDocument();
    expect(mocks.replace).toHaveBeenCalledWith(
      '/planner?weekOffset=0&referenceWeekStartDate=2026-12-14'
    );
    unmount();

    mocks.replace.mockClear();
    mocks.searchParams = new URLSearchParams(
      'hostingOccasion=occ-1&hostingSheet=overview&weekOffset=0&referenceWeekStartDate=2026-12-14'
    );
    renderOverlays({
      date: '2026-12-19',
      plan: { kind: 'empty' },
    });
    expect(screen.getByTestId('hosting-overview-sheet')).toBeInTheDocument();
  });

  it('opens hosting pivot for Open & Chosen hosting days and navigates to Manage or Cancel', async () => {
    renderOverlays({
      date: '2026-12-19',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: "Grandma's Birthday",
        status: 'chosen',
        canShare: true,
        votedCount: 2,
        voterCount: 2,
        headcount: 4,
        dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } }],
      },
    });

    expect(screen.getByTestId('pivot-hosting-manage')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-hosting-change-dish')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-add-dish')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-hosting-find-date')).toBeInTheDocument();
    expect(screen.getByTestId('pivot-hosting-cancel')).toBeInTheDocument();
    expect(screen.queryByTestId('pivot-remove-recipe')).toBeNull();

    fireEvent.click(screen.getByTestId('pivot-hosting-manage'));
    expect(await screen.findByTestId('hosting-overview-sheet')).toBeInTheDocument();
  });

  it('preserves multi-dish menu context across Chosen hosting Pivot and Cancel hosting dialog', async () => {
    renderOverlays({
      date: '2026-12-19',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: "Grandma's Birthday",
        status: 'chosen',
        canShare: true,
        votedCount: 2,
        voterCount: 2,
        headcount: 4,
        dishes: [
          { role: 'main', recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } },
          { role: 'side', recipe: { id: 'r-2', name: 'Caesar Salad', image: '' } },
          { role: 'dessert', recipe: { id: 'r-3', name: 'Tiramisu', image: '' } },
        ],
      },
    });

    expect(screen.getByText("We're hosting · Homemade Lasagna + 2 dishes")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('pivot-hosting-cancel'));
    const dialog = await screen.findByTestId('hosting-cancel-dialog');
    expect(dialog).toHaveTextContent('Homemade Lasagna + 2 dishes');
    expect(screen.getByTestId('hosting-cancel-keep-dish')).toHaveTextContent(
      'Cancel hosting, keep meal (3 dishes)'
    );
  });

  it('opens HostingFindDateSheet from Open hosting pivot Find a new date', async () => {
    renderOverlays({
      date: '2026-12-19',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: "Grandma's Birthday",
        status: 'open',
        canShare: true,
        votedCount: 1,
        voterCount: 3,
        headcount: 3,
      },
    });

    fireEvent.click(screen.getByTestId('pivot-hosting-find-date'));
    expect(await screen.findByTestId('hosting-find-date-sheet')).toBeInTheDocument();
  });

  it('Change dish from Chosen hosting pivot lists only recipes already in the occasion (no search input)', async () => {
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-1',
      status: 'chosen',
      chosenRecipeId: 'r-1',
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: true,
      shortlist: [
        { recipeId: 'r-1', title: 'Homemade Lasagna', heroUrl: null, ingredientLines: [] },
        { recipeId: 'r-2', title: 'Roast Chicken', heroUrl: null, ingredientLines: [] },
      ],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 4,
      portions: 4,
    });
    mocks.changeHostingDish.mockResolvedValue({ id: 'occ-1', chosenRecipeId: 'r-2' });

    renderOverlays({
      date: '2026-12-19',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: "Grandma's Birthday",
        status: 'chosen',
        canShare: true,
        votedCount: 2,
        voterCount: 2,
        headcount: 4,
        dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } }],
      },
    });

    fireEvent.click(screen.getByTestId('pivot-hosting-change-dish'));
    expect(await screen.findByTestId('hosting-change-dish-sheet')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search recipes')).toBeNull();
    expect(screen.queryByTestId('hosting-change-dish-option-r-1')).toBeNull();

    const option = await screen.findByTestId('hosting-change-dish-option-r-2');
    expect(option).toHaveTextContent('Roast Chicken');
    fireEvent.click(option);
  });

  it('hides Replace in Planner AddOrReplaceSheet for Chosen hosting slots and routes Open/Chosen hosting slots in usePlannerReplacementActions', async () => {
    render(
      <StatefulPlannerOverlays
        initialOverlay={{
          kind: 'addOrReplace',
          slot: {
            weekOffset: 0,
            referenceWeekStartDate: '2026-12-14',
            dayIndex: 5,
            date: '2026-12-19',
            occurrenceId: 'occ-entry-1',
            recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' },
            status: 0,
            plan: {
              kind: 'hosting',
              occasionId: 'occ-1',
              title: "Grandma's Birthday",
              status: 'chosen',
              canShare: true,
              votedCount: 2,
              voterCount: 2,
              headcount: 4,
              dishes: [
                { role: 'main', recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } },
              ],
            },
          },
          recipe: { id: 'r-side', name: 'Tiramisu', image: '' },
          primary: 'add',
          alreadyInMeal: false,
        }}
        slotActions={makeSlotActions()}
        currentWeekOffset={0}
        referenceWeekStartDate="2026-12-14"
        schedule={[]}
        calendarVersion={1}
        router={{ push: mocks.push, replace: mocks.replace } as never}
        onChooseDaySelect={vi.fn()}
        recovery={{} as never}
      />
    );

    expect(screen.getByTestId('add-or-replace-add')).toBeInTheDocument();
    expect(screen.queryByTestId('add-or-replace-replace')).toBeNull();

    const openAddOrReplace = vi.fn();
    const closeIfCurrent = vi.fn();
    const { result } = renderHook(() =>
      usePlannerReplacementActions({
        pendingRecovery: null,
        referenceWeekStartDate: '2026-12-14',
        clearConsumedReviewTarget: vi.fn(),
        openDetail: vi.fn(),
        openChooseDay: vi.fn(),
        openNonCookingReplacement: vi.fn(),
        openReplaceRecovery: vi.fn(),
        openAddOrReplace,
        closeIfCurrent,
        router: { push: mocks.push, replace: mocks.replace } as never,
      })
    );

    // Open hosting slot -> navigates to Planner Hosting Overview
    mocks.addHostingCandidate.mockResolvedValue({ id: 'occ-open', version: 2 });
    await result.current.handleChooseDaySelect(
      {
        weekOffset: 1,
        referenceWeekStartDate: '2026-12-14',
        dayIndex: 5,
        date: '2026-12-26',
        recipe: null,
        status: 0,
        plan: {
          kind: 'hosting',
          occasionId: 'occ-open',
          title: 'New Year Prep',
          status: 'open',
          canShare: true,
          votedCount: 0,
          voterCount: 2,
          headcount: 2,
        },
      },
      { id: 'r-new', name: 'Tiramisu', image: '' }
    );
    expect(mocks.addHostingCandidate).toHaveBeenCalledWith('occ-open', 'r-new', expect.any(String));
    expect(closeIfCurrent).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?weekOffset=1&referenceWeekStartDate=2026-12-14&hostingOccasion=occ-open&hostingSheet=overview'
    );

    // Chosen hosting slot -> opens AddOrReplace with primary 'add' instead of assigning directly
    await result.current.handleChooseDaySelect(
      {
        weekOffset: 0,
        referenceWeekStartDate: '2026-12-14',
        dayIndex: 5,
        date: '2026-12-19',
        occurrenceId: 'occ-entry-1',
        recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' },
        status: 0,
        plan: {
          kind: 'hosting',
          occasionId: 'occ-1',
          title: "Grandma's Birthday",
          status: 'chosen',
          canShare: true,
          votedCount: 2,
          voterCount: 2,
          headcount: 4,
          dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } }],
        },
      },
      { id: 'r-side', name: 'Tiramisu', image: '' }
    );
    expect(openAddOrReplace).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-12-19', occurrenceId: 'occ-entry-1' }),
      { id: 'r-side', name: 'Tiramisu', image: '' },
      { primary: 'add', alreadyInMeal: false }
    );
  });
});
