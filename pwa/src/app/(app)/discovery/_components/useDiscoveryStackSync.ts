'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { getDiscoveryStack } from '@/lib/api/discovery';
import { getImageUrl } from '@/lib/imageUtils';
import { useDiscoveryStore } from '@/store/discoveryStore';

const PINNED_DISCOVERY_MEAL_TYPE = 'Supper';

interface UseDiscoveryStackSyncOptions {
  selectedFamilyMemberId: string | null;
  hasHydrated: boolean;
  converged: boolean;
  recipesLength: number;
  refreshSession: () => Promise<void>;
  fetchGenerationRef: MutableRefObject<number>;
  isMountedRef: MutableRefObject<boolean>;
  voteRevisionRef: MutableRefObject<number>;
  pendingVotesRef: MutableRefObject<Set<string>>;
  onMemberSwitchReset: () => void;
}

export function useDiscoveryStackSync({
  selectedFamilyMemberId,
  hasHydrated,
  converged,
  recipesLength,
  refreshSession,
  fetchGenerationRef,
  isMountedRef,
  voteRevisionRef,
  pendingVotesRef,
  onMemberSwitchReset,
}: UseDiscoveryStackSyncOptions) {
  const setHasPendingCards = useDiscoveryStore((s) => s.setHasPendingCards);
  const fillTheGapVersion = useDiscoveryStore((s) => s.fillTheGapVersion);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const prevMemberIdRef = useRef<string | null>(selectedFamilyMemberId);
  const lastHandledFillTheGapVersionRef = useRef(0);
  const stackIsLoadedRef = useRef(false);

  const fetchSupperStack = useCallback(async () => {
    const generation = ++fetchGenerationRef.current;
    setIsLoading(true);
    setLoadError(false);
    try {
      const stack = await getDiscoveryStack(PINNED_DISCOVERY_MEAL_TYPE);
      if (!isMountedRef.current || generation !== fetchGenerationRef.current) return;
      useDiscoveryStore
        .getState()
        .setStack(stack.map((r) => ({ ...r, imageUrl: getImageUrl(`/api/recipes/${r.id}/hero`) })));
      stackIsLoadedRef.current = true;
    } catch (error) {
      console.error('Failed to fetch discovery data', error);
      if (isMountedRef.current && generation === fetchGenerationRef.current) {
        setLoadError(true);
      }
    } finally {
      if (isMountedRef.current && generation === fetchGenerationRef.current) {
        setIsLoading(false);
      }
    }
  }, [fetchGenerationRef, isMountedRef]);

  useEffect(() => {
    if (!hasHydrated || !selectedFamilyMemberId) return;

    if (prevMemberIdRef.current !== selectedFamilyMemberId) {
      prevMemberIdRef.current = selectedFamilyMemberId;
      onMemberSwitchReset();
      useDiscoveryStore.getState().setStack([]);
      setIsLoading(true);
      setLoadError(false);
    }

    let ignore = false;
    const generation = ++fetchGenerationRef.current;
    const initialize = async () => {
      setLoadError(false);
      try {
        const stack = await getDiscoveryStack(PINNED_DISCOVERY_MEAL_TYPE);
        if (ignore || !isMountedRef.current || generation !== fetchGenerationRef.current) return;
        useDiscoveryStore
          .getState()
          .setStack(
            stack.map((r) => ({ ...r, imageUrl: getImageUrl(`/api/recipes/${r.id}/hero`) }))
          );
        stackIsLoadedRef.current = true;
      } catch (error) {
        console.error('Initial discovery fetch failed', error);
        if (!ignore && isMountedRef.current && generation === fetchGenerationRef.current) {
          setLoadError(true);
        }
      } finally {
        if (!ignore && isMountedRef.current && generation === fetchGenerationRef.current) {
          setIsLoading(false);
        }
      }
    };

    const { isConnected, session: hydratedSession, sessionStatus } = useDiscoveryStore.getState();
    if (!isConnected || !hydratedSession || sessionStatus !== 'ready') {
      void refreshSession();
    }
    void initialize();
    return () => {
      ignore = true;
      fetchGenerationRef.current += 1;
    };
  }, [
    hasHydrated,
    selectedFamilyMemberId,
    refreshSession,
    fetchGenerationRef,
    isMountedRef,
    onMemberSwitchReset,
  ]);

  useEffect(() => {
    setHasPendingCards(!converged && recipesLength > 0);
    return () => setHasPendingCards(false);
  }, [recipesLength, setHasPendingCards, converged]);

  const refetchSupperStack = useCallback(
    async function refreshSupperStack(): Promise<void> {
      const voteRevision = voteRevisionRef.current;
      const generation = ++fetchGenerationRef.current;
      try {
        const rawStack = await getDiscoveryStack(PINNED_DISCOVERY_MEAL_TYPE);
        if (!isMountedRef.current || generation !== fetchGenerationRef.current) return;
        if (voteRevision !== voteRevisionRef.current) {
          void refreshSupperStack();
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

        for (const recipe of currentStack) {
          if (!freshIds.has(recipe.id)) {
            useDiscoveryStore.getState().removeFromStack(recipe.id);
          }
        }

        useDiscoveryStore.getState().setStack(freshStack);
      } catch (error) {
        console.error('Silent refetch of discovery stack failed', error);
      }
    },
    [fetchGenerationRef, isMountedRef, pendingVotesRef, voteRevisionRef]
  );

  useEffect(() => {
    if (fillTheGapVersion === 0) return;
    if (!stackIsLoadedRef.current) return;
    if (fillTheGapVersion <= lastHandledFillTheGapVersionRef.current) return;
    lastHandledFillTheGapVersionRef.current = fillTheGapVersion;
    void refetchSupperStack();
  }, [fillTheGapVersion, refetchSupperStack, recipesLength]);

  return {
    isLoading,
    loadError,
    fetchSupperStack,
    refetchSupperStack,
    prevMemberIdRef,
  };
}
