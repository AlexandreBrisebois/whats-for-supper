import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HostingPassThePhone } from './HostingPassThePhone';
import {
  GuestPlusOneThrottledError,
  HostingGuestApiError,
  type HostingGuestOtherGuest,
  type HostingHandoffGrant,
} from '@/lib/api/hosting-guest';

const OTHER_GUESTS: HostingGuestOtherGuest[] = [
  { participantId: 'p-grandpa', name: 'Grandpa', voted: false },
  { participantId: 'p-aunt-may', name: 'Aunt May', voted: false },
  { participantId: 'p-uncle-sam', name: 'Uncle Sam', voted: true },
];

function makeGrant(overrides: Partial<HostingHandoffGrant> = {}): HostingHandoffGrant {
  return {
    grant: 'h_grant_token',
    expiresAtUtc: '2026-12-19T18:30:00Z',
    targetParticipantId: 'p-grandpa',
    targetName: 'Grandpa',
    hasDietaryRestrictions: false,
    unvotedRecipeIds: ['11111111-1111-4111-8111-111111111111'],
    ...overrides,
  };
}

describe('HostingPassThePhone', () => {
  it('renders external guests only, keeps Voted guests inert/disabled, and opens curtain with dietary field only when hasDietaryRestrictions is false', async () => {
    const onRequestHandoff = vi
      .fn()
      .mockResolvedValue(makeGrant({ hasDietaryRestrictions: false }));
    const onConfirmTurn = vi.fn();

    render(
      <HostingPassThePhone
        ownerName="Grandma"
        otherGuests={OTHER_GUESTS}
        locale="en"
        onBack={vi.fn()}
        onRequestHandoff={onRequestHandoff}
        onCreatePlusOne={vi.fn()}
        onConfirmTurn={onConfirmTurn}
      />
    );

    expect(screen.getByRole('heading', { name: "Who's voting next?" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Grandpa/i })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Aunt May/i })).toBeEnabled();

    const uncleSamRow = screen.getByTestId('hosting-pass-guest-p-uncle-sam');
    expect(uncleSamRow).toBeDisabled();
    expect(uncleSamRow).toHaveTextContent('Uncle Sam');
    expect(uncleSamRow).toHaveTextContent('Voted ✓');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Grandpa/i }));
    });

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('heading', { name: 'Hand the phone to Grandpa' })).toBeInTheDocument();
    expect(screen.getByLabelText('Any dietary restrictions?')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Any dietary restrictions?'), {
      target: { value: 'no shellfish' },
    });
    fireEvent.click(screen.getByRole('button', { name: "Let's go, Grandpa!" }));

    expect(onConfirmTurn).toHaveBeenCalledWith(
      expect.objectContaining({ targetName: 'Grandpa' }),
      'no shellfish'
    );
  });

  it('omits dietary restrictions field on curtain when grant.hasDietaryRestrictions is true', async () => {
    const onRequestHandoff = vi.fn().mockResolvedValue(
      makeGrant({
        targetParticipantId: 'p-aunt-may',
        targetName: 'Aunt May',
        hasDietaryRestrictions: true,
      })
    );

    render(
      <HostingPassThePhone
        ownerName="Grandma"
        otherGuests={OTHER_GUESTS}
        locale="en"
        onBack={vi.fn()}
        onRequestHandoff={onRequestHandoff}
        onCreatePlusOne={vi.fn()}
        onConfirmTurn={vi.fn()}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Aunt May/i }));
    });

    expect(screen.getByRole('heading', { name: 'Hand the phone to Aunt May' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Any dietary restrictions?')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Let's go, Aunt May!" })).toBeInTheDocument();
  });

  it('shows handoff failure copy with Try again on curtain and closes on Escape', async () => {
    const onRequestHandoff = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(makeGrant());

    render(
      <HostingPassThePhone
        ownerName="Grandma"
        otherGuests={OTHER_GUESTS}
        locale="en"
        onBack={vi.fn()}
        onRequestHandoff={onRequestHandoff}
        onCreatePlusOne={vi.fn()}
        onConfirmTurn={vi.fn()}
      />
    );

    const grandpaBtn = screen.getByRole('button', { name: /Grandpa/i });
    await act(async () => {
      fireEvent.click(grandpaBtn);
    });

    expect(screen.getByText("Couldn't switch to Grandpa just now.")).toBeInTheDocument();
    expect(screen.getByText('Grandma is still selected.')).toBeInTheDocument();
    const tryAgainBtn = screen.getByRole('button', { name: 'Try again' });
    expect(tryAgainBtn).toBeInTheDocument();

    // Escape closes curtain and restores focus
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Reopen and retry
    await act(async () => {
      fireEvent.click(grandpaBtn);
    });
    expect(screen.getByRole('button', { name: "Let's go, Grandpa!" })).toBeInTheDocument();
  });

  it('traps Tab focus inside the curtain modal', async () => {
    const onRequestHandoff = vi.fn().mockResolvedValue(makeGrant({ hasDietaryRestrictions: true }));

    render(
      <HostingPassThePhone
        ownerName="Grandma"
        otherGuests={OTHER_GUESTS}
        locale="en"
        onBack={vi.fn()}
        onRequestHandoff={onRequestHandoff}
        onCreatePlusOne={vi.fn()}
        onConfirmTurn={vi.fn()}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Grandpa/i }));
    });

    const dialog = screen.getByRole('dialog');
    const confirmBtn = screen.getByRole('button', { name: "Let's go, Grandpa!" });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });

    cancelBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(confirmBtn);

    confirmBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancelBtn);
  });

  it('validates plus-one name rule, rejects duplicate names, handles 429 throttle, and never renders a plus-one share link', async () => {
    const onCreatePlusOne = vi
      .fn()
      .mockRejectedValueOnce(new GuestPlusOneThrottledError('Too many requests', null, 30))
      .mockRejectedValueOnce(
        new HostingGuestApiError('Alex is already on the list', 409, 'DUPLICATE_GUEST_NAME')
      )
      .mockResolvedValueOnce(
        makeGrant({
          targetParticipantId: 'p-cousin-alex',
          targetName: 'Cousin Alex',
          hasDietaryRestrictions: true,
        })
      );

    render(
      <HostingPassThePhone
        ownerName="Grandma"
        otherGuests={OTHER_GUESTS}
        locale="en"
        onBack={vi.fn()}
        onRequestHandoff={vi.fn()}
        onCreatePlusOne={onCreatePlusOne}
        onConfirmTurn={vi.fn()}
      />
    );

    const nameInput = screen.getByLabelText('Add a plus-one');

    // Blank name rejected
    fireEvent.click(screen.getByRole('button', { name: /Add & pass phone/i }));
    expect(screen.getByText('Enter a name (1-60 characters)')).toBeInTheDocument();
    expect(onCreatePlusOne).not.toHaveBeenCalled();

    // Case-insensitive duplicate rejected client-side
    fireEvent.change(nameInput, { target: { value: 'grandpa' } });
    fireEvent.click(screen.getByRole('button', { name: /Add & pass phone/i }));
    expect(screen.getByText('Grandpa is already on the list')).toBeInTheDocument();
    expect(onCreatePlusOne).not.toHaveBeenCalled();

    // 429 throttle shows Slow down — try again in a moment and creates no curtain
    fireEvent.change(nameInput, { target: { value: 'Cousin Alex' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add & pass phone to Cousin Alex' }));
    });
    expect(screen.getByText('Slow down — try again in a moment')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Server 409 duplicate (e.g. household member) shows error
    fireEvent.change(nameInput, { target: { value: 'Alex' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add & pass phone to Alex' }));
    });
    expect(screen.getByText('Alex is already on the list')).toBeInTheDocument();

    // Valid plus-one succeeds -> opens curtain without showing any share link
    fireEvent.change(nameInput, { target: { value: 'Cousin Alex' } });
    fireEvent.change(screen.getByLabelText('Any dietary restrictions? (optional)'), {
      target: { value: 'no dairy' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add & pass phone to Cousin Alex' }));
    });

    expect(
      screen.getByRole('heading', { name: 'Hand the phone to Cousin Alex' })
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('/hosting/t_');
    expect(screen.queryByLabelText('Any dietary restrictions?')).not.toBeInTheDocument();
  });

  it('renders French chooser and curtain copy cleanly', async () => {
    const onRequestHandoff = vi.fn().mockResolvedValue(makeGrant({ hasDietaryRestrictions: true }));

    render(
      <HostingPassThePhone
        ownerName="Grandma"
        otherGuests={OTHER_GUESTS}
        locale="fr"
        onBack={vi.fn()}
        onRequestHandoff={onRequestHandoff}
        onCreatePlusOne={vi.fn()}
        onConfirmTurn={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Qui vote ensuite ?' })).toBeInTheDocument();
    expect(screen.getByTestId('hosting-pass-guest-p-uncle-sam')).toHaveTextContent('A voté ✓');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Grandpa/i }));
    });

    expect(
      screen.getByRole('heading', { name: 'Passez le téléphone à Grandpa' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "C'est parti, Grandpa !" })).toBeInTheDocument();
  });
});
