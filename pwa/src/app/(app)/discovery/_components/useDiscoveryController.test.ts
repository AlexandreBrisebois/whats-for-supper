import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useDiscoveryStore } from '@/store/discoveryStore';
import {
  clearHandoffLock,
  getHandoffLock,
  setPassThePhoneEnabled,
} from '@/lib/discovery/passThePhone';
import { useDiscoveryController } from './useDiscoveryController';

const mocks = vi.hoisted(() => ({
  getDiscoveryStack: vi.fn(),
  submitVote: vi.fn(),
  getVotingSession: vi.fn(),
  readQuickVotesSettings: vi.fn(),
  selectFamilyMember: vi.fn(),
  familyState: {
    selectedFamilyMemberId: 'member-1' as string | null,
    _hasHydrated: true,
    familyMembers: [
      {
        id: 'member-1',
        name: 'Alex',
        browseViewMode: 'stack' as const,
        preferredLanguage: 'en' as const,
      },
      {
        id: 'member-2',
        name: 'Jordan',
        browseViewMode: 'stack' as const,
        preferredLanguage: 'en' as const,
      },
    ],
  },
}));

vi.mock('@/hooks/useFamily', () => ({
  useFamily: () => ({
    selectedFamilyMemberId: mocks.familyState.selectedFamilyMemberId,
    _hasHydrated: mocks.familyState._hasHydrated,
    familyMembers: mocks.familyState.familyMembers,
    selectedMember:
      mocks.familyState.familyMembers.find(
        (m) => m.id === mocks.familyState.selectedFamilyMemberId
      ) ?? null,
    selectFamilyMember: (...args: unknown[]) => mocks.selectFamilyMember(...args),
  }),
}));

vi.mock('@/lib/api/discovery', () => ({
  getDiscoveryStack: (...args: unknown[]) => mocks.getDiscoveryStack(...args),
  submitVote: (...args: unknown[]) => mocks.submitVote(...args),
  getVotingSession: (...args: unknown[]) => mocks.getVotingSession(...args),
}));

vi.mock('@/lib/api/quick-votes', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api/quick-votes')>('@/lib/api/quick-votes');
  return {
    ...actual,
    readQuickVotesSettings: (...args: unknown[]) => mocks.readQuickVotesSettings(...args),
  };
});

vi.mock('@/lib/imageUtils', () => ({
  getImageUrl: (path: string) => path,
}));

const makeRecipe = (id: string, voteCount = 0) => ({
  id,
  name: `Recipe ${id}`,
  description: 'Desc',
  imageUrl: '',
  totalTime: 'PT20M',
  voteCount,
});

const collectingSession = {
  incarnationId: 'inc-1',
  revision: 1,
  phase: 'collecting' as const,
  roundId: 'round-1',
  weekStartDate: '2026-10-12' as any,
  requiredSlots: 5,
  coveredSlots: 1,
  candidateCount: 5,
  consensusThreshold: 3,
  smartDefaults: { weekStartDate: '2026-10-12' as any, preSelectedRecipes: [] },
};

describe('useDiscoveryController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearHandoffLock();
    setPassThePhoneEnabled(false);

    mocks.familyState.selectedFamilyMemberId = 'member-1';
    mocks.familyState._hasHydrated = true;
    mocks.selectFamilyMember.mockImplementation(async (id: string) => {
      mocks.familyState.selectedFamilyMemberId = id;
    });
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: true, targetLikes: 3 });
    mocks.submitVote.mockResolvedValue(undefined);
    mocks.getVotingSession.mockResolvedValue(collectingSession);

    useDiscoveryStore.setState({
      session: collectingSession,
      sessionStatus: 'ready',
      isConnected: true,
      discoveryStack: [],
      hasPendingCards: false,
      pendingCardsAvailable: false,
      fillTheGapVersion: 0,
      allSuggestionsVersion: 0,
      fillTheGapVersions: {},
      handoffTurnCompleted: false,
    });
  });

  it('never resurrects a swiped card on rapid double-swipe before re-render', async () => {
    const r1 = makeRecipe('r1');
    const r2 = makeRecipe('r2');
    const r3 = makeRecipe('r3');
    mocks.getDiscoveryStack.mockResolvedValue([r1, r2, r3]);

    const { result } = renderHook(() => useDiscoveryController());

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    });

    act(() => {
      result.current.handleSwipeRight('r1');
      result.current.handleSwipeLeft('r2');
    });

    expect(result.current.recipes.map((r) => r.id)).toEqual(['r3']);
    expect(useDiscoveryStore.getState().discoveryStack.map((r) => r.id)).toEqual(['r3']);
    expect(mocks.submitVote).toHaveBeenNthCalledWith(1, 'r1', 1);
    expect(mocks.submitVote).toHaveBeenNthCalledWith(2, 'r2', 2);
  });

  it.each([
    { name: '3 of 4 is a match', others: 2, threshold: 3, matches: 1 },
    { name: '2 of 4 is not a match', others: 1, threshold: 3, matches: 0 },
    { name: '1 of 1 is a match', others: 0, threshold: 1, matches: 1 },
    { name: 'an unknown threshold is never a match', others: 2, threshold: null, matches: 0 },
  ])('counts a local match only for a majority: $name', async ({ others, threshold, matches }) => {
    const session = { ...collectingSession, consensusThreshold: threshold };
    useDiscoveryStore.setState({ session });
    mocks.getVotingSession.mockResolvedValue(session);
    mocks.getDiscoveryStack.mockResolvedValue([
      { ...makeRecipe('r1'), voteCount: others },
      makeRecipe('r2'),
    ]);

    const { result } = renderHook(() => useDiscoveryController());
    await waitFor(() => expect(result.current.recipes).toHaveLength(2));
    act(() => {
      result.current.handleSwipeRight('r1');
    });

    expect(result.current.matchCount).toBe(matches);
  });

  it('uses a like count that rose while the card was loaded', async () => {
    mocks.getDiscoveryStack.mockResolvedValue([
      { ...makeRecipe('r1'), voteCount: 1 },
      makeRecipe('r2'),
    ]);

    const { result } = renderHook(() => useDiscoveryController());
    await waitFor(() => expect(result.current.recipes).toHaveLength(2));
    act(() => {
      useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'r1', voteCount: 2 });
    });
    act(() => {
      result.current.handleSwipeRight('r1');
    });

    expect(result.current.matchCount).toBe(1);
  });

  it('resets local turn state and reloads stack on member switch', async () => {
    const r1 = makeRecipe('r1', 2);
    const r2 = makeRecipe('r2');
    const r3 = makeRecipe('r3');
    mocks.getDiscoveryStack.mockResolvedValueOnce([r1, r2]).mockResolvedValueOnce([r3]);

    const { result, rerender } = renderHook(() => useDiscoveryController());

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['r1', 'r2']);
    });

    act(() => {
      result.current.handleSwipeRight('r1');
    });
    expect(result.current.matchCount).toBe(1);

    act(() => {
      mocks.familyState.selectedFamilyMemberId = 'member-2';
      rerender();
    });

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['r3']);
    });
    expect(result.current.matchCount).toBe(0);
    expect(result.current.quickVotesCheckInOpen).toBe(false);
    expect(result.current.quickVotesKidCompleted).toBe(false);
    expect(mocks.getDiscoveryStack).toHaveBeenCalledTimes(2);
  });

  it('refetches stack on fillTheGapVersion change and removes the planned card', async () => {
    const r1 = makeRecipe('r1');
    const r2 = makeRecipe('r2');
    mocks.getDiscoveryStack.mockResolvedValueOnce([r1, r2]).mockResolvedValueOnce([r2]);

    const { result } = renderHook(() => useDiscoveryController());

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['r1', 'r2']);
    });

    act(() => {
      useDiscoveryStore.getState().invalidateFillTheGap(0);
    });

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['r2']);
    });
  });

  it('waits for pending votes and hands off cleanly without wiping the new member stack', async () => {
    setPassThePhoneEnabled(true);
    let resolveVote!: () => void;
    mocks.submitVote.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveVote = resolve;
      })
    );

    const alexCard = makeRecipe('alex-1');
    const jordanCard = makeRecipe('jordan-1');
    mocks.getDiscoveryStack.mockResolvedValueOnce([alexCard]).mockResolvedValueOnce([jordanCard]);

    const { result, rerender } = renderHook(() => useDiscoveryController());

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['alex-1']);
    });

    act(() => {
      result.current.handleSwipeRight('alex-1');
    });

    let handoffPromise!: Promise<void>;
    act(() => {
      handoffPromise = result.current.handleConfirmHandoff({ id: 'member-2', name: 'Jordan' });
    });

    // Pending vote must settle before selectFamilyMember is called
    expect(mocks.selectFamilyMember).not.toHaveBeenCalled();

    await act(async () => {
      resolveVote();
      await handoffPromise;
      rerender();
    });

    expect(mocks.selectFamilyMember).toHaveBeenCalledWith('member-2');
    expect(getHandoffLock()).toEqual({
      originMemberId: 'member-1',
      participantName: 'Jordan',
    });

    await waitFor(() => {
      expect(result.current.recipes.map((r) => r.id)).toEqual(['jordan-1']);
    });
    expect(result.current.isLockedTurn).toBe(true);
  });
});
