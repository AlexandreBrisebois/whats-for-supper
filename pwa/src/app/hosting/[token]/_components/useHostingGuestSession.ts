import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Locale } from '@/lib/i18n';
import { createHostingGuestClient, type HostingGuestView } from '@/lib/api/hosting-guest';
import { resolveInitialGuestLocale } from '@/components/hosting/HostingGuestShell';
import type { BorrowedTurnState } from './guestTypes';
import { useGuestMutationQueues } from './useGuestMutationQueues';
import { useOwnerVotingActions } from './useOwnerVotingActions';
import { useBorrowedTurn } from './useBorrowedTurn';

export function useHostingGuestSession(token: string) {
  const [locale, setLocale] = useState<Locale>(() => resolveInitialGuestLocale());
  const [view, setView] = useState<HostingGuestView | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'error' | 'ready'>(() =>
    token ? 'loading' : 'error'
  );
  const [showWelcome, setShowWelcome] = useState(false);
  const [votingSubsetIds, setVotingSubsetIds] = useState<string[] | null>(null);
  const [currentDishIndex, setCurrentDishIndex] = useState(0);
  const [completedAll, setCompletedAll] = useState(false);
  const [showPassChooser, setShowPassChooser] = useState(false);
  const [borrowedTurn, setBorrowedTurn] = useState<BorrowedTurnState | null>(null);
  const [welcomeBackToast, setWelcomeBackToast] = useState<string | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightVisibilityRefreshRef = useRef(false);
  const mountedRef = useRef(true);
  const reloadInvitationRef = useRef<() => Promise<void>>(async () => {});

  const guestClient = useMemo(() => createHostingGuestClient(), []);

  const clearBorrowedUi = useCallback(() => {
    setBorrowedTurn(null);
    setShowPassChooser(false);
  }, []);

  const {
    savingBanner,
    clearOwnerQueueAndTimers,
    clearBorrowedQueueAndTimers,
    cleanupTimersOnUnmount,
    hasPendingMutations,
    enqueueOwnerVote,
    enqueueBorrowedDietary,
    enqueueBorrowedVote,
  } = useGuestMutationQueues({
    token,
    guestClient,
    mountedRef,
    reloadInvitationRef,
    onClearBorrowedUi: clearBorrowedUi,
  });

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setWelcomeBackToast(message);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      if (mountedRef.current) {
        setWelcomeBackToast(null);
      }
    }, 5000);
  }, []);

  const applyLoadedView = useCallback(
    (loaded: HostingGuestView) => {
      setView(loaded);
      setLoadState('ready');
      setVotingSubsetIds(null);

      if (loaded.state !== 'voting') {
        clearOwnerQueueAndTimers();
        clearBorrowedQueueAndTimers();
      }

      if (loaded.state !== 'voting' || loaded.dishes.length === 0) {
        setShowWelcome(false);
        setCompletedAll(false);
        setShowPassChooser(false);
        setBorrowedTurn(null);
        return;
      }

      if (loaded.me.hasCompletedOnce) {
        setShowWelcome(false);
        setCompletedAll(true);
        setCurrentDishIndex(loaded.dishes.length);
        return;
      }

      const firstUnvotedIndex = loaded.dishes.findIndex((dish) => dish.myVote === null);
      if (firstUnvotedIndex === -1) {
        setShowWelcome(false);
        setCompletedAll(true);
        setCurrentDishIndex(loaded.dishes.length);
        return;
      }

      setCompletedAll(false);
      setCurrentDishIndex(firstUnvotedIndex);
      setShowWelcome(!loaded.me.hasVoted);
    },
    [clearBorrowedQueueAndTimers, clearOwnerQueueAndTimers]
  );

  const reloadInvitation = useCallback(async () => {
    if (!token) {
      setLoadState('error');
      return;
    }
    try {
      const loaded = await guestClient.getInvitation(token);
      if (!mountedRef.current) return;
      applyLoadedView(loaded);
    } catch {
      if (!mountedRef.current) return;
      setLoadState('error');
    }
  }, [applyLoadedView, guestClient, token]);

  useEffect(() => {
    reloadInvitationRef.current = reloadInvitation;
  }, [reloadInvitation]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    async function loadInitial() {
      if (!token) return;
      try {
        const loaded = await guestClient.getInvitation(token);
        if (cancelled || !mountedRef.current) return;
        applyLoadedView(loaded);
      } catch {
        if (cancelled || !mountedRef.current) return;
        setLoadState('error');
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      cleanupTimersOnUnmount();
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, [applyLoadedView, cleanupTimersOnUnmount, guestClient, token]);

  useEffect(() => {
    if (loadState !== 'ready' || !token) return;

    const refreshIfIdle = () => {
      if (!mountedRef.current || inFlightVisibilityRefreshRef.current) return;
      if (hasPendingMutations() || borrowedTurn !== null) {
        return;
      }
      inFlightVisibilityRefreshRef.current = true;
      void guestClient
        .getInvitation(token)
        .then((loaded) => {
          if (!mountedRef.current || hasPendingMutations() || borrowedTurn !== null) {
            return;
          }
          applyLoadedView(loaded);
        })
        .catch(() => {
          // Transient background refresh failures leave the current guest view intact.
        })
        .finally(() => {
          inFlightVisibilityRefreshRef.current = false;
        });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshIfIdle();
      }
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        refreshIfIdle();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [applyLoadedView, borrowedTurn, guestClient, hasPendingMutations, loadState, token]);

  const ownerActions = useOwnerVotingActions({
    token,
    view,
    votingSubsetIds,
    currentDishIndex,
    guestClient,
    mountedRef,
    setView,
    setVotingSubsetIds,
    setCurrentDishIndex,
    setCompletedAll,
    setShowPassChooser,
    setWelcomeBackToast,
    enqueueOwnerVote,
    clearOwnerQueueAndTimers,
    clearBorrowedQueueAndTimers,
    clearBorrowedUi,
    reloadInvitation,
  });

  const borrowedActions = useBorrowedTurn({
    token,
    locale,
    view,
    borrowedTurn,
    guestClient,
    mountedRef,
    setView,
    setShowPassChooser,
    setBorrowedTurn,
    setCompletedAll,
    setWelcomeBackToast,
    clearBorrowedQueueAndTimers,
    enqueueBorrowedDietary,
    enqueueBorrowedVote,
    showToast,
    reloadInvitation,
  });

  const handleRetryLoad = useCallback(() => {
    setLoadState('loading');
    void reloadInvitation();
  }, [reloadInvitation]);

  const handleOpenPassChooser = useCallback(() => {
    setWelcomeBackToast(null);
    setShowPassChooser(true);
  }, []);

  return {
    locale,
    setLocale,
    view,
    loadState,
    showWelcome,
    setShowWelcome,
    currentDishIndex,
    completedAll,
    showPassChooser,
    setShowPassChooser,
    borrowedTurn,
    welcomeBackToast,
    savingBanner,
    reloadInvitation,
    handleRetryLoad,
    handleOpenPassChooser,
    ...ownerActions,
    ...borrowedActions,
  };
}
