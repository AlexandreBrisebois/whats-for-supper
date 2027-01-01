'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { submitVote } from '@/lib/api/discovery';
import {
  DEFAULT_QUICK_VOTES_SETTINGS,
  readQuickVotesSettings,
  type QuickVotesSettings,
} from '@/lib/api/quick-votes';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamily } from '@/hooks/useFamily';
import { isHandoffSettling, trackPendingVote } from '@/lib/discovery/passThePhone';
import { useDiscoveryStackSync } from './useDiscoveryStackSync';
import { useDiscoveryHandoff } from './useDiscoveryHandoff';

export function useDiscoveryController() {
  const recipes = useDiscoveryStore((s) => s.discoveryStack);
  const ownsRound = useDiscoveryStore((s) => s.session?.phase === 'collecting');
  const session = useDiscoveryStore((s) => s.session);
  const converged = session?.phase === 'converged';
  const refreshSession = useDiscoveryStore((s) => s.refreshSession);
  const {
    selectedFamilyMemberId,
    _hasHydrated,
    familyMembers,
    selectedMember,
    selectFamilyMember,
  } = useFamily();

  const [showNudgeDialog, setShowNudgeDialog] = useState(false);
  const closeNudgeDialog = useCallback(() => setShowNudgeDialog(false), []);
  const [matchCount, setMatchCount] = useState(0);
  const [quickVotes, setQuickVotes] = useState<QuickVotesSettings>(DEFAULT_QUICK_VOTES_SETTINGS);
  const [quickVotesCheckInOpen, setQuickVotesCheckInOpen] = useState(false);
  const [quickVotesKidCompleted, setQuickVotesKidCompleted] = useState(false);

  const isMountedRef = useRef(true);
  const likesThisTurnRef = useRef(0);
  const memberTurnRef = useRef(0);
  const fetchGenerationRef = useRef(0);
  const voteRevisionRef = useRef(0);
  const pendingVotesRef = useRef(new Set<string>());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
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
      useDiscoveryStore.getState().setRestoreQuickVotesCheckIn(false);
    };
  }, []);

  const resetTurnState = useCallback(() => {
    const shouldRestoreCheckIn = useDiscoveryStore.getState().restoreQuickVotesCheckIn;
    if (shouldRestoreCheckIn) {
      useDiscoveryStore.getState().setRestoreQuickVotesCheckIn(false);
    }
    memberTurnRef.current += 1;
    likesThisTurnRef.current = 0;
    setQuickVotesCheckInOpen(shouldRestoreCheckIn);
    setQuickVotesKidCompleted(false);
    useDiscoveryStore.getState().setHandoffTurnCompleted(false);
    setMatchCount(0);
  }, []);

  const { isLoading, loadError, fetchSupperStack, refetchSupperStack, prevMemberIdRef } =
    useDiscoveryStackSync({
      selectedFamilyMemberId,
      hasHydrated: _hasHydrated,
      converged,
      recipesLength: recipes.length,
      refreshSession,
      fetchGenerationRef,
      isMountedRef,
      voteRevisionRef,
      pendingVotesRef,
      onMemberSwitchReset: resetTurnState,
    });

  const handleCancelReset = useCallback(() => {
    setQuickVotesKidCompleted(false);
  }, []);

  const {
    passThePhoneEnabled,
    handoffLock,
    isCurtainPending,
    isLockedTurn,
    pendingCurtainTarget,
    otherMembers,
    currentMember,
    handoffReturnError,
    handleSelectHandoffTarget,
    handleCancelHandoffTarget,
    handleConfirmHandoff,
  } = useDiscoveryHandoff({
    familyMembers,
    selectedMember,
    selectedFamilyMemberId,
    selectFamilyMember,
    fetchGenerationRef,
    isMountedRef,
    prevMemberIdRef,
    quickVotesCheckInOpen,
    hasRecipes: recipes.length > 0,
    onCancelReset: handleCancelReset,
    onSameMemberReset: resetTurnState,
  });

  const dispatchVote = useCallback(
    (recipeId: string, voteType: 1 | 2, errorMessage: string) => {
      const turnAtVote = memberTurnRef.current;
      const votePromise = submitVote(recipeId, voteType)
        .then(() => {
          pendingVotesRef.current.delete(recipeId);
          ++voteRevisionRef.current;
          if (!useDiscoveryStore.getState().isConnected) {
            void refreshSession();
          }
        })
        .catch((error) => {
          pendingVotesRef.current.delete(recipeId);
          console.error(errorMessage, error);
          void refreshSession();
          if (
            isMountedRef.current &&
            turnAtVote === memberTurnRef.current &&
            !isHandoffSettling()
          ) {
            void refetchSupperStack();
          }
        });
      trackPendingVote(votePromise);
    },
    [refreshSession, refetchSupperStack]
  );

  const handleSwipeRight = useCallback(
    (recipeId: string) => {
      const store = useDiscoveryStore.getState();
      if (store.session?.phase === 'converged') return;
      ++voteRevisionRef.current;
      pendingVotesRef.current.add(recipeId);
      const currentStack = store.discoveryStack;
      const recipe = currentStack.find((r) => r.id === recipeId);
      const updatedRecipes = currentStack.filter((r) => r.id !== recipeId);
      store.setStack(updatedRecipes);

      const requiredLikes = store.session?.consensusThreshold;
      if (recipe && requiredLikes != null && recipe.voteCount + 1 >= requiredLikes) {
        setMatchCount((prev) => prev + 1);
      }

      const nextLikesThisTurn = likesThisTurnRef.current + 1;
      likesThisTurnRef.current = nextLikesThisTurn;

      dispatchVote(recipeId, 1, 'Failed to submit like vote');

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
    },
    [dispatchVote, isLockedTurn, quickVotes.enabled, quickVotes.targetLikes]
  );

  const handleSwipeLeft = useCallback(
    (recipeId: string) => {
      const store = useDiscoveryStore.getState();
      if (store.session?.phase === 'converged') return;
      ++voteRevisionRef.current;
      pendingVotesRef.current.add(recipeId);
      const updatedRecipes = store.discoveryStack.filter((r) => r.id !== recipeId);
      store.setStack(updatedRecipes);

      dispatchVote(recipeId, 2, 'Failed to submit dislike vote');
    },
    [dispatchVote]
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
    loadError,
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
    handoffReturnError,
    quickVotesCheckInOpen,
    quickVotesKidCompleted,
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
