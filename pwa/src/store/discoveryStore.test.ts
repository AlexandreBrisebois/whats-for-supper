import { describe, it, expect, beforeEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getVotingSession: vi.fn(),
}));

vi.mock('@/lib/api/discovery', () => ({
  getVotingSession: (...args: unknown[]) => mocks.getVotingSession(...args),
}));

import { useDiscoveryStore } from './discoveryStore';
import { useFamilyStore } from './familyStore';
import type { DiscoveryRecipe } from '@/lib/api/discovery';

const makeRecipe = (id: string, hasFamilyInterest = false): DiscoveryRecipe => ({
  id,
  name: `Recipe ${id}`,
  description: '',
  imageUrl: '',
  totalTime: '',
  voteCount: hasFamilyInterest ? 1 : 0,
  hasFamilyInterest,
});

const makeSession = (phase: 'unowned' | 'collecting' | 'converged', revision = 1) =>
  ({
    incarnationId: 'inc-1',
    revision,
    phase,
    ...(phase === 'unowned'
      ? {}
      : {
          roundId: 'round-1',
          weekStartDate: '2026-10-12',
          requiredSlots: 5,
          coveredSlots: 2,
          candidateCount: 10,
          smartDefaults: { slots: [] },
        }),
  }) as any;

beforeEach(() => {
  vi.clearAllMocks();
  useFamilyStore.setState({ familyMembers: [] });
  useDiscoveryStore.setState({
    session: null,
    sessionStatus: 'unknown',
    hasPendingCards: false,
    fillTheGapVersion: 0,
    fillTheGapVersions: {},
    discoveryStack: [],
  });
});

describe('discoveryStore — hasPendingCards', () => {
  it('starts false', () => {
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);
  });

  it('stays false when session is absent, unowned, or converged even when pending cards exist', () => {
    useDiscoveryStore.getState().setHasPendingCards(true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);

    useDiscoveryStore.getState().applySession(makeSession('unowned', 1), true);
    useDiscoveryStore.getState().setHasPendingCards(true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);

    useDiscoveryStore.getState().applySession(makeSession('converged', 2), true);
    useDiscoveryStore.getState().setHasPendingCards(true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);
  });

  it('pulses only when session phase is collecting and pending cards exist, regardless of arrival order', () => {
    useDiscoveryStore.getState().setHasPendingCards(true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);

    useDiscoveryStore.getState().applySession(makeSession('collecting', 1), true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(true);

    useDiscoveryStore.getState().setHasPendingCards(false);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);

    useDiscoveryStore.getState().setHasPendingCards(true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(true);

    useDiscoveryStore.getState().applySession(makeSession('converged', 2), true);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(false);
  });
});

describe('discoveryStore — invalidateFillTheGap', () => {
  it('starts at version 0', () => {
    expect(useDiscoveryStore.getState().fillTheGapVersion).toBe(0);
  });

  it('increments fillTheGapVersion on each call', () => {
    useDiscoveryStore.getState().invalidateFillTheGap(0);
    expect(useDiscoveryStore.getState().fillTheGapVersion).toBe(1);

    useDiscoveryStore.getState().invalidateFillTheGap(0);
    expect(useDiscoveryStore.getState().fillTheGapVersion).toBe(2);
  });

  it('increments regardless of weekOffset argument', () => {
    useDiscoveryStore.getState().invalidateFillTheGap(1);
    expect(useDiscoveryStore.getState().fillTheGapVersion).toBe(1);
  });

  it('increments only the invalidated week version', () => {
    useDiscoveryStore.getState().invalidateFillTheGap(1);
    expect(useDiscoveryStore.getState().fillTheGapVersions).toEqual({ 1: 1 });

    useDiscoveryStore.getState().invalidateFillTheGap(0);
    expect(useDiscoveryStore.getState().fillTheGapVersions).toEqual({ 0: 1, 1: 1 });

    useDiscoveryStore.getState().invalidateFillTheGap(1);
    expect(useDiscoveryStore.getState().fillTheGapVersions).toEqual({ 0: 1, 1: 2 });
  });

  it('does not affect hasPendingCards', () => {
    useDiscoveryStore.setState({ hasPendingCards: true });
    useDiscoveryStore.getState().invalidateFillTheGap(0);
    expect(useDiscoveryStore.getState().hasPendingCards).toBe(true);
  });
});

describe('discoveryStore — setStack', () => {
  it('replaces the stack', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r1'), makeRecipe('r2')]);
    expect(useDiscoveryStore.getState().discoveryStack).toHaveLength(2);
  });

  it('clears the stack when called with empty array', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r1')]);
    useDiscoveryStore.getState().setStack([]);
    expect(useDiscoveryStore.getState().discoveryStack).toHaveLength(0);
  });
});

describe('discoveryStore — applyVoteUpdate', () => {
  it('sets hasFamilyInterest true on the matching recipe', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r1'), makeRecipe('r2')]);
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'r2', voteCount: 1 });
    const r2 = useDiscoveryStore.getState().discoveryStack.find((r) => r.id === 'r2');
    expect(r2?.hasFamilyInterest).toBe(true);
  });

  it('is a no-op when the recipe is not in the stack', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r1')]);
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'not-here', voteCount: 1 });
    expect(useDiscoveryStore.getState().discoveryStack).toHaveLength(1);
    expect(useDiscoveryStore.getState().discoveryStack[0]?.hasFamilyInterest).toBe(false);
  });

  it('moves a position-2 card up to position-1 (not position-0)', () => {
    // Stack: [r0, r1, r2, r3] — r2 is at index 2
    useDiscoveryStore
      .getState()
      .setStack([makeRecipe('r0'), makeRecipe('r1'), makeRecipe('r2'), makeRecipe('r3')]);
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'r2', voteCount: 1 });
    const stack = useDiscoveryStore.getState().discoveryStack;
    const newIdx = stack.findIndex((r) => r.id === 'r2');
    // Moved up by 2 from index 2 → target is max(1, 2-2) = max(1, 0) = 1
    expect(newIdx).toBe(1);
    // Position 0 must still be r0
    expect(stack[0]?.id).toBe('r0');
  });

  it('moves a position-3 card up by 2 to position-1', () => {
    useDiscoveryStore
      .getState()
      .setStack([makeRecipe('r0'), makeRecipe('r1'), makeRecipe('r2'), makeRecipe('r3')]);
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'r3', voteCount: 1 });
    const stack = useDiscoveryStore.getState().discoveryStack;
    const newIdx = stack.findIndex((r) => r.id === 'r3');
    // max(1, 3-2) = max(1, 1) = 1
    expect(newIdx).toBe(1);
    expect(stack[0]?.id).toBe('r0');
  });

  it('does NOT move the position-0 card (top card is locked)', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r0'), makeRecipe('r1'), makeRecipe('r2')]);
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'r0', voteCount: 1 });
    const stack = useDiscoveryStore.getState().discoveryStack;
    // r0 stays at position 0
    expect(stack[0]?.id).toBe('r0');
    expect(stack[0]?.hasFamilyInterest).toBe(true);
  });

  it('re-ranks a position-4+ card across the full tail while keeping the front locked', () => {
    useDiscoveryStore.getState().setStack([
      makeRecipe('r0'),
      makeRecipe('r1'),
      makeRecipe('r2'),
      makeRecipe('r3'),
      makeRecipe('r4'), // index 4 — outside visible stack
    ]);
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId: 'r4', voteCount: 1 });
    const stack = useDiscoveryStore.getState().discoveryStack;
    expect(stack[1]?.id).toBe('r4');
    expect(stack[1]?.hasFamilyInterest).toBe(true);
    expect(stack[0]?.id).toBe('r0');
  });
});

describe('discoveryStore — removeFromStack', () => {
  it('removes the recipe with the given id', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r1'), makeRecipe('r2'), makeRecipe('r3')]);
    useDiscoveryStore.getState().removeFromStack('r2');
    const stack = useDiscoveryStore.getState().discoveryStack;
    expect(stack).toHaveLength(2);
    expect(stack.find((r) => r.id === 'r2')).toBeUndefined();
  });

  it('is a no-op when the id is not in the stack', () => {
    useDiscoveryStore.getState().setStack([makeRecipe('r1')]);
    useDiscoveryStore.getState().removeFromStack('not-here');
    expect(useDiscoveryStore.getState().discoveryStack).toHaveLength(1);
  });
});

describe('discoveryStore — refreshSession coalescing', () => {
  it('coalesces concurrent refreshSession calls into a single request without a double-read loop', async () => {
    let resolveSession!: (value: any) => void;
    mocks.getVotingSession.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSession = resolve;
      })
    );

    const first = useDiscoveryStore.getState().refreshSession();
    const second = useDiscoveryStore.getState().refreshSession();

    expect(first).toBe(second);
    expect(mocks.getVotingSession).toHaveBeenCalledTimes(1);

    const snapshot = makeSession('collecting', 2);
    resolveSession(snapshot);
    await Promise.all([first, second]);

    expect(mocks.getVotingSession).toHaveBeenCalledTimes(1);
    expect(useDiscoveryStore.getState().session).toEqual(snapshot);
    expect(useDiscoveryStore.getState().sessionStatus).toBe('ready');
  });

  it('starts a fresh getVotingSession request when SSE incarnation mismatch advances sessionGeneration during an in-flight read', async () => {
    let resolveFirst!: (value: any) => void;
    let resolveSecond!: (value: any) => void;
    mocks.getVotingSession
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSecond = resolve;
        })
      );

    const first = useDiscoveryStore.getState().refreshSession();
    expect(mocks.getVotingSession).toHaveBeenCalledTimes(1);
    expect(useDiscoveryStore.getState().sessionStatus).toBe('loading');

    // Unsolicited SSE frame with a different incarnationId bumps sessionGeneration and calls refreshSession()
    useDiscoveryStore.getState().applySession(
      {
        ...makeSession('collecting', 1),
        incarnationId: 'inc-new',
      },
      false
    );

    expect(mocks.getVotingSession).toHaveBeenCalledTimes(2);

    // Resolving the stale first request must not apply stale data or leave status stuck in loading
    resolveFirst(makeSession('collecting', 1));
    await first;
    expect(useDiscoveryStore.getState().session).toBeNull();
    expect(useDiscoveryStore.getState().sessionStatus).toBe('loading');

    // Resolving the fresh second request transitions sessionStatus to ready
    const freshSnapshot = {
      ...makeSession('collecting', 3),
      incarnationId: 'inc-new',
    };
    resolveSecond(freshSnapshot);
    await vi.waitFor(() => {
      expect(useDiscoveryStore.getState().sessionStatus).toBe('ready');
    });

    expect(useDiscoveryStore.getState().session).toEqual(freshSnapshot);
  });
});

describe('discoveryStore — local recipe_ready pendingDiscoveryMemberIds update', () => {
  it('adds loaded familyMembers IDs to pendingDiscoveryMemberIds during collecting phase without calling getVotingSession', () => {
    useFamilyStore.setState({
      familyMembers: [
        { id: 'member-1', name: 'Alex', browseViewMode: 'stack', preferredLanguage: 'en' },
        { id: 'member-2', name: 'Sam', browseViewMode: 'stack', preferredLanguage: 'en' },
      ],
    });
    useDiscoveryStore.getState().applySession(
      {
        ...makeSession('collecting', 1),
        pendingDiscoveryMemberIds: ['member-1'],
      },
      true
    );

    useDiscoveryStore.getState().markPendingDiscoveryMembers();

    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual([
      'member-1',
      'member-2',
    ]);
    expect(mocks.getVotingSession).not.toHaveBeenCalled();
  });

  it('skips store update when all loaded familyMembers IDs are already present (case-insensitive)', () => {
    useFamilyStore.setState({
      familyMembers: [
        { id: 'member-1', name: 'Alex', browseViewMode: 'stack', preferredLanguage: 'en' },
      ],
    });
    useDiscoveryStore.getState().applySession(
      {
        ...makeSession('collecting', 1),
        pendingDiscoveryMemberIds: ['MEMBER-1'],
      },
      true
    );

    const listener = vi.fn();
    const unsubscribe = useDiscoveryStore.subscribe(listener);
    useDiscoveryStore.getState().markPendingDiscoveryMembers();
    unsubscribe();

    expect(listener).not.toHaveBeenCalled();
    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual(['MEMBER-1']);
  });

  it('leaves pendingDiscoveryMemberIds unchanged outside collecting phase', () => {
    useFamilyStore.setState({
      familyMembers: [
        { id: 'member-1', name: 'Alex', browseViewMode: 'stack', preferredLanguage: 'en' },
      ],
    });

    useDiscoveryStore.getState().markPendingDiscoveryMembers();
    expect(useDiscoveryStore.getState().session).toBeNull();

    useDiscoveryStore.getState().applySession(
      {
        ...makeSession('unowned', 1),
        pendingDiscoveryMemberIds: [],
      },
      true
    );
    useDiscoveryStore.getState().markPendingDiscoveryMembers();
    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual([]);

    useDiscoveryStore.getState().applySession(
      {
        ...makeSession('converged', 2),
        pendingDiscoveryMemberIds: [],
      },
      true
    );
    useDiscoveryStore.getState().markPendingDiscoveryMembers();
    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual([]);
    expect(mocks.getVotingSession).not.toHaveBeenCalled();
  });
});
