'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDiscoveryStack, submitVote } from '@/lib/api/discovery';
import {
  DEFAULT_QUICK_VOTES_SETTINGS,
  readQuickVotesSettings,
  type QuickVotesSettings,
} from '@/lib/api/quick-votes';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamily } from '@/hooks/useFamily';
import { getImageUrl } from '@/lib/imageUtils';
import {
  clearHandoffLock,
  isHandoffSettling,
  setHandoffLock,
  trackPendingVote,
  useHandoffLock,
  usePassThePhoneEnabled,
  waitForPendingVotes,
} from '@/lib/discovery/passThePhone';

const PINNED_DISCOVERY_MEAL_TYPE = 'Supper';

export function useDiscoveryController() {
  const { setHasPendingCards } = useDiscoveryStore();
  const recipes = useDiscoveryStore((s) => s.discoveryStack);
  const [showNudgeDialog, setShowNudgeDialog] = useState(false);
  const closeNudgeDialog = useCallback(() => setShowNudgeDialog(false), []);
  const ownsRound = useDiscoveryStore((s) => s.session?.phase === 'collecting');
  const session = useDiscoveryStore((s) => s.session);
  const converged = session?.phase === 'converged';
  const refreshSession = useDiscoveryStore((s) => s.refreshSession);
  const fillTheGapVersion = useDiscoveryStore((s) => s.fillTheGapVersion);
  const {
    selectedFamilyMemberId,
    _hasHydrated,
    familyMembers,
    selectedMember,
    selectFamilyMember,
  } = useFamily();
  const passThePhoneEnabled = usePassThePhoneEnabled();
  const handoffLock = useHandoffLock();
  const isCurtainPending = Boolean(handoffLock?.pendingTargetMemberId);
  const isLockedTurn = Boolean(handoffLock && !isCurtainPending);
  const pendingCurtainTarget = useMemo(
    () =>
      handoffLock?.pendingTargetMemberId
        ? { id: handoffLock.pendingTargetMemberId, name: handoffLock.participantName }
        : null,
    [handoffLock]
  );

  const [isLoading, setIsLoading] = useState(true);
  const [matchCount, setMatchCount] = useState(0);
  const [quickVotes, setQuickVotes] = useState<QuickVotesSettings>(DEFAULT_QUICK_VOTES_SETTINGS);
  const [quickVotesCheckInOpen, setQuickVotesCheckInOpen] = useState(false);
  const [quickVotesKidCompleted, setQuickVotesKidCompleted] = useState(false);
  const likesThisTurnRef = useRef(0);
  const prevMemberIdRef = useRef<string | null>(selectedFamilyMemberId);
  const memberTurnRef = useRef(0);
  const fetchGenerationRef = useRef(0);
  const lastHandledFillTheGapVersionRef = useRef(0);
  const lastHandledAllSuggestionsVersionRef = useRef(
    useDiscoveryStore.getState().allSuggestionsVersion
  );
  const stackIsLoadedRef = useRef(false);
  const [showJustPlannedBadge, setShowJustPlannedBadge] = useState(false);
  const justPlannedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voteRevisionRef = useRef(0);
  const pendingVotesRef = useRef(new Set<string>());

  const fetchSupperStack = useCallback(async () => {
    const generation = ++fetchGenerationRef.current;
    setIsLoading(true);
    try {
      const stack = await getDiscoveryStack(PINNED_DISCOVERY_MEAL_TYPE);
      if (generation !== fetchGenerationRef.current) return;
      useDiscoveryStore
        .getState()
        .setStack(stack.map((r) => ({ ...r, imageUrl: getImageUrl(`/api/recipes/${r.id}/hero`) })));
      stackIsLoadedRef.current = true;
    } catch (error) {
      console.error('Failed to fetch discovery data', error);
    } finally {
      if (generation === fetchGenerationRef.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    readQuickVotesSettings()
      .then((settings) => {
        if (active) setQuickVotes(settings);
      })
      .catch(() => {
        if (active) setQuickVotes(DEFAULT_QUICK_VOTES_SETTINGS);
      });
    return () => {
      active = false;
      useDiscoveryStore.getState().setHandoffTurnCompleted(false);
    };
  }, []);

  useEffect(() => {
    if (!_hasHydrated || !selectedFamilyMemberId) return;

    if (prevMemberIdRef.current !== selectedFamilyMemberId) {
      prevMemberIdRef.current = selectedFamilyMemberId;
      memberTurnRef.current += 1;
      likesThisTurnRef.current = 0;
      setQuickVotesCheckInOpen(false);
      setQuickVotesKidCompleted(false);
      useDiscoveryStore.getState().setHandoffTurnCompleted(false);
      setMatchCount(0);
      useDiscoveryStore.getState().setStack([]);
      setIsLoading(true);
    }

    let ignore = false;
    const generation = ++fetchGenerationRef.current;
    const initialize = async () => {
      try {
        const stack = await getDiscoveryStack(PINNED_DISCOVERY_MEAL_TYPE);
        if (ignore || generation !== fetchGenerationRef.current) return;
        useDiscoveryStore
          .getState()
          .setStack(
            stack.map((r) => ({ ...r, imageUrl: getImageUrl(`/api/recipes/${r.id}/hero`) }))
          );
        stackIsLoadedRef.current = true;
      } catch (error) {
        console.error('Initial discovery fetch failed', error);
      } finally {
        if (!ignore && generation === fetchGenerationRef.current) setIsLoading(false);
      }
    };

    const { isConnected, session: hydratedSession, sessionStatus } = useDiscoveryStore.getState();
    if (!isConnected || !hydratedSession || sessionStatus !== 'ready') {
      void refreshSession();
    }
    initialize();
    return () => {
      ignore = true;
      fetchGenerationRef.current = generation + 1;
    };
  }, [_hasHydrated, selectedFamilyMemberId, refreshSession]);

  useEffect(() => {
    setHasPendingCards(!converged && recipes.length > 0);
    return () => setHasPendingCards(false);
  }, [recipes.length, setHasPendingCards, converged]);

  const refetchSupperStack = useCallback(async function refreshSupperStack(
    plannedChange = false
  ): Promise<void> {
    const voteRevision = voteRevisionRef.current;
    const generation = ++fetchGenerationRef.current;
    try {
      const rawStack = await getDiscoveryStack(PINNED_DISCOVERY_MEAL_TYPE);
      if (generation !== fetchGenerationRef.current) return;
      if (voteRevision !== voteRevisionRef.current) {
        void refreshSupperStack(plannedChange);
        return;
      }
      const freshStack = rawStack
        .filter((r) => !pendingVotesRef.current.has(r.id))
        .map((r) => ({
          ...r,
          imageUrl: getImageUrl(`/api/recipes/${r.id}/hero`),
        }));

      const freshIds = new Set(freshStack.map((r) => r.id));
      const currentStack = useDiscoveryStore.getState().discoveryStack;
      const visibleTop4Ids = new Set(currentStack.slice(0, 4).map((r) => r.id));
      let removedFromVisible = false;

      for (const recipe of currentStack) {
        if (!freshIds.has(recipe.id)) {
          if (visibleTop4Ids.has(recipe.id)) {
            removedFromVisible = true;
          }
          useDiscoveryStore.getState().removeFromStack(recipe.id);
        }
      }

      useDiscoveryStore.getState().setStack(freshStack);

      if (freshStack.length === 0) return;

      if (removedFromVisible && plannedChange) {
        setShowJustPlannedBadge(true);
        if (justPlannedTimerRef.current) clearTimeout(justPlannedTimerRef.current);
        justPlannedTimerRef.current = setTimeout(() => {
          setShowJustPlannedBadge(false);
        }, 2000);
      }
    } catch (error) {
      console.error('Silent refetch of discovery stack failed', error);
    }
  }, []);

  useEffect(() => {
    if (fillTheGapVersion === 0) return;
    if (!stackIsLoadedRef.current) return;
    if (fillTheGapVersion <= lastHandledFillTheGapVersionRef.current) return;
    const globalVersion = useDiscoveryStore.getState().allSuggestionsVersion;
    const plannedChange = globalVersion === lastHandledAllSuggestionsVersionRef.current;
    lastHandledAllSuggestionsVersionRef.current = globalVersion;
    lastHandledFillTheGapVersionRef.current = fillTheGapVersion;
    refetchSupperStack(plannedChange);
  }, [fillTheGapVersion, refetchSupperStack, recipes.length]);

  useEffect(() => {
    return () => {
      if (justPlannedTimerRef.current) clearTimeout(justPlannedTimerRef.current);
    };
  }, []);

  const handleSwipeRight = (recipeId: string) => {
    if (useDiscoveryStore.getState().session?.phase === 'converged') return;
    ++voteRevisionRef.current;
    pendingVotesRef.current.add(recipeId);
    const recipe = recipes.find((r) => r.id === recipeId);
    console.log('handleSwipeRight:', {
      recipeId,
      recipeKeys: recipe ? Object.keys(recipe) : 'no recipe',
      hasFamilyInterest: recipe?.hasFamilyInterest,
      recipe,
    });
    const updatedRecipes = recipes.filter((r) => r.id !== recipeId);
    useDiscoveryStore.getState().setStack(updatedRecipes);

    if (recipe?.hasFamilyInterest) {
      console.log('Match found! Incrementing matchCount');
      setMatchCount((prev) => prev + 1);
    }

    const nextLikesThisTurn = likesThisTurnRef.current + 1;
    likesThisTurnRef.current = nextLikesThisTurn;

    const turnAtVote = memberTurnRef.current;
    const votePromise = submitVote(recipeId, 1)
      .then(() => {
        pendingVotesRef.current.delete(recipeId);
        ++voteRevisionRef.current;
        if (!useDiscoveryStore.getState().isConnected) {
          void refreshSession();
        }
      })
      .catch((error) => {
        pendingVotesRef.current.delete(recipeId);
        console.error('Failed to submit like vote', error);
        void refreshSession();
        if (turnAtVote === memberTurnRef.current && !isHandoffSettling()) {
          refetchSupperStack();
        }
      });
    trackPendingVote(votePromise);

    if (
      updatedRecipes.length > 0 &&
      quickVotes.enabled &&
      nextLikesThisTurn >= quickVotes.targetLikes &&
      useDiscoveryStore.getState().session?.phase !== 'converged'
    ) {
      if (isLockedTurn) {
        setQuickVotesKidCompleted(true);
        useDiscoveryStore.getState().setHandoffTurnCompleted(true);
      } else {
        setQuickVotesCheckInOpen(true);
      }
    }
  };

  const handleSwipeLeft = (recipeId: string) => {
    if (useDiscoveryStore.getState().session?.phase === 'converged') return;
    ++voteRevisionRef.current;
    pendingVotesRef.current.add(recipeId);
    const updatedRecipes = recipes.filter((r) => r.id !== recipeId);
    useDiscoveryStore.getState().setStack(updatedRecipes);

    const turnAtVote = memberTurnRef.current;
    const votePromise = submitVote(recipeId, 2)
      .then(() => {
        pendingVotesRef.current.delete(recipeId);
        ++voteRevisionRef.current;
        if (!useDiscoveryStore.getState().isConnected) {
          void refreshSession();
        }
      })
      .catch((error) => {
        pendingVotesRef.current.delete(recipeId);
        console.error('Failed to submit dislike vote', error);
        void refreshSession();
        if (turnAtVote === memberTurnRef.current && !isHandoffSettling()) {
          refetchSupperStack();
        }
      });
    trackPendingVote(votePromise);
  };

  const otherMembers = useMemo(() => {
    const activeId = (selectedMember?.id ?? selectedFamilyMemberId ?? '').toLowerCase();
    return (familyMembers ?? []).filter((m) => m.id.toLowerCase() !== activeId);
  }, [familyMembers, selectedMember, selectedFamilyMemberId]);

  const currentMember = useMemo(() => {
    if (selectedMember) return selectedMember;
    if (selectedFamilyMemberId) return { id: selectedFamilyMemberId, name: '' };
    return null;
  }, [selectedMember, selectedFamilyMemberId]);

  const handleSelectHandoffTarget = useCallback(
    (targetMember: { id: string; name: string }) => {
      const originId = selectedMember?.id ?? selectedFamilyMemberId;
      if (!originId) return;
      setHandoffLock({
        originMemberId: originId,
        participantName: targetMember.name,
        pendingTargetMemberId: targetMember.id,
      });
    },
    [selectedMember, selectedFamilyMemberId]
  );

  const handleCancelHandoffTarget = useCallback(() => {
    setQuickVotesKidCompleted(false);
    useDiscoveryStore.getState().setHandoffTurnCompleted(false);
    clearHandoffLock();
  }, []);

  const handleConfirmHandoff = useCallback(
    async (targetMember: { id: string; name: string }) => {
      const originId = handoffLock?.originMemberId ?? selectedMember?.id ?? selectedFamilyMemberId;
      if (!originId) return;
      await waitForPendingVotes();
      fetchGenerationRef.current += 1;
      await selectFamilyMember(targetMember.id);
      memberTurnRef.current += 1;
      likesThisTurnRef.current = 0;
      setQuickVotesCheckInOpen(false);
      setQuickVotesKidCompleted(false);
      useDiscoveryStore.getState().setHandoffTurnCompleted(false);
      useDiscoveryStore.getState().setStack([]);
      setMatchCount(0);
      setHandoffLock({ originMemberId: originId, participantName: targetMember.name });
    },
    [handoffLock, selectedMember, selectedFamilyMemberId, selectFamilyMember]
  );

  const handleKeepVoting = useCallback(() => {
    likesThisTurnRef.current = 0;
    setQuickVotesCheckInOpen(false);
  }, []);

  const visibleRecipes = useMemo(() => recipes.slice(0, 4), [recipes]);

  return {
    recipes,
    visibleRecipes,
    isLoading,
    matchCount,
    ownsRound,
    session,
    converged,
    familyMembers,
    selectFamilyMember,
    passThePhoneEnabled,
    handoffLock,
    isCurtainPending,
    isLockedTurn,
    pendingCurtainTarget,
    otherMembers,
    currentMember,
    quickVotesCheckInOpen,
    quickVotesKidCompleted,
    showJustPlannedBadge,
    showNudgeDialog,
    setShowNudgeDialog,
    closeNudgeDialog,
    fetchSupperStack,
    handleSwipeRight,
    handleSwipeLeft,
    handleSelectHandoffTarget,
    handleCancelHandoffTarget,
    handleConfirmHandoff,
    handleKeepVoting,
  };
}
