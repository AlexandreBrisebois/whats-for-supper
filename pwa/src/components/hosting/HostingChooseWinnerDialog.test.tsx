import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateOnly } from '@microsoft/kiota-abstractions';

const mocks = vi.hoisted(() => ({
  chooseHostingWinner: vi.fn(),
  weekSync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    chooseHostingWinner: mocks.chooseHostingWinner,
  };
});

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({ sync: mocks.weekSync }),
  },
}));

import { setLocale } from '@/locales';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import { HostingChooseWinnerDialog } from './HostingChooseWinnerDialog';

const baseOverview: HostingOverviewDto = {
  id: 'occ-1',
  status: 'open',
  version: 2,
  title: "Grandma's Birthday",
  supperDate: DateOnly.parse('2026-12-19')!,
  canShare: true,
  shortlist: [
    {
      recipeId: 'r-1',
      title: 'Homemade Lasagna',
      heroUrl: '/api/recipes/r-1/hero',
      ingredientLines: [],
      voteCount: 2,
    },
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
  myVotes: {},
  participants: [
    {
      id: 'p-1',
      kind: 'household',
      familyMemberId: 'fam-1',
      displayName: 'Alex',
      status: 'voted',
      included: true,
    },
    {
      id: 'p-2',
      kind: 'guest',
      familyMemberId: null,
      displayName: 'Grandma',
      status: 'notYet',
      included: true,
    },
    {
      id: 'p-3',
      kind: 'guest',
      familyMemberId: null,
      displayName: 'Uncle Bob',
      status: 'opened',
      included: true,
    },
  ],
  headcount: 3,
  portions: 3,
};

describe('HostingChooseWinnerDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
  });

  it('shows confirmation with dish, occasion, unvoted count > 0, and closes unchanged on Not yet', () => {
    const onClose = vi.fn();
    render(
      <HostingChooseWinnerDialog
        isOpen
        overview={baseOverview}
        dish={{ recipeId: 'r-1', title: 'Homemade Lasagna', heroUrl: '/api/recipes/r-1/hero' }}
        onClose={onClose}
        onSuccess={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Set the menu?' })).toBeInTheDocument();
    expect(screen.getByText('Homemade Lasagna')).toBeInTheDocument();
    expect(screen.getByText(/Grandma's Birthday/)).toBeInTheDocument();
    expect(screen.getByText("2 haven't voted yet")).toBeInTheDocument();
    expect(screen.getByText('Voting closes; guests will see the menu.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(mocks.chooseHostingWinner).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('omits unvoted warning when everyone has voted, then shows Menu is in card with Done only on confirm', async () => {
    const allVotedOverview: HostingOverviewDto = {
      ...baseOverview,
      participants: (baseOverview.participants ?? []).map((p) => ({ ...p, status: 'voted' })),
    };
    const chosenOverview: HostingOverviewDto = {
      ...allVotedOverview,
      status: 'chosen',
      chosenRecipeId: 'r-1',
      version: 3,
    };
    mocks.chooseHostingWinner.mockResolvedValue(chosenOverview);
    const onSuccess = vi.fn();

    render(
      <HostingChooseWinnerDialog
        isOpen
        overview={allVotedOverview}
        dish={{ recipeId: 'r-1', title: 'Homemade Lasagna', heroUrl: '/api/recipes/r-1/hero' }}
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />
    );

    expect(screen.queryByText(/haven't voted yet/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Set the menu' }));
    await waitFor(() =>
      expect(mocks.chooseHostingWinner).toHaveBeenCalledWith(
        'occ-1',
        expect.objectContaining({ recipeId: 'r-1', expectedStatus: 'open' })
      )
    );

    expect(await screen.findByText("Menu's in!")).toBeInTheDocument();
    expect(screen.getByText(/Sat, Dec 19/)).toBeInTheDocument();
    expect(screen.getByText(/3 portions/)).toBeInTheDocument();
    expect(
      screen.getByText(/Adding sides or dessert\? Plan any recipe for Saturday from Recipes\./)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set the menu' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onSuccess).toHaveBeenCalledWith(chosenOverview);
  });

  it('handles 409 status collision by refreshing Overview and explaining what changed', async () => {
    mocks.chooseHostingWinner.mockRejectedValue({
      responseStatusCode: 409,
      body: { currentStatus: 'cancelled', occasionTitle: "Grandma's Birthday" },
    });
    const onConflictRefresh = vi.fn().mockResolvedValue(undefined);
    const onSuccess = vi.fn();

    render(
      <HostingChooseWinnerDialog
        isOpen
        overview={baseOverview}
        dish={{ recipeId: 'r-1', title: 'Homemade Lasagna' }}
        onClose={vi.fn()}
        onSuccess={onSuccess}
        onConflictRefresh={onConflictRefresh}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set the menu' }));
    await waitFor(() => expect(onConflictRefresh).toHaveBeenCalled());
    expect(onSuccess).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(/cancelled/i);
  });
});
