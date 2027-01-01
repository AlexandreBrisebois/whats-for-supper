import { create } from 'zustand';
import { getVotingSession, type DiscoveryRecipe } from '@/lib/api/discovery';
import type { VotingSessionSnapshot } from '@/lib/api/generated/models';
import { useWeekStore } from './weekStore';
import { useFamilyStore } from './familyStore';
import { absoluteMonday } from '@/lib/deployment-calendar';

type PendingMemberId = NonNullable<VotingSessionSnapshot['pendingDiscoveryMemberIds']>[number];

let sessionRead: Promise<void> | null = null;
let sessionReadGeneration = -1;
let sessionGeneration = 0;

interface DiscoveryState {
  session: VotingSessionSnapshot | null;
  sessionStatus: 'unknown' | 'loading' | 'ready' | 'unavailable';
  isConnected: boolean;
  setConnected: (connected: boolean) => void;
  refreshSession: () => Promise<void>;
  applySession: (session: VotingSessionSnapshot, authoritative?: boolean) => void;
  markPendingDiscoveryMembers: (memberIds?: readonly string[]) => void;
  hasPendingCards: boolean;
  pendingCardsAvailable: boolean;
  setHasPendingCards: (hasCards: boolean) => void;
  fillTheGapVersion: number;
  allSuggestionsVersion: number;
  invalidateAllSuggestions: () => void;
  fillTheGapVersions: Record<number, number>;
  invalidateFillTheGap: (weekOffset: number) => void;

  discoveryStack: DiscoveryRecipe[];

  setStack: (recipes: DiscoveryRecipe[]) => void;

  applyVoteUpdate: (update: { recipeId: string; voteCount: number }) => void;

  removeFromStack: (recipeId: string) => void;

  handoffTurnCompleted: boolean;
  setHandoffTurnCompleted: (completed: boolean) => void;
  restoreQuickVotesCheckIn: boolean;
  setRestoreQuickVotesCheckIn: (restore: boolean) => void;
}

export const useDiscoveryStore = create<DiscoveryState>((set, get) => ({
  session: null,
  sessionStatus: 'unknown',
  isConnected: false,
  setConnected: (connected) => set({ isConnected: connected }),
  refreshSession() {
    if (sessionRead && sessionReadGeneration === sessionGeneration) return sessionRead;
    const generation = sessionGeneration;
    sessionReadGeneration = generation;
    set({ sessionStatus: 'loading' });
    const request = getVotingSession()
      .then((session) => {
        if (generation === sessionGeneration) get().applySession(session, true);
      })
      .catch(() => {
        if (generation === sessionGeneration) set({ sessionStatus: 'unavailable' });
      })
      .finally(() => {
        if (sessionRead === request) {
          sessionRead = null;
          sessionReadGeneration = -1;
        }
      });
    sessionRead = request;
    return request;
  },
  applySession(session, authoritative = false) {
    if (
      !session?.incarnationId ||
      !Number.isSafeInteger(session.revision) ||
      !['unowned', 'collecting', 'converged'].includes(session.phase ?? '') ||
      (session.phase !== 'unowned' &&
        (!session.roundId ||
          !absoluteMonday(session.weekStartDate) ||
          session.requiredSlots == null ||
          session.coveredSlots == null ||
          session.candidateCount == null ||
          !session.smartDefaults))
    ) {
      if (authoritative) set({ sessionStatus: 'unavailable' });
      return;
    }
    const current = get().session;
    if (!authoritative && (!current || current.incarnationId !== session.incarnationId)) {
      sessionGeneration++;
      void get().refreshSession();
      return;
    }
    if (
      current?.incarnationId === session.incarnationId &&
      (session.revision ?? -1) <= (current.revision ?? -1)
    ) {
      if (authoritative) set({ sessionStatus: 'ready' });
      return;
    }
    sessionGeneration++;
    const hasPendingCards =
      session.phase === 'collecting' &&
      (get().pendingCardsAvailable || get().discoveryStack.length > 0);
    set({
      session,
      sessionStatus: 'ready',
      hasPendingCards,
    });
    const week = useWeekStore.getState();
    if (
      session.smartDefaults &&
      session.roundId === week.votingRoundId &&
      absoluteMonday(session.weekStartDate) === week.weekStartDate
    )
      week.applySmartDefaultsUpdate(session.smartDefaults);
  },
  markPendingDiscoveryMembers(memberIds) {
    const current = get().session;
    if (!current || current.phase !== 'collecting') return;

    const sourceIds =
      memberIds ?? useFamilyStore.getState().familyMembers.map((member) => member.id);
    const existing = current.pendingDiscoveryMemberIds ?? [];
    const seen = new Set(existing.map((id) => id.toLowerCase()));
    const additions: PendingMemberId[] = [];

    for (const id of sourceIds) {
      if (!id) continue;
      const normalized = id.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      additions.push(id as PendingMemberId);
    }

    if (additions.length === 0) return;

    set({
      session: {
        ...current,
        pendingDiscoveryMemberIds: [...existing, ...additions],
      },
    });
  },
  hasPendingCards: false,
  pendingCardsAvailable: false,
  setHasPendingCards: (hasCards) =>
    set({
      pendingCardsAvailable: hasCards,
      hasPendingCards: get().session?.phase === 'collecting' && hasCards,
    }),
  fillTheGapVersion: 0,
  allSuggestionsVersion: 0,
  invalidateAllSuggestions: () =>
    set((s) => ({
      allSuggestionsVersion: s.allSuggestionsVersion + 1,
      fillTheGapVersion: s.fillTheGapVersion + 1,
    })),
  fillTheGapVersions: {},
  invalidateFillTheGap: (weekOffset) =>
    set((s) => ({
      fillTheGapVersion: s.fillTheGapVersion + 1,
      fillTheGapVersions: {
        ...s.fillTheGapVersions,
        [weekOffset]: (s.fillTheGapVersions[weekOffset] ?? 0) + 1,
      },
    })),

  discoveryStack: [],

  setStack(recipes) {
    set({ discoveryStack: recipes.map((recipe, queueOrder) => ({ ...recipe, queueOrder })) });
  },

  applyVoteUpdate({ recipeId, voteCount }) {
    const stack = get().discoveryStack;
    const idx = stack.findIndex((r) => r.id === recipeId);
    if (idx === -1) return;

    const updated = stack.map((recipe) =>
      recipe.id === recipeId ? { ...recipe, voteCount } : recipe
    );
    const [front, ...tail] = updated;
    if (!front) return;
    tail.sort(
      (left, right) =>
        right.voteCount - left.voteCount || (left.queueOrder ?? 0) - (right.queueOrder ?? 0)
    );
    set({ discoveryStack: [front, ...tail] });
  },

  removeFromStack(recipeId) {
    set((s) => ({
      discoveryStack: s.discoveryStack.filter((r) => r.id !== recipeId),
    }));
  },

  handoffTurnCompleted: false,
  setHandoffTurnCompleted: (completed) => set({ handoffTurnCompleted: completed }),
  restoreQuickVotesCheckIn: false,
  setRestoreQuickVotesCheckIn: (restore) => set({ restoreQuickVotesCheckIn: restore }),
}));
