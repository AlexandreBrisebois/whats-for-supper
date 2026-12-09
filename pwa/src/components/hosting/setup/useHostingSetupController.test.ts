import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { setLocale } from '@/locales';
import { useHostingSetupController } from './useHostingSetupController';

const mocks = vi.hoisted(() => ({
  getHostingSetupDefaults: vi.fn(),
  getHostingOverview: vi.fn(),
  createHostingOccasion: vi.fn(),
  patchHostingOccasion: vi.fn(),
  addHostingParticipant: vi.fn(),
  removeHostingParticipant: vi.fn(),
  removeHostingCandidate: vi.fn(),
  updateParticipantDietaryRestrictions: vi.fn(),
  resolveOccupiedSlot: vi.fn(),
  removeRecipeFromDay: vi.fn(),
  syncHostingWeek: vi.fn().mockResolvedValue(undefined),
  push: vi.fn(),
  familyMembers: [
    { id: 'fam-1', name: 'Alex' },
    { id: 'fam-2', name: 'Maya' },
  ],
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn() }),
}));

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    getHostingSetupDefaults: mocks.getHostingSetupDefaults,
    getHostingOverview: mocks.getHostingOverview,
    createHostingOccasion: mocks.createHostingOccasion,
    patchHostingOccasion: mocks.patchHostingOccasion,
    addHostingParticipant: mocks.addHostingParticipant,
    removeHostingParticipant: mocks.removeHostingParticipant,
    removeHostingCandidate: mocks.removeHostingCandidate,
    updateParticipantDietaryRestrictions: mocks.updateParticipantDietaryRestrictions,
  };
});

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

vi.mock('@/lib/planner/syncHostingWeek', () => ({
  syncHostingWeek: mocks.syncHostingWeek,
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: {
    getState: () => ({ familyMembers: mocks.familyMembers }),
  },
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({ calendar: { referenceWeekStartDate: '2026-12-14' } }),
  },
}));

function makeOverview(overrides: Partial<HostingOverviewDto> = {}): HostingOverviewDto {
  return {
    id: 'occ-1',
    title: 'Sunday Supper',
    supperDate: '2026-12-20',
    status: 'open',
    shortlist: [],
    participants: [
      {
        id: 'part-1',
        kind: 'household',
        familyMemberId: 'fam-1',
        displayName: 'Alex',
        included: true,
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
    ],
    ...overrides,
  } as HostingOverviewDto;
}

describe('useHostingSetupController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    mocks.getHostingSetupDefaults.mockResolvedValue({
      members: [
        {
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          dietaryRestrictions: 'no nuts',
          dietaryRestrictionsFrom: 'Last Week',
        },
      ],
    });
  });

  it('loads fallback familyMembers when setup defaults fail, and resets drafts on existing overview load', async () => {
    mocks.getHostingSetupDefaults.mockRejectedValueOnce(new Error('network'));
    const { result, rerender } = renderHook(
      (props: { isOpen: boolean; occasionId?: string | null }) =>
        useHostingSetupController({
          isOpen: props.isOpen,
          occasionId: props.occasionId,
          supperDate: '2026-12-20',
          weekOffset: 0,
          onClose: vi.fn(),
          onSaved: vi.fn(),
        }),
      { initialProps: { isOpen: true, occasionId: null as string | null } }
    );

    await waitFor(() => expect(result.current?.loading).toBe(false));
    expect(result.current?.loadError).toBeNull();
    expect(result.current?.members.map((m) => m.displayName)).toEqual(['Alex', 'Maya']);

    act(() => {
      result.current?.setTitleInput('Draft Title');
    });
    expect(result.current?.titleInput).toBe('Draft Title');

    mocks.getHostingOverview.mockResolvedValueOnce(makeOverview({ title: 'Server Title' }));
    rerender({ isOpen: true, occasionId: 'occ-1' });

    await waitFor(() => expect(result.current?.loading).toBe(false));
    expect(result.current?.titleInput).toBe('Server Title');
    expect(result.current?.members).toHaveLength(1);
    expect(result.current?.members[0]?.participantId).toBe('part-1');
  });

  it('handleConfirmPastGuests applies latestOverview on partial success, surfaces error, and resets mutating', async () => {
    const initialOverview = makeOverview();
    const afterFirstOverview = makeOverview({
      participants: [
        ...(initialOverview.participants ?? []),
        {
          id: 'part-2',
          kind: 'guest',
          displayName: 'Grandma',
          included: true,
          dietaryRestrictions: 'no dairy',
          dietaryRestrictionsFrom: null,
        },
      ],
    });

    mocks.getHostingOverview.mockResolvedValueOnce(initialOverview);
    mocks.addHostingParticipant
      .mockResolvedValueOnce(afterFirstOverview)
      .mockRejectedValueOnce(new Error('Guest limit reached'));

    const { result } = renderHook(() =>
      useHostingSetupController({
        isOpen: true,
        occasionId: 'occ-1',
        supperDate: '2026-12-20',
        weekOffset: 0,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      })
    );

    await waitFor(() => expect(result.current?.loading).toBe(false));

    act(() => {
      result.current?.setPastGuestsOpen(true);
    });

    await act(async () => {
      await result.current?.handleConfirmPastGuests(
        [
          { name: 'Grandma', dietaryRestrictions: 'no dairy' },
          { name: 'Grandpa', dietaryRestrictions: null },
        ],
        'Thanksgiving'
      );
    });

    expect(result.current?.mutating).toBe(false);
    expect(result.current?.guests.map((g) => g.name)).toEqual(['Grandma']);
    expect(mocks.syncHostingWeek).toHaveBeenCalledWith(['2026-12-20', '2026-12-20'], 'occ-1');
    expect(result.current?.saveError).toBe('Guest limit reached');
    expect(result.current?.guestError).toBe('Guest limit reached');
    expect(result.current?.pastGuestsOpen).toBe(true);
  });

  it('validates and commits member and guest dietary restrictions', async () => {
    const initialOverview = makeOverview({
      participants: [
        {
          id: 'part-1',
          kind: 'household',
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
        {
          id: 'part-g1',
          kind: 'guest',
          displayName: 'Grandma',
          included: true,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
        },
      ],
    });
    const updatedOverview = makeOverview({
      participants: [
        {
          id: 'part-1',
          kind: 'household',
          familyMemberId: 'fam-1',
          displayName: 'Alex',
          included: true,
          dietaryRestrictions: 'no gluten',
          dietaryRestrictionsFrom: null,
        },
        {
          id: 'part-g1',
          kind: 'guest',
          displayName: 'Grandma',
          included: true,
          dietaryRestrictions: 'no dairy',
          dietaryRestrictionsFrom: null,
        },
      ],
    });

    mocks.getHostingOverview.mockResolvedValueOnce(initialOverview);
    mocks.updateParticipantDietaryRestrictions.mockResolvedValue(updatedOverview);

    const onSaved = vi.fn();
    const { result } = renderHook(() =>
      useHostingSetupController({
        isOpen: true,
        occasionId: 'occ-1',
        supperDate: '2026-12-20',
        weekOffset: 0,
        onClose: vi.fn(),
        onSaved,
      })
    );

    await waitFor(() => expect(result.current?.loading).toBe(false));

    act(() => {
      result.current?.handleMemberDietaryChange('fam-1', 'x'.repeat(201));
    });
    expect(result.current?.members[0]?.dietaryError).toBeTruthy();

    act(() => {
      result.current?.handleMemberDietaryChange('fam-1', '  no gluten  ');
      result.current?.handleGuestDietaryChange('part-g1', '  no dairy  ');
    });
    expect(result.current?.members[0]?.dietaryError).toBeNull();
    expect(result.current?.guests[0]?.dietaryError).toBeNull();

    await act(async () => {
      await result.current?.handleSave();
    });

    expect(mocks.updateParticipantDietaryRestrictions).toHaveBeenCalledWith(
      'occ-1',
      'part-1',
      'no gluten'
    );
    expect(mocks.updateParticipantDietaryRestrictions).toHaveBeenCalledWith(
      'occ-1',
      'part-g1',
      'no dairy'
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('sends displaced and referenceWeekStartDate atomically in createHostingOccasion without calling resolveOccupiedSlot', async () => {
    mocks.createHostingOccasion.mockResolvedValueOnce(
      makeOverview({
        id: 'occ-new',
        supperDate: '2026-12-20' as unknown as HostingOverviewDto['supperDate'],
      })
    );

    const displacedSlot = {
      date: '2026-12-20',
      weekOffset: 0,
      dayIndex: 6,
      removalToken: 'tok-20',
      plan: { kind: 'meal', recipe: { id: 'r-1', name: 'Pasta' } },
      recipe: { id: 'r-1', name: 'Pasta' },
      referenceWeekStartDate: '2026-12-14',
    } as unknown as PlannerSlot;

    const onSaved = vi.fn();
    const { result } = renderHook(() =>
      useHostingSetupController({
        isOpen: true,
        supperDate: '2026-12-20',
        displacedSlot,
        weekOffset: 0,
        onClose: vi.fn(),
        onSaved,
      })
    );

    await waitFor(() => expect(result.current?.loading).toBe(false));

    act(() => {
      result.current?.setTitleInput('Holiday Dinner');
      result.current?.setDisplacedAction('next_week');
    });

    await act(async () => {
      await result.current?.handleSave();
    });

    expect(mocks.resolveOccupiedSlot).not.toHaveBeenCalled();
    expect(mocks.removeRecipeFromDay).not.toHaveBeenCalled();
    expect(mocks.createHostingOccasion).toHaveBeenCalledWith(
      expect.objectContaining({
        supperDate: '2026-12-20',
        title: 'Holiday Dinner',
        displaced: { action: 'next_week', expectedPlanToken: 'tok-20' },
      }),
      '2026-12-14'
    );
    expect(mocks.syncHostingWeek).toHaveBeenCalledWith(
      ['2026-12-20', undefined, '2026-12-20'],
      undefined
    );
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('does not mutate displaced slot when atomic createHostingOccasion rejects', async () => {
    mocks.createHostingOccasion.mockRejectedValueOnce(new Error('DATE_OCCUPIED'));

    const displacedSlot = {
      date: '2026-12-20',
      weekOffset: 0,
      dayIndex: 6,
      removalToken: 'tok-20',
      plan: { kind: 'meal', recipe: { id: 'r-1', name: 'Pasta' } },
      recipe: { id: 'r-1', name: 'Pasta' },
      referenceWeekStartDate: '2026-12-14',
    } as unknown as PlannerSlot;

    const onSaved = vi.fn();
    const { result } = renderHook(() =>
      useHostingSetupController({
        isOpen: true,
        supperDate: '2026-12-20',
        displacedSlot,
        weekOffset: 0,
        onClose: vi.fn(),
        onSaved,
      })
    );

    await waitFor(() => expect(result.current?.loading).toBe(false));

    act(() => {
      result.current?.setDisplacedAction('tomorrow');
    });

    await act(async () => {
      await result.current?.handleSave();
    });

    expect(mocks.resolveOccupiedSlot).not.toHaveBeenCalled();
    expect(mocks.removeRecipeFromDay).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(result.current?.saveError).toBe('DATE_OCCUPIED');
  });

  it('tracks editSaveStatus across immediate edits and surfaces titleError when commitTitleIfDirty fails', async () => {
    mocks.getHostingOverview.mockResolvedValueOnce(makeOverview({ title: 'Initial Title' }));
    mocks.patchHostingOccasion.mockRejectedValueOnce(new Error('Save failed'));

    const { result } = renderHook(() =>
      useHostingSetupController({
        isOpen: true,
        occasionId: 'occ-1',
        supperDate: '2026-12-20',
        weekOffset: 0,
        onClose: vi.fn(),
        onSaved: vi.fn(),
      })
    );

    await waitFor(() => expect(result.current?.loading).toBe(false));
    expect(result.current?.editSaveStatus).toBe('idle');

    act(() => {
      result.current?.setTitleInput('Updated Title');
    });

    await act(async () => {
      await expect(result.current?.commitTitleIfDirty()).rejects.toThrow('Save failed');
    });

    expect(result.current?.editSaveStatus).toBe('error');
    expect(result.current?.titleError).toBe('Save failed');
  });
});
