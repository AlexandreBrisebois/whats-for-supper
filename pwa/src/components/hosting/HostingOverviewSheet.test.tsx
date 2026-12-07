import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getHostingOverview: vi.fn(),
  changeHostingDish: vi.fn(),
  push: vi.fn(),
  subscribeHostingUpdated: vi.fn<(cb: (event: { occasionId: string }) => void) => () => void>(
    () => () => {}
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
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
    getHostingOverview: mocks.getHostingOverview,
    changeHostingDish: mocks.changeHostingDish,
    subscribeHostingUpdated: mocks.subscribeHostingUpdated,
  };
});

import { DateOnly } from '@microsoft/kiota-abstractions';
import { setLocale } from '@/locales';
import { HostingOverviewSheet } from './HostingOverviewSheet';

const baseOverview = {
  id: 'occ-1',
  status: 'open' as const,
  version: 1,
  title: "Grandma's Birthday",
  supperDate: DateOnly.parse('2026-12-19')!,
  canShare: false,
  shortlist: [
    {
      recipeId: 'r-1',
      title: 'Homemade Lasagna',
      heroUrl: '/api/recipes/r-1/hero',
      ingredientLines: [],
      voteCount: 0,
    },
  ],
  tally: [{ recipeId: 'r-1', title: 'Homemade Lasagna', likes: 0, passes: 0 }],
  myVotes: {},
  participants: [
    {
      id: 'p-fam',
      kind: 'household' as const,
      familyMemberId: 'fam-1',
      displayName: 'Alex',
      status: 'notYet' as const,
      included: true,
    },
    {
      id: 'p-guest-1',
      kind: 'guest' as const,
      familyMemberId: null,
      displayName: 'Grandma',
      status: 'voted' as const,
      included: true,
    },
    {
      id: 'p-guest-2',
      kind: 'guest' as const,
      familyMemberId: null,
      displayName: 'Cousin Alex',
      status: 'opened' as const,
      addedByName: 'Grandma',
      included: true,
    },
  ],
  headcount: 3,
  portions: 3,
};

describe('HostingOverviewSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
  });

  it('disables Invite buttons and shows share gating hint + direct + Add a dish when < 2 dishes', async () => {
    mocks.getHostingOverview.mockResolvedValue(baseOverview);

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText('At the table (3)')).toBeInTheDocument();
    });

    expect(screen.getByText('Add at least 2 menu ideas to share invites')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-invite-button-p-fam')).toBeDisabled();
    expect(screen.getByTestId('hosting-invite-button-p-guest-1')).toBeDisabled();
    expect(screen.getByTestId('hosting-invite-button-p-guest-2')).toBeDisabled();

    fireEvent.click(screen.getByTestId('hosting-overview-add-dish'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/recipes?hostingOccasion=occ-1&intent=addDish&returnTo=overview&weekOffset=0&referenceWeekStartDate=2026-12-14'
    );
  });

  it('enables 48x48 Invite buttons on all included rows (family & guests) when >= 2 dishes and orders Not yet/Opened before Voted', async () => {
    const onInvite = vi.fn();
    mocks.getHostingOverview.mockResolvedValue({
      ...baseOverview,
      canShare: true,
      shortlist: [
        ...baseOverview.shortlist,
        {
          recipeId: 'r-2',
          title: 'Herb Roast Chicken',
          heroUrl: '/api/recipes/r-2/hero',
          ingredientLines: [],
          voteCount: 0,
        },
      ],
    });

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={onInvite}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('hosting-invite-button-p-fam')).toBeEnabled();
    });

    expect(screen.queryByText('Add at least 2 menu ideas to share invites')).toBeNull();
    const famBtn = screen.getByTestId('hosting-invite-button-p-fam');
    const guestBtn = screen.getByTestId('hosting-invite-button-p-guest-1');
    const plusOneBtn = screen.getByTestId('hosting-invite-button-p-guest-2');

    expect(famBtn).toHaveClass('min-h-12', 'min-w-12');
    expect(famBtn.className).toContain('garden');
    expect(guestBtn).toBeEnabled();
    expect(guestBtn.className).not.toContain('bg-sage-50');
    expect(plusOneBtn).toBeEnabled();

    // Order: Not yet / Opened before Voted
    const rows = screen.getAllByTestId(/^hosting-participant-row-/);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual([
      'hosting-participant-row-p-fam',
      'hosting-participant-row-p-guest-2',
      'hosting-participant-row-p-guest-1',
    ]);
    expect(screen.getByText('+1 via Grandma')).toBeInTheDocument();

    fireEvent.click(famBtn);
    expect(onInvite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p-fam', displayName: 'Alex' }),
      expect.objectContaining({ id: 'occ-1' })
    );
  });

  it('refreshes Overview when hosting_updated event fires for this occasion', async () => {
    let listener: ((event: { occasionId: string }) => void) | undefined;
    mocks.subscribeHostingUpdated.mockImplementation(
      (cb: (event: { occasionId: string }) => void) => {
        listener = cb;
        return () => {};
      }
    );
    mocks.getHostingOverview.mockResolvedValue(baseOverview);

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
      />
    );

    await waitFor(() => expect(mocks.getHostingOverview).toHaveBeenCalledTimes(1));

    listener?.({ occasionId: 'occ-other' });
    expect(mocks.getHostingOverview).toHaveBeenCalledTimes(1);

    listener?.({ occasionId: 'occ-1' });
    await waitFor(() => expect(mocks.getHostingOverview).toHaveBeenCalledTimes(2));
  });

  it('updates At the table count and portions live on guest add, remove, toggle, and plus-one updates', async () => {
    let listener: ((event: { occasionId: string }) => void) | undefined;
    mocks.subscribeHostingUpdated.mockImplementation(
      (cb: (event: { occasionId: string }) => void) => {
        listener = cb;
        return () => {};
      }
    );
    const updatedOverview = {
      ...baseOverview,
      version: 2,
      participants: [
        { ...baseOverview.participants[0]!, included: false },
        baseOverview.participants[1]!,
        baseOverview.participants[2]!,
        {
          id: 'p-guest-3',
          kind: 'guest' as const,
          familyMemberId: null,
          displayName: 'Aunt May',
          status: 'notYet' as const,
          addedByName: null,
          included: true,
        },
      ],
      headcount: 3,
      portions: 3,
    };
    mocks.getHostingOverview.mockResolvedValueOnce(updatedOverview);

    const { rerender } = render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        initialOverview={baseOverview}
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
      />
    );

    expect(screen.getByText('At the table (3)')).toBeInTheDocument();
    expect(screen.getByText(/1 of 3 voted · 3 portions/)).toBeInTheDocument();
    expect(screen.getByText('Alex')).toBeInTheDocument();

    listener?.({ occasionId: 'occ-1' });
    await waitFor(() => expect(screen.queryByText('Alex')).toBeNull());
    expect(screen.getByText('Aunt May')).toBeInTheDocument();

    // Subsequent newer initialOverview (e.g. after Setup Save) takes precedence over stale fetched state
    const afterSetupEdit = {
      ...updatedOverview,
      version: 3,
      participants: [...updatedOverview.participants.filter((p) => p.id !== 'p-guest-2')],
      headcount: 2,
      portions: 2,
    };
    rerender(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        initialOverview={afterSetupEdit}
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
      />
    );

    expect(screen.getByText('At the table (2)')).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 voted · 2 portions/)).toBeInTheDocument();
  });

  it('renders anonymous tally sorted by tally order with Choose buttons, Vote CTA, and dietary notes in Open mode', async () => {
    const openWithTally = {
      ...baseOverview,
      canShare: true,
      shortlist: [
        {
          recipeId: 'r-1',
          title: 'Homemade Lasagna',
          heroUrl: '/api/recipes/r-1/hero',
          ingredientLines: [],
          voteCount: 1,
        },
        {
          recipeId: 'r-2',
          title: 'Roast Chicken',
          heroUrl: '/api/recipes/r-2/hero',
          ingredientLines: [],
          voteCount: 3,
        },
      ],
      tally: [
        { recipeId: 'r-2', title: 'Roast Chicken', likes: 3, passes: 0 },
        { recipeId: 'r-1', title: 'Homemade Lasagna', likes: 1, passes: 2 },
      ],
      participants: [
        {
          id: 'p-fam',
          kind: 'household' as const,
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: null,
        },
        {
          id: 'p-guest-1',
          kind: 'guest' as const,
          familyMemberId: null,
          displayName: 'Grandma',
          status: 'voted' as const,
          included: true,
          dietaryRestrictions: 'no nuts',
        },
      ],
    };
    mocks.getHostingOverview.mockResolvedValue(openWithTally);

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('Roast Chicken')).toBeInTheDocument());

    const cards = screen.getAllByTestId(/^hosting-tally-row-/);
    expect(cards.map((el) => el.getAttribute('data-testid'))).toEqual([
      'hosting-tally-row-r-2',
      'hosting-tally-row-r-1',
    ]);
    expect(screen.getByTestId('hosting-choose-r-2')).toHaveTextContent('Choose');
    expect(screen.getByTestId('hosting-overview-vote-cta')).toHaveTextContent(
      'Vote to help pick the menu'
    );
    expect(screen.getByText(/Grandma — no nuts/)).toBeInTheDocument();
  });

  it('shows No dietary restrictions shared yet when nobody shared notes, and supports Chosen mode with Menu is in eyebrow + inline Add a late guest', async () => {
    const chosenOverview = {
      ...baseOverview,
      status: 'chosen' as const,
      chosenRecipeId: 'r-1',
      canShare: true,
      tally: [{ recipeId: 'r-1', title: 'Homemade Lasagna', likes: 2, passes: 0 }],
      participants: [
        { ...baseOverview.participants[0]!, status: 'voted' as const },
        baseOverview.participants[1]!,
      ],
    };
    mocks.getHostingOverview.mockResolvedValue(chosenOverview);

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
        onEdit={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText("Menu's in!")).toBeInTheDocument());
    expect(screen.getByText('No dietary restrictions shared yet')).toBeInTheDocument();
    expect(screen.queryByText(/ready to choose/i)).toBeNull();
    expect(screen.queryByText(/haven't voted yet/i)).toBeNull();
    expect(screen.queryByTestId('hosting-choose-r-1')).toBeNull();
    expect(screen.queryByTestId('hosting-overview-vote-cta')).toBeNull();
    expect(screen.getByTestId('hosting-invite-button-p-guest-1')).not.toBeDisabled();
    expect(screen.getByTestId('hosting-late-guest-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-overview-add-dish')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-overview-find-date')).toHaveTextContent('Find a new date');
  });

  it('triggers onFindNewDate from Overview Find a new date action', async () => {
    const onFindNewDate = vi.fn();
    mocks.getHostingOverview.mockResolvedValue(baseOverview);

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
        onFindNewDate={onFindNewDate}
      />
    );

    const findDateBtn = await screen.findByTestId('hosting-overview-find-date');
    fireEvent.click(findDateBtn);
    expect(onFindNewDate).toHaveBeenCalledWith(expect.objectContaining({ id: 'occ-1' }));
  });

  it('renders as a full-viewport screen with sticky header and closes on Escape or header button', async () => {
    const onClose = vi.fn();
    mocks.getHostingOverview.mockResolvedValue(baseOverview);

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={onClose}
        onInvite={vi.fn()}
      />
    );

    const panel = await screen.findByTestId('hosting-overview-sheet');
    expect(panel).toHaveAttribute('role', 'dialog');
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(panel.className).toContain('fixed');
    expect(panel.className).toContain('inset-0');
    expect(panel.className).toContain('h-dvh');
    expect(panel.className).toContain('w-full');
    expect(screen.queryByTestId('hosting-overview-backdrop')).toBeNull();

    const header = screen.getByTestId('hosting-overview-header');
    expect(header.className).toContain('sticky');
    expect(header.className).toContain('top-0');

    await screen.findByTestId('hosting-at-the-table');

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('hosting-overview-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('lets host switch Chosen main dish inline from recipes already in the occasion without opening a search popup', async () => {
    const chosenWithTwo = {
      ...baseOverview,
      status: 'chosen' as const,
      chosenRecipeId: 'r-1',
      shortlist: [
        ...baseOverview.shortlist,
        {
          recipeId: 'r-2',
          title: 'Roast Chicken',
          heroUrl: '/api/recipes/r-2/hero',
          ingredientLines: [],
          voteCount: 1,
        },
      ],
      tally: [
        { recipeId: 'r-1', title: 'Homemade Lasagna', likes: 2, passes: 0 },
        { recipeId: 'r-2', title: 'Roast Chicken', likes: 1, passes: 1 },
      ],
    };
    const updatedOverview = { ...chosenWithTwo, chosenRecipeId: 'r-2', version: 2 };
    mocks.getHostingOverview.mockResolvedValue(chosenWithTwo);
    mocks.changeHostingDish.mockResolvedValue(updatedOverview);
    const onChangeDish = vi.fn();

    render(
      <HostingOverviewSheet
        isOpen
        occasionId="occ-1"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onInvite={vi.fn()}
        onChangeDish={onChangeDish}
      />
    );

    const changeBtn = await screen.findByTestId('hosting-overview-change-dish');
    fireEvent.click(changeBtn);

    expect(onChangeDish).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText('Search recipes')).toBeNull();
    expect(screen.queryByTestId('hosting-overview-change-dish-option-r-1')).toBeNull();

    const altOption = await screen.findByTestId('hosting-overview-change-dish-option-r-2');
    fireEvent.click(altOption);

    await waitFor(() =>
      expect(mocks.changeHostingDish).toHaveBeenCalledWith('occ-1', { recipeId: 'r-2' })
    );
    await waitFor(() =>
      expect(screen.getByTestId('hosting-tally-row-r-2')).toHaveTextContent('Chosen')
    );
  });
});
