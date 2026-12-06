import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateOnly } from '@microsoft/kiota-abstractions';

const mocks = vi.hoisted(() => ({
  getHouseholdParticipantVotes: vi.fn(),
  castHouseholdVote: vi.fn(),
  selectedFamilyMemberId: 'fam-1' as string | null,
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useMotionValue: () => ({ get: () => 0, set: vi.fn(), on: () => () => {} }),
  useTransform: () => 0,
  useMotionValueEvent: () => {},
  useAnimation: () => ({ start: vi.fn().mockResolvedValue(undefined), set: vi.fn() }),
}));

vi.mock('@/hooks/useHorizontalCardMotion', () => ({
  useHorizontalCardMotion: () => ({
    x: { get: () => 0, set: vi.fn(), on: () => () => {} },
    controls: { start: vi.fn().mockResolvedValue(undefined), set: vi.fn() },
    startDrag: vi.fn(),
    dragProps: {},
    motionStyle: {},
  }),
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector: (s: { selectedFamilyMemberId: string | null }) => unknown) =>
    selector({ selectedFamilyMemberId: mocks.selectedFamilyMemberId }),
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    getHouseholdParticipantVotes: mocks.getHouseholdParticipantVotes,
    castHouseholdVote: mocks.castHouseholdVote,
  };
});

import { setLocale } from '@/locales';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import { HostingFamilyVoteSheet } from './HostingFamilyVoteSheet';

const baseOverview: HostingOverviewDto = {
  id: 'occ-1',
  status: 'open',
  version: 1,
  title: "Grandma's Birthday",
  supperDate: DateOnly.parse('2026-12-19')!,
  canShare: true,
  shortlist: [
    {
      recipeId: 'r-1',
      title: 'Homemade Lasagna',
      heroUrl: '/api/recipes/r-1/hero',
      ingredientLines: ['Lasagna noodles', 'Ricotta'],
      voteCount: 0,
    },
    {
      recipeId: 'r-2',
      title: 'Roast Chicken',
      heroUrl: '/api/recipes/r-2/hero',
      ingredientLines: ['Whole chicken', 'Rosemary'],
      voteCount: 0,
    },
  ],
  tally: [
    { recipeId: 'r-1', title: 'Homemade Lasagna', likes: 0, passes: 0 },
    { recipeId: 'r-2', title: 'Roast Chicken', likes: 0, passes: 0 },
  ],
  myVotes: {},
  participants: [
    {
      id: 'p-fam-1',
      kind: 'household',
      familyMemberId: 'fam-1',
      displayName: 'Alex',
      status: 'notYet',
      included: true,
    },
    {
      id: 'p-fam-2',
      kind: 'household',
      familyMemberId: 'fam-2',
      displayName: 'Maya',
      status: 'notYet',
      included: true,
    },
    {
      id: 'p-guest-1',
      kind: 'guest',
      familyMemberId: null,
      displayName: 'Grandma',
      status: 'voted',
      included: true,
    },
  ],
  headcount: 3,
  portions: 3,
};

describe('HostingFamilyVoteSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    mocks.selectedFamilyMemberId = 'fam-1';
  });

  it('votes directly as active household member with HostingVoteCard, NO Voting as or Ready in, then reviews & toggles ingredients', async () => {
    mocks.getHouseholdParticipantVotes.mockResolvedValue({
      participantId: 'p-fam-1',
      votes: {},
    });
    const updatedOverview = {
      ...baseOverview,
      version: 2,
      tally: [
        { recipeId: 'r-1', title: 'Homemade Lasagna', likes: 1, passes: 0 },
        { recipeId: 'r-2', title: 'Roast Chicken', likes: 0, passes: 1 },
      ],
    };
    mocks.castHouseholdVote.mockResolvedValue(updatedOverview);
    const onClose = vi.fn();
    const onUpdated = vi.fn();

    render(
      <HostingFamilyVoteSheet
        isOpen
        overview={baseOverview}
        onClose={onClose}
        onUpdated={onUpdated}
      />
    );

    await waitFor(() =>
      expect(mocks.getHouseholdParticipantVotes).toHaveBeenCalledWith('occ-1', 'p-fam-1')
    );

    expect(screen.getAllByText(/Grandma's Birthday · Sat, Dec 19/).length).toBeGreaterThanOrEqual(
      1
    );
    expect(screen.queryByRole('heading', { name: 'Help pick the menu' })).toBeNull();
    expect(screen.getByTestId('hosting-vote-counter')).toHaveTextContent('1 of 2');
    expect(screen.queryByText(/Voting as/i)).toBeNull();
    expect(screen.queryByText(/Ready in/i)).toBeNull();

    fireEvent.click(screen.getByTestId('hosting-vote-like'));
    await waitFor(() =>
      expect(mocks.castHouseholdVote).toHaveBeenCalledWith(
        'occ-1',
        expect.objectContaining({ participantId: 'p-fam-1', recipeId: 'r-1', vote: 'like' })
      )
    );

    expect(screen.getByTestId('hosting-vote-counter')).toHaveTextContent('2 of 2');
    fireEvent.click(screen.getByTestId('hosting-vote-pass'));
    await waitFor(() =>
      expect(mocks.castHouseholdVote).toHaveBeenCalledWith(
        'occ-1',
        expect.objectContaining({ participantId: 'p-fam-1', recipeId: 'r-2', vote: 'pass' })
      )
    );

    // Review screen with View ingredients / Hide ingredients and Done back to Overview
    await waitFor(() => expect(screen.getByText('Homemade Lasagna')).toBeInTheDocument());
    expect(screen.getByText('Roast Chicken')).toBeInTheDocument();

    const toggleIng = screen.getAllByRole('button', { name: /View ingredients/i })[0]!;
    fireEvent.click(toggleIng);
    expect(screen.getByText('Lasagna noodles')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hide ingredients/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onUpdated).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("shows Who's voting? picker when no active household member is selected and multiple unvoted members exist", async () => {
    mocks.selectedFamilyMemberId = null;
    mocks.getHouseholdParticipantVotes.mockResolvedValue({ participantId: 'p-fam-2', votes: {} });

    render(<HostingFamilyVoteSheet isOpen overview={baseOverview} onClose={vi.fn()} />);

    expect(screen.getByRole('heading', { name: "Who's voting?" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alex' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Maya' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Grandma' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Maya' }));
    await waitFor(() =>
      expect(mocks.getHouseholdParticipantVotes).toHaveBeenCalledWith('occ-1', 'p-fam-2')
    );
    expect(screen.getByTestId('hosting-vote-counter')).toHaveTextContent('1 of 2');
  });

  it('auto-picks the sole remaining unvoted household member when no active member is selected', async () => {
    mocks.selectedFamilyMemberId = null;
    mocks.getHouseholdParticipantVotes.mockResolvedValue({ participantId: 'p-fam-2', votes: {} });
    const oneLeftOverview: HostingOverviewDto = {
      ...baseOverview,
      participants: [
        { ...(baseOverview.participants ?? [])[0]!, status: 'voted' },
        (baseOverview.participants ?? [])[1]!,
        (baseOverview.participants ?? [])[2]!,
      ],
    };

    render(<HostingFamilyVoteSheet isOpen overview={oneLeftOverview} onClose={vi.fn()} />);

    await waitFor(() =>
      expect(mocks.getHouseholdParticipantVotes).toHaveBeenCalledWith('occ-1', 'p-fam-2')
    );
    expect(screen.queryByRole('heading', { name: "Who's voting?" })).toBeNull();
    expect(screen.getByTestId('hosting-vote-counter')).toHaveTextContent('1 of 2');
  });

  it('renders as a full-viewport screen with sticky header and sticky bottom Done footer in review', async () => {
    const onClose = vi.fn();
    mocks.getHouseholdParticipantVotes.mockResolvedValue({
      participantId: 'p-fam-1',
      votes: { 'r-1': 'like', 'r-2': 'pass' },
    });

    render(<HostingFamilyVoteSheet isOpen overview={baseOverview} onClose={onClose} />);

    const panel = await screen.findByTestId('hosting-family-vote-sheet');
    expect(panel).toHaveAttribute('role', 'dialog');
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(panel.className).toContain('fixed');
    expect(panel.className).toContain('inset-0');
    expect(panel.className).toContain('h-dvh');
    expect(panel.className).toContain('w-full');
    expect(screen.queryByTestId('hosting-family-vote-backdrop')).toBeNull();

    const header = screen.getByTestId('hosting-family-vote-header');
    expect(header.className).toContain('sticky');
    expect(header.className).toContain('top-0');

    const footer = await screen.findByTestId('hosting-family-vote-footer');
    expect(footer.className).toContain('sticky');
    expect(footer.className).toContain('bottom-0');
    expect(footer).toContainElement(screen.getByTestId('hosting-family-vote-done'));

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('hosting-family-vote-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
