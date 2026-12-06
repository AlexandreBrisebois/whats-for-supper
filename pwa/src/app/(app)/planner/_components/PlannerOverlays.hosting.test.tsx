import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams(''),
  push: vi.fn(),
  replace: vi.fn(),
  getHostingOverview: vi.fn(),
  changeHostingDish: vi.fn(),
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

import { setLocale } from '@/locales';
import { PlannerOverlays } from './PlannerOverlays';

function renderOverlays(day: Record<string, unknown>, weekOffset = 0) {
  const closeOverlay = vi.fn();
  const rendered = render(
    <PlannerOverlays
      overlay={{ kind: 'pivot', dayIndex: 0 }}
      currentWeekOffset={weekOffset}
      referenceWeekStartDate="2026-12-14"
      schedule={[day as never]}
      calendarVersion={1}
      router={{ push: mocks.push, replace: mocks.replace } as never}
      openQuickFind={vi.fn()}
      openNonCooking={vi.fn()}
      backToPivot={vi.fn()}
      setCookedDeferSubmitting={vi.fn()}
      openChooseDay={vi.fn()}
      closeOverlay={closeOverlay}
      closeIfCurrent={vi.fn()}
      closeNudgeDialog={vi.fn()}
      closeQuickFind={vi.fn()}
      onQuickFindSelect={vi.fn()}
      onSearchLibrary={vi.fn()}
      onRemoveRecipe={vi.fn()}
      onPlanLater={vi.fn()}
      onExecutePlanLater={vi.fn()}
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
    const { closeOverlay } = renderOverlays({
      date: '2026-12-19',
      plan: { kind: 'empty' },
    });

    const hostingBtn = screen.getByTestId('pivot-hosting');
    fireEvent.click(hostingBtn);
    expect(closeOverlay).toHaveBeenCalled();
    expect(screen.getByTestId('hosting-setup-sheet')).toBeInTheDocument();
  });

  it("never offers We're hosting on past dates or dates with hosting/meal/notCooking plans", () => {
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

    renderOverlays({
      date: '2026-12-19',
      plan: { kind: 'notCooking', notCooking: { kind: 'order_in' } },
    });
    expect(screen.queryByTestId('pivot-hosting')).toBeNull();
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
});
