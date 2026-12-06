import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getPastHostingGuests: vi.fn(),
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
    getPastHostingGuests: mocks.getPastHostingGuests,
  };
});

import { setLocale } from '@/locales';
import { HostingPastGuestsSheet } from './HostingPastGuestsSheet';

describe('HostingPastGuestsSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
  });

  it('shows No past hosting yet when household has no past hosting', async () => {
    mocks.getPastHostingGuests.mockResolvedValue({ occasions: [] });

    render(
      <HostingPastGuestsSheet
        isOpen
        excludeOccasionId="occ-current"
        existingNames={['Alex']}
        onClose={vi.fn()}
        onConfirm={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(mocks.getPastHostingGuests).toHaveBeenCalledWith({
        q: '',
        excludeOccasionId: 'occ-current',
      });
    });
    expect(screen.getByText('No past hosting yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /forget|delete/i })).toBeNull();
  });

  it('searches by title, omits already-present guests, lets host untick, and confirms selection', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    mocks.getPastHostingGuests.mockResolvedValue({
      occasions: [
        {
          occasionId: 'past-1',
          title: 'Christmas Eve',
          supperDate: '2025-12-24',
          guestCount: 3,
          guests: [
            { name: 'Alex', dietaryRestrictions: null },
            { name: 'Grandma', dietaryRestrictions: 'no peanuts' },
            { name: 'Uncle Sam', dietaryRestrictions: 'gluten-free' },
          ],
        },
        {
          occasionId: 'past-2',
          title: 'Canada Day BBQ',
          supperDate: '2025-07-01',
          guestCount: 1,
          guests: [{ name: 'Aunt May', dietaryRestrictions: null }],
        },
      ],
    });

    render(
      <HostingPastGuestsSheet
        isOpen
        excludeOccasionId="occ-current"
        existingNames={['alex']}
        onClose={vi.fn()}
        onConfirm={onConfirm}
      />
    );

    await waitFor(() => expect(screen.getByText('Christmas Eve')).toBeInTheDocument());
    expect(screen.getByText(/3 guests/)).toBeInTheDocument();
    expect(screen.getByText(/1 guest$/)).toBeInTheDocument();

    // Search filters via API
    fireEvent.change(screen.getByPlaceholderText('Search past hosting'), {
      target: { value: 'Christmas' },
    });
    await waitFor(() => {
      expect(mocks.getPastHostingGuests).toHaveBeenCalledWith({
        q: 'Christmas',
        excludeOccasionId: 'occ-current',
      });
    });

    // Tap row -> opens grouped checkbox list directly
    fireEvent.click(screen.getByText('Christmas Eve'));
    expect(screen.queryByText('Alex')).toBeNull();
    expect(screen.getByText('Grandma')).toBeInTheDocument();
    expect(screen.getByText('no peanuts')).toBeInTheDocument();
    expect(screen.getByText('Uncle Sam')).toBeInTheDocument();
    expect(screen.getByText('gluten-free')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /forget|delete/i })).toBeNull();

    // Both ticked by default
    const grandmaBox = screen.getByRole('checkbox', { name: /Grandma/i });
    const samBox = screen.getByRole('checkbox', { name: /Uncle Sam/i });
    expect(grandmaBox).toHaveAttribute('aria-checked', 'true');
    expect(samBox).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: 'Add 2 guests' })).toBeEnabled();

    // Untick Uncle Sam
    fireEvent.click(samBox);
    expect(samBox).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 guest' }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(
        [{ name: 'Grandma', dietaryRestrictions: 'no peanuts' }],
        'Christmas Eve'
      );
    });
  });
});
