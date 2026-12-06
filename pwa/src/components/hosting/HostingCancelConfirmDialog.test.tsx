import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateOnly } from '@microsoft/kiota-abstractions';

const mocks = vi.hoisted(() => ({
  cancelHostingOccasion: vi.fn(),
  weekSync: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    cancelHostingOccasion: mocks.cancelHostingOccasion,
  };
});

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({ sync: mocks.weekSync }),
  },
}));

import { setLocale } from '@/locales';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import { HostingCancelConfirmDialog } from './HostingCancelConfirmDialog';

const openOverview: HostingOverviewDto = {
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
      heroUrl: '/lasagna.jpg',
      ingredientLines: [],
      voteCount: 1,
    },
  ],
  tally: [{ recipeId: 'r-1', title: 'Homemade Lasagna', likes: 1, passes: 0 }],
  myVotes: {},
  participants: [],
  headcount: 4,
  portions: 4,
};

const chosenOverview: HostingOverviewDto = {
  ...openOverview,
  status: 'chosen',
  chosenRecipeId: 'r-1',
  version: 3,
};

describe('HostingCancelConfirmDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
  });

  it('supports top-right Close button, Escape dismiss, and backdrop dismiss', () => {
    const onClose = vi.fn();
    render(
      <HostingCancelConfirmDialog
        isOpen
        overview={openOverview}
        onClose={onClose}
        onCancelled={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('hosting-cancel-close'));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByTestId('hosting-cancel-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('renders Open cancellation copy and submits expectedStatus: open', async () => {
    mocks.cancelHostingOccasion.mockResolvedValue({ ...openOverview, status: 'cancelled' });
    const onCancelled = vi.fn();

    render(
      <HostingCancelConfirmDialog
        isOpen
        overview={openOverview}
        onClose={vi.fn()}
        onCancelled={onCancelled}
      />
    );

    expect(screen.getByRole('heading', { name: "Cancel Grandma's Birthday?" })).toBeInTheDocument();
    expect(
      screen.getByText('Your household recipes and weekly votes stay safe.')
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel hosting' }));
    await waitFor(() =>
      expect(mocks.cancelHostingOccasion).toHaveBeenCalledWith(
        'occ-1',
        expect.objectContaining({ expectedStatus: 'open' })
      )
    );
    expect(onCancelled).toHaveBeenCalled();
  });

  it('renders Chosen disposition options (keep vs clear) and chosen dish card', async () => {
    mocks.cancelHostingOccasion.mockResolvedValue({ ...chosenOverview, status: 'cancelled' });
    const onCancelled = vi.fn();

    render(
      <HostingCancelConfirmDialog
        isOpen
        overview={chosenOverview}
        onClose={vi.fn()}
        onCancelled={onCancelled}
      />
    );

    expect(screen.getByText("Menu's in!")).toBeInTheDocument();
    expect(screen.getByText('Homemade Lasagna')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel hosting, keep dish' }));
    await waitFor(() =>
      expect(mocks.cancelHostingOccasion).toHaveBeenCalledWith(
        'occ-1',
        expect.objectContaining({ expectedStatus: 'chosen', dishDisposition: 'keep' })
      )
    );

    mocks.cancelHostingOccasion.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel & clear day' }));
    await waitFor(() =>
      expect(mocks.cancelHostingOccasion).toHaveBeenCalledWith(
        'occ-1',
        expect.objectContaining({ expectedStatus: 'chosen', dishDisposition: 'clear' })
      )
    );
  });

  it('renders multi-dish summary and Cancel hosting, keep meal ({{count}} dishes) in EN and FR when Chosen menu has multiple dishes', () => {
    mocks.cancelHostingOccasion.mockResolvedValue({ ...chosenOverview, status: 'cancelled' });
    const dishes = [
      {
        role: 'main' as const,
        recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '/lasagna.jpg' },
      },
      { role: 'side' as const, recipe: { id: 'r-2', name: 'Caesar Salad', image: '' } },
      { role: 'dessert' as const, recipe: { id: 'r-3', name: 'Tiramisu', image: '' } },
    ];

    const { rerender } = render(
      <HostingCancelConfirmDialog
        isOpen
        overview={chosenOverview}
        dishes={dishes}
        onClose={vi.fn()}
        onCancelled={vi.fn()}
      />
    );

    expect(screen.getByText('Homemade Lasagna + 2 dishes')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-cancel-keep-dish')).toHaveTextContent(
      'Cancel hosting, keep meal (3 dishes)'
    );

    setLocale('fr');
    rerender(
      <HostingCancelConfirmDialog
        isOpen
        overview={chosenOverview}
        dishes={dishes}
        onClose={vi.fn()}
        onCancelled={vi.fn()}
      />
    );

    expect(screen.getByText('Homemade Lasagna + 2 plats')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-cancel-keep-dish')).toHaveTextContent(
      'Annuler la réception, garder le repas (3 plats)'
    );
  });

  it('shows inline error with retry when cancel fails', async () => {
    mocks.cancelHostingOccasion
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ ...openOverview, status: 'cancelled' });
    const onCancelled = vi.fn();

    render(
      <HostingCancelConfirmDialog
        isOpen
        overview={openOverview}
        onClose={vi.fn()}
        onCancelled={onCancelled}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel hosting' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onCancelled).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onCancelled).toHaveBeenCalledTimes(1));
  });
});
