import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getHostingSetupDefaults: vi.fn(),
  createHostingOccasion: vi.fn(),
  getHostingOverview: vi.fn(),
  patchHostingOccasion: vi.fn(),
  addHostingParticipant: vi.fn(),
  removeHostingParticipant: vi.fn(),
  removeHostingCandidate: vi.fn(),
  updateParticipantDietaryRestrictions: vi.fn(),
  getPastHostingGuests: vi.fn(),
  push: vi.fn(),
  weekSync: vi.fn().mockResolvedValue(undefined),
  weekInit: vi.fn().mockResolvedValue(undefined),
  resolveOccupiedSlot: vi.fn().mockResolvedValue(undefined),
  removeRecipeFromDay: vi.fn().mockResolvedValue(undefined),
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
    getHostingSetupDefaults: mocks.getHostingSetupDefaults,
    createHostingOccasion: mocks.createHostingOccasion,
    getHostingOverview: mocks.getHostingOverview,
    patchHostingOccasion: mocks.patchHostingOccasion,
    addHostingParticipant: mocks.addHostingParticipant,
    removeHostingParticipant: mocks.removeHostingParticipant,
    removeHostingCandidate: mocks.removeHostingCandidate,
    updateParticipantDietaryRestrictions: mocks.updateParticipantDietaryRestrictions,
    getPastHostingGuests: mocks.getPastHostingGuests,
  };
});

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({
      sync: mocks.weekSync,
      init: mocks.weekInit,
      calendar: { referenceWeekStartDate: '2026-12-14' },
    }),
  },
}));

vi.mock('@/lib/planner/slotAssignment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/planner/slotAssignment')>();
  return {
    ...actual,
    resolveOccupiedSlot: mocks.resolveOccupiedSlot,
  };
});

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    removeRecipeFromDay: mocks.removeRecipeFromDay,
  };
});

import { setLocale } from '@/locales';
import { HostingSetupSheet } from './HostingSetupSheet';

describe('HostingSetupSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    mocks.getHostingSetupDefaults.mockResolvedValue({
      members: [
        {
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
        {
          familyMemberId: 'fam-2',
          displayName: 'Maya',
          dietaryRestrictions: 'no dairy',
          dietaryRestrictionsFrom: 'Christmas Eve',
        },
      ],
    });
  });

  it('loads setup defaults and keeps guest rows free of invite, copy, or share actions', async () => {
    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(mocks.getHostingSetupDefaults).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('Alex')).toBeInTheDocument();
    expect(screen.getByText('Maya')).toBeInTheDocument();

    const guestInput = screen.getByPlaceholderText('Guest name');
    fireEvent.change(guestInput, { target: { value: 'Grandma' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    fireEvent.change(guestInput, { target: { value: 'Grandpa' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    expect(screen.getByText('Grandma')).toBeInTheDocument();
    expect(screen.getByText('Grandpa')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Remove Grandma/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Remove Grandpa/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /invite/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /share/i })).toBeNull();
  });

  it('validates guest names for length (1-60) and case-insensitive duplicates', async () => {
    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());

    const guestInput = screen.getByPlaceholderText('Guest name');
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(screen.getByText('Enter a name (1-60 characters)')).toBeInTheDocument();

    fireEvent.change(guestInput, { target: { value: 'a'.repeat(61) } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(screen.getByText('Enter a name (1-60 characters)')).toBeInTheDocument();

    fireEvent.change(guestInput, { target: { value: 'Grandma' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    fireEvent.change(guestInput, { target: { value: 'grandma' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    expect(screen.getByText('Grandma is already on the list')).toBeInTheDocument();
  });

  it('rejects trimmed title over 80 Unicode scalar chars and defaults blank name on Save', async () => {
    const onSaved = vi.fn();
    mocks.createHostingOccasion.mockResolvedValue({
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
      headcount: 2,
      portions: 2,
    });

    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );
    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());

    const nameInput = screen.getByLabelText('Name');
    fireEvent.change(nameInput, { target: { value: 'x'.repeat(81) } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

    expect(screen.getByText('Keep the name under 80 characters')).toBeInTheDocument();
    expect(mocks.createHostingOccasion).not.toHaveBeenCalled();

    // 80 emoji (astral code points) must be accepted as 80 scalars!
    fireEvent.change(nameInput, { target: { value: '🍲'.repeat(80) } });
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

    await waitFor(() => {
      expect(mocks.createHostingOccasion).toHaveBeenCalledWith(
        expect.objectContaining({
          supperDate: '2026-12-19',
          title: null,
        }),
        '2026-12-14'
      );
    });
    expect(mocks.weekSync).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'occ-1' }));
  });

  it('saves entered fields first on + Add a dish (even with blank name) then navigates to Recipes addDish mode', async () => {
    mocks.createHostingOccasion.mockResolvedValue({
      id: 'occ-2',
      status: 'open',
      version: 1,
      title: "We're hosting",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 3,
      portions: 3,
    });

    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={1}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());

    fireEvent.change(screen.getByPlaceholderText('Guest name'), { target: { value: 'Grandma' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    fireEvent.click(screen.getByTestId('hosting-setup-add-dish'));

    await waitFor(() => {
      expect(mocks.createHostingOccasion).toHaveBeenCalledWith(
        expect.objectContaining({
          supperDate: '2026-12-19',
          title: null,
          guests: [{ name: 'Grandma', dietaryRestrictions: null }],
        }),
        '2026-12-14'
      );
    });
    expect(mocks.push).toHaveBeenCalledWith(
      '/recipes?hostingOccasion=occ-2&intent=addDish&returnTo=setup&weekOffset=1&referenceWeekStartDate=2026-12-14'
    );
  });

  it('reopens with existing occasionId showing saved fields and dishes', async () => {
    mocks.getHostingOverview.mockResolvedValue({
      id: 'occ-3',
      status: 'open',
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [
        {
          recipeId: 'rec-1',
          title: 'Homemade Lasagna',
          heroUrl: '/api/recipes/rec-1/hero',
          ingredientLines: [],
          voteCount: 0,
        },
      ],
      tally: [],
      myVotes: {},
      participants: [
        {
          id: 'p-1',
          kind: 'household',
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          status: 'notYet',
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
      ],
      headcount: 2,
      portions: 2,
    });

    render(
      <HostingSetupSheet
        isOpen
        occasionId="occ-3"
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue("Grandma's Birthday")).toBeInTheDocument();
    });
    expect(screen.getByText('Homemade Lasagna')).toBeInTheDocument();
    expect(screen.getByText('Menu ideas (1)')).toBeInTheDocument();
    expect(screen.getByText('Grandma')).toBeInTheDocument();
  });

  it('renders HostingDietaryRestrictionsField with From <Title> badge for prefilled members and submits edits on creation', async () => {
    mocks.createHostingOccasion.mockResolvedValue({
      id: 'occ-dietary',
      status: 'open',
      version: 1,
      title: "We're hosting",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 3,
      portions: 3,
    });

    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());

    const mayaField = screen.getByTestId('hosting-dietary-member-fam-2');
    expect(mayaField).toHaveValue('no dairy');
    expect(screen.getByTestId('hosting-dietary-member-fam-2-from')).toHaveTextContent(
      'From Christmas Eve'
    );

    // Empty member dietary input is collapsed behind an inline trigger until tapped
    expect(screen.queryByTestId('hosting-dietary-member-fam-1')).toBeNull();
    fireEvent.click(screen.getByTestId('hosting-dietary-toggle-member-fam-1'));
    const alexField = screen.getByTestId('hosting-dietary-member-fam-1');
    fireEvent.change(alexField, { target: { value: 'vegetarian' } });

    fireEvent.change(screen.getByPlaceholderText('Guest name'), { target: { value: 'Grandma' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));

    // Newly added guest dietary input is collapsed until tapped
    expect(screen.queryByTestId(/^hosting-dietary-guest-/)).toBeNull();
    fireEvent.click(screen.getByTestId(/^hosting-dietary-toggle-guest-/));
    const grandmaDietary = screen.getByTestId(/^hosting-dietary-guest-/);
    fireEvent.change(grandmaDietary, { target: { value: 'no peanuts' } });

    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }));

    await waitFor(() => {
      expect(mocks.createHostingOccasion).toHaveBeenCalledWith(
        expect.objectContaining({
          guests: [{ name: 'Grandma', dietaryRestrictions: 'no peanuts' }],
          memberDietaryRestrictions: expect.arrayContaining([
            { familyMemberId: 'fam-1', dietaryRestrictions: 'vegetarian' },
            { familyMemberId: 'fam-2', dietaryRestrictions: 'no dairy' },
          ]),
        }),
        '2026-12-14'
      );
    });
  });

  it('edits existing Open occasion: toggles members, updates title, adds/removes guests (with 409 error), and saves dietary restrictions', async () => {
    const baseOpenOverview = {
      id: 'occ-edit',
      status: 'open' as const,
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [
        {
          id: 'p-fam-1',
          kind: 'household' as const,
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
        {
          id: 'p-guest-1',
          kind: 'guest' as const,
          familyMemberId: null,
          displayName: 'Grandma',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: 'no peanuts',
          dietaryRestrictionsFrom: null,
        },
      ],
      headcount: 2,
      portions: 2,
    };

    mocks.getHostingOverview.mockResolvedValue(baseOpenOverview);
    mocks.patchHostingOccasion.mockResolvedValue({
      ...baseOpenOverview,
      version: 3,
      title: 'Sunday Feast',
    });
    mocks.addHostingParticipant.mockResolvedValue({
      ...baseOpenOverview,
      version: 4,
      participants: [
        ...baseOpenOverview.participants,
        {
          id: 'p-guest-2',
          kind: 'guest' as const,
          familyMemberId: null,
          displayName: 'Grandpa',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
      ],
      headcount: 3,
      portions: 3,
    });
    mocks.removeHostingParticipant.mockResolvedValue({
      ...baseOpenOverview,
      version: 5,
      participants: [baseOpenOverview.participants[0]!],
      headcount: 1,
      portions: 1,
    });
    mocks.updateParticipantDietaryRestrictions.mockResolvedValue({
      ...baseOpenOverview,
      version: 6,
    });

    const onSaved = vi.fn();
    render(
      <HostingSetupSheet
        isOpen
        occasionId="occ-edit"
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue("Grandma's Birthday")).toBeInTheDocument());

    // Toggle family member out
    fireEvent.click(screen.getByTestId('hosting-setup-member-fam-1'));
    await waitFor(() => {
      expect(mocks.patchHostingOccasion).toHaveBeenCalledWith('occ-edit', {
        toggleFamilyMemberId: 'fam-1',
        included: false,
      });
    });

    // Update dietary note on guest
    const guestDietary = screen.getByTestId('hosting-dietary-guest-p-guest-1');
    fireEvent.change(guestDietary, { target: { value: 'gluten-free' } });
    fireEvent.blur(guestDietary);
    await waitFor(() => {
      expect(mocks.updateParticipantDietaryRestrictions).toHaveBeenCalledWith(
        'occ-edit',
        'p-guest-1',
        'gluten-free'
      );
    });

    // Server 409 duplicate error on add guest
    mocks.addHostingParticipant.mockRejectedValueOnce({
      responseStatusCode: 409,
      messageEscaped: 'Uncle Sam is already on the list',
    });
    fireEvent.change(screen.getByPlaceholderText('Guest name'), { target: { value: 'Uncle Sam' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    await waitFor(() => {
      expect(screen.getByText('Uncle Sam is already on the list')).toBeInTheDocument();
    });

    // Add valid guest
    fireEvent.change(screen.getByPlaceholderText('Guest name'), { target: { value: 'Grandpa' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/i }));
    await waitFor(() => {
      expect(mocks.addHostingParticipant).toHaveBeenCalledWith('occ-edit', {
        name: 'Grandpa',
        dietaryRestrictions: null,
      });
    });

    // Remove guest
    fireEvent.click(screen.getByRole('button', { name: 'Remove Grandma' }));
    await waitFor(() => {
      expect(mocks.removeHostingParticipant).toHaveBeenCalledWith('occ-edit', 'p-guest-1');
    });

    // Update title & Done
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Sunday Feast' } });
    fireEvent.click(screen.getByTestId('hosting-setup-done'));
    await waitFor(() => {
      expect(mocks.patchHostingOccasion).toHaveBeenCalledWith('occ-edit', {
        title: 'Sunday Feast',
      });
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it('requires vote-count confirmation when removing a dish with votes and deletes directly when voteCount is 0', async () => {
    const overviewWithDishes = {
      id: 'occ-dishes',
      status: 'open' as const,
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: true,
      shortlist: [
        {
          recipeId: 'rec-tart',
          title: 'Lemon Berry Tart',
          heroUrl: '/api/recipes/rec-tart/hero',
          ingredientLines: [],
          voteCount: 3,
        },
        {
          recipeId: 'rec-soup',
          title: 'Tomato Soup',
          heroUrl: '/api/recipes/rec-soup/hero',
          ingredientLines: [],
          voteCount: 1,
        },
        {
          recipeId: 'rec-salad',
          title: 'Caesar Salad',
          heroUrl: '/api/recipes/rec-salad/hero',
          ingredientLines: [],
          voteCount: 0,
        },
      ],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 2,
      portions: 2,
    };
    mocks.getHostingOverview.mockResolvedValue(overviewWithDishes);
    mocks.removeHostingCandidate.mockResolvedValue({
      ...overviewWithDishes,
      shortlist: overviewWithDishes.shortlist.slice(1),
    });

    render(
      <HostingSetupSheet
        isOpen
        occasionId="occ-dishes"
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByText('Lemon Berry Tart')).toBeInTheDocument());

    // Plural votes confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Remove Lemon Berry Tart' }));
    expect(screen.getByText('Remove Lemon Berry Tart?')).toBeInTheDocument();
    expect(screen.getByText('3 votes on it will be cleared.')).toBeInTheDocument();
    expect(mocks.removeHostingCandidate).not.toHaveBeenCalled();

    // Keep it cancels
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByText('Remove Lemon Berry Tart?')).toBeNull();

    // Singular vote confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tomato Soup' }));
    expect(screen.getByText('1 vote on it will be cleared.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove dish' }));
    await waitFor(() => {
      expect(mocks.removeHostingCandidate).toHaveBeenCalledWith('occ-dishes', 'rec-soup');
    });

    // Zero votes removes directly
    fireEvent.click(screen.getByRole('button', { name: 'Remove Caesar Salad' }));
    await waitFor(() => {
      expect(mocks.removeHostingCandidate).toHaveBeenCalledWith('occ-dishes', 'rec-salad');
    });
  });

  it('opens Bring back past guests and adds selected guests with remembered dietary restrictions', async () => {
    mocks.getPastHostingGuests.mockResolvedValue({
      occasions: [
        {
          occasionId: 'past-1',
          title: 'Christmas Eve',
          supperDate: '2025-12-24',
          guestCount: 2,
          guests: [
            { name: 'Grandma', dietaryRestrictions: 'no peanuts' },
            { name: 'Uncle Sam', dietaryRestrictions: null },
          ],
        },
      ],
    });

    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Bring back past guests/i }));
    await waitFor(() => expect(screen.getByText('Christmas Eve')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Christmas Eve'));
    expect(screen.getByText('Grandma')).toBeInTheDocument();
    expect(screen.getByText('no peanuts')).toBeInTheDocument();

    // Untick Uncle Sam
    fireEvent.click(screen.getByRole('checkbox', { name: /Uncle Sam/i }));
    fireEvent.click(screen.getByRole('button', { name: /Add 1 guest/i }));

    await waitFor(() => {
      expect(screen.queryByTestId('hosting-past-guests-sheet')).toBeNull();
    });
    expect(screen.getByText('Grandma')).toBeInTheDocument();
    expect(screen.queryByText('Uncle Sam')).toBeNull();
    const guestList = screen.getByTestId('hosting-setup-guest-list');
    const guestDietary = guestList.querySelector('input[type="text"]') as HTMLInputElement;
    expect(guestDietary).toHaveValue('no peanuts');
    const testId = guestDietary.getAttribute('data-testid');
    expect(screen.getByTestId(`${testId}-from`)).toHaveTextContent('From Christmas Eve');
  });

  it('adds recalled past guests via POST /participants when editing an existing occasion and validates dietary scalar length', async () => {
    const existingOverview = {
      id: 'occ-existing',
      status: 'open' as const,
      version: 1,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [
        {
          id: 'p-fam-1',
          kind: 'household' as const,
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
      ],
      headcount: 1,
      portions: 1,
    };
    mocks.getHostingOverview.mockResolvedValue(existingOverview);
    mocks.getPastHostingGuests.mockResolvedValue({
      occasions: [
        {
          occasionId: 'past-1',
          title: 'Christmas Eve',
          supperDate: '2025-12-24',
          guestCount: 2,
          guests: [
            { name: 'Alex', dietaryRestrictions: null },
            { name: 'Grandma', dietaryRestrictions: 'no peanuts' },
          ],
        },
      ],
    });
    mocks.addHostingParticipant.mockResolvedValue({
      ...existingOverview,
      version: 2,
      participants: [
        ...existingOverview.participants,
        {
          id: 'p-guest-new',
          kind: 'guest' as const,
          familyMemberId: null,
          displayName: 'Grandma',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: 'no peanuts',
          dietaryRestrictionsFrom: null,
        },
      ],
      headcount: 2,
      portions: 2,
    });

    render(
      <HostingSetupSheet
        isOpen
        occasionId="occ-existing"
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue("Grandma's Birthday")).toBeInTheDocument());

    // Rejects >200 dietary characters (after expanding empty dietary note trigger)
    expect(screen.queryByTestId('hosting-dietary-member-fam-1')).toBeNull();
    fireEvent.click(screen.getByTestId('hosting-dietary-toggle-member-fam-1'));
    const memberDietary = screen.getByTestId('hosting-dietary-member-fam-1');
    fireEvent.change(memberDietary, { target: { value: 'x'.repeat(201) } });
    expect(screen.getByText('Keep dietary restrictions under 200 characters')).toBeInTheDocument();
    fireEvent.change(memberDietary, { target: { value: '' } });

    // Open Bring back past guests -> Alex is omitted, Grandma is added via POST /participants
    fireEvent.click(screen.getByRole('button', { name: /Bring back past guests/i }));
    await waitFor(() => expect(screen.getByText('Christmas Eve')).toBeInTheDocument());
    expect(mocks.getPastHostingGuests).toHaveBeenCalledWith({
      q: '',
      excludeOccasionId: 'occ-existing',
    });
    fireEvent.click(screen.getByText('Christmas Eve'));
    expect(screen.queryByTestId('past-guest-checkbox-Alex')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Add 1 guest/i }));

    await waitFor(() => {
      expect(mocks.addHostingParticipant).toHaveBeenCalledWith('occ-existing', {
        name: 'Grandma',
        dietaryRestrictions: 'no peanuts',
      });
    });
  });

  it('allows editing title, family toggles, guests, dietary restrictions, and removing unchosen dishes in Chosen mode while protecting the chosen dish', async () => {
    const chosenOverview = {
      id: 'occ-chosen',
      status: 'chosen' as const,
      chosenRecipeId: 'r-1',
      version: 2,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: true,
      shortlist: [
        {
          recipeId: 'r-1',
          title: 'Homemade Lasagna',
          heroUrl: '/lasagna.jpg',
          ingredientLines: [],
          voteCount: 2,
        },
        {
          recipeId: 'r-2',
          title: 'Roast Chicken',
          heroUrl: '/chicken.jpg',
          ingredientLines: [],
          voteCount: 0,
        },
      ],
      tally: [],
      myVotes: {},
      participants: [
        {
          id: 'p-fam-1',
          kind: 'household' as const,
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          status: 'voted' as const,
          included: true,
          dietaryRestrictions: null,
        },
      ],
      headcount: 1,
      portions: 1,
    };
    mocks.getHostingOverview.mockResolvedValue(chosenOverview);
    mocks.removeHostingCandidate.mockResolvedValue({
      ...chosenOverview,
      shortlist: [chosenOverview.shortlist[0]!],
      version: 3,
    });
    mocks.patchHostingOccasion.mockResolvedValue({
      ...chosenOverview,
      shortlist: [chosenOverview.shortlist[0]!],
      title: "Grandma's 80th",
      version: 4,
    });
    const onSaved = vi.fn();

    render(
      <HostingSetupSheet
        isOpen
        occasionId="occ-chosen"
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );

    const titleInput = (await screen.findByLabelText('Name')) as HTMLInputElement;
    expect(titleInput).not.toHaveAttribute('readonly');
    expect(screen.getByTestId('hosting-setup-add-dish')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Remove Homemade Lasagna/i)).toBeNull();

    const removeUnchosenBtn = screen.getByLabelText(/Remove Roast Chicken/i);
    fireEvent.click(removeUnchosenBtn);
    await waitFor(() =>
      expect(mocks.removeHostingCandidate).toHaveBeenCalledWith('occ-chosen', 'r-2')
    );

    fireEvent.change(titleInput, { target: { value: "Grandma's 80th" } });
    fireEvent.click(screen.getByTestId('hosting-setup-done'));

    await waitFor(() =>
      expect(mocks.patchHostingOccasion).toHaveBeenCalledWith(
        'occ-chosen',
        expect.objectContaining({ title: "Grandma's 80th" })
      )
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it('renders as a full-viewport screen with sticky header and bottom save footer, and closes on Escape or header button', async () => {
    const onClose = vi.fn();
    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={onClose}
        onSaved={vi.fn()}
      />
    );

    const panel = await screen.findByTestId('hosting-setup-sheet');
    expect(panel).toHaveAttribute('role', 'dialog');
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(panel.className).toContain('fixed');
    expect(panel.className).toContain('inset-0');
    expect(panel.className).toContain('h-dvh');
    expect(panel.className).toContain('w-full');
    expect(screen.queryByTestId('hosting-setup-backdrop')).toBeNull();

    const header = screen.getByTestId('hosting-setup-header');
    expect(header.className).toContain('sticky');
    expect(header.className).toContain('top-0');

    const footer = screen.getByTestId('hosting-setup-footer');
    expect(footer.className).toContain('sticky');
    expect(footer.className).toContain('bottom-0');
    expect(footer).toContainElement(screen.getByTestId('hosting-setup-save'));

    await waitFor(() => {
      expect(screen.getByTestId('hosting-setup-name')).toBeVisible();
    });

    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    const closeBtn = screen.getByTestId('hosting-setup-close');
    expect(closeBtn).toHaveAccessibleName('Close');
    expect(header.lastElementChild?.lastElementChild).toBe(closeBtn);
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('requires a displaced-meal disposition on an occupied meal day and sends displaced atomically in createHostingOccasion', async () => {
    const onSaved = vi.fn();
    mocks.createHostingOccasion.mockResolvedValue({
      id: 'occ-displaced',
      status: 'open',
      version: 1,
      title: "We're hosting",
      supperDate: '2026-12-19',
      canShare: false,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [],
      headcount: 2,
      portions: 2,
    });

    const displacedSlot = {
      weekOffset: 0,
      dayIndex: 5,
      date: '2026-12-19',
      referenceWeekStartDate: '2026-12-14',
      removalToken: 'tok-meal',
      recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' },
      plan: {
        kind: 'meal' as const,
        dishes: [
          { role: 'main' as const, recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } },
        ],
      },
    };

    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        displacedSlot={displacedSlot}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );

    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());

    expect(screen.getByTestId('hosting-setup-displaced')).toHaveTextContent(/Homemade Lasagna/);
    expect(screen.getByTestId('hosting-setup-save')).toBeDisabled();

    fireEvent.click(screen.getByTestId('hosting-setup-displaced-next_week'));
    expect(screen.getByTestId('hosting-setup-save')).toBeEnabled();

    fireEvent.click(screen.getByTestId('hosting-setup-save'));

    await waitFor(() => {
      expect(mocks.createHostingOccasion).toHaveBeenCalledWith(
        expect.objectContaining({
          supperDate: '2026-12-19',
          displaced: { action: 'next_week', expectedPlanToken: 'tok-meal' },
        }),
        '2026-12-14'
      );
    });
    expect(mocks.resolveOccupiedSlot).not.toHaveBeenCalled();
    expect(mocks.removeRecipeFromDay).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'occ-displaced' }));
  });

  it('surfaces error without partial slot mutation when atomic createHostingOccasion fails', async () => {
    const onSaved = vi.fn();
    mocks.createHostingOccasion.mockRejectedValue(new Error('Plan changed'));

    const displacedSlot = {
      weekOffset: 0,
      dayIndex: 5,
      date: '2026-12-19',
      referenceWeekStartDate: '2026-12-14',
      removalToken: 'tok-meal',
      recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' },
      plan: {
        kind: 'meal' as const,
        dishes: [
          { role: 'main' as const, recipe: { id: 'r-1', name: 'Homemade Lasagna', image: '' } },
        ],
      },
    };

    render(
      <HostingSetupSheet
        isOpen
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        displacedSlot={displacedSlot}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );

    await waitFor(() => expect(mocks.getHostingSetupDefaults).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('hosting-setup-displaced-tomorrow'));
    fireEvent.click(screen.getByTestId('hosting-setup-save'));

    await waitFor(() => expect(mocks.createHostingOccasion).toHaveBeenCalled());
    expect(mocks.resolveOccupiedSlot).not.toHaveBeenCalled();
    expect(mocks.removeRecipeFromDay).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Plan changed');
  });

  it('uses Edit-mode immediate-save status + Done, surfaces title blur failure, and confirms removing a guest who voted', async () => {
    const votedOverview = {
      id: 'occ-voted-edit',
      status: 'open' as const,
      version: 3,
      title: "Grandma's Birthday",
      supperDate: '2026-12-19',
      canShare: true,
      shortlist: [],
      tally: [],
      myVotes: {},
      participants: [
        {
          id: 'p-fam-1',
          kind: 'household' as const,
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          status: 'notYet' as const,
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
        {
          id: 'p-guest-voted',
          kind: 'guest' as const,
          familyMemberId: null,
          displayName: 'Uncle Sam',
          status: 'voted' as const,
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
      ],
      headcount: 2,
      portions: 2,
    };

    mocks.getHostingOverview.mockResolvedValue(votedOverview);
    mocks.patchHostingOccasion
      .mockResolvedValueOnce({
        ...votedOverview,
        version: 4,
        participants: [
          { ...votedOverview.participants[0]!, included: false },
          votedOverview.participants[1]!,
        ],
      })
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({
        ...votedOverview,
        version: 5,
        title: 'Sunday Feast',
      });
    mocks.removeHostingParticipant.mockResolvedValue({
      ...votedOverview,
      version: 6,
      participants: [votedOverview.participants[0]!],
      headcount: 1,
      portions: 1,
    });

    const onSaved = vi.fn();
    render(
      <HostingSetupSheet
        isOpen
        occasionId="occ-voted-edit"
        supperDate="2026-12-19"
        weekOffset={0}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue("Grandma's Birthday")).toBeInTheDocument());

    // Edit mode renders Done (never Save) + status region
    expect(screen.queryByTestId('hosting-setup-save')).toBeNull();
    expect(screen.getByTestId('hosting-setup-done')).toHaveTextContent('Done');
    expect(screen.getByTestId('hosting-setup-status')).toHaveAttribute('aria-live', 'polite');

    // Immediate reversible edit updates status to "Changes saved"
    fireEvent.click(screen.getByTestId('hosting-setup-member-fam-1'));
    await waitFor(() => {
      expect(screen.getByTestId('hosting-setup-status')).toHaveTextContent('Changes saved');
    });

    // Title blur failure surfaces inline titleError honestly instead of swallowing
    const nameInput = screen.getByTestId('hosting-setup-name');
    fireEvent.change(nameInput, { target: { value: 'Sunday Feast' } });
    fireEvent.blur(nameInput);
    await waitFor(() => {
      expect(screen.getByText('Network down')).toBeInTheDocument();
    });

    // Pressing Enter retries and saves title immediately
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    await waitFor(() => {
      expect(mocks.patchHostingOccasion).toHaveBeenLastCalledWith('occ-voted-edit', {
        title: 'Sunday Feast',
      });
    });
    expect(screen.getByTestId('hosting-setup-status')).toHaveTextContent('Changes saved');

    // Removing a guest who has voted requires inline confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Remove Uncle Sam' }));
    const confirmBox = screen.getByTestId('hosting-setup-remove-guest-confirm-p-guest-voted');
    expect(confirmBox).toHaveTextContent('Remove Uncle Sam?');
    expect(confirmBox).toHaveTextContent(
      'Their invite link will stop working and their votes will be cleared.'
    );
    expect(mocks.removeHostingParticipant).not.toHaveBeenCalled();

    // Cancel keeps the guest
    fireEvent.click(screen.getByRole('button', { name: 'Keep guest' }));
    expect(screen.queryByTestId('hosting-setup-remove-guest-confirm-p-guest-voted')).toBeNull();

    // Confirm removes the guest
    fireEvent.click(screen.getByRole('button', { name: 'Remove Uncle Sam' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove guest' }));
    await waitFor(() => {
      expect(mocks.removeHostingParticipant).toHaveBeenCalledWith(
        'occ-voted-edit',
        'p-guest-voted'
      );
    });

    fireEvent.click(screen.getByTestId('hosting-setup-done'));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });
});
