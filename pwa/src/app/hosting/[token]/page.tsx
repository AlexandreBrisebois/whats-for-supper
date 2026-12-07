'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import type { Locale } from '@/lib/i18n';
import { tWithVars } from '@/locales';
import {
  createHostingGuestClient,
  GuestDemoResetError,
  HostingGuestApiError,
  type HostingGuestDish,
  type HostingGuestView,
  type HostingGuestVoteChoice,
  type HostingHandoffGrant,
} from '@/lib/api/hosting-guest';
import {
  formatHostingDate,
  HostingGuestShell,
  resolveInitialGuestLocale,
  resolveOccasionTitle,
} from '@/components/hosting/HostingGuestShell';
import { HostingWelcomeCard } from '@/components/hosting/HostingWelcomeCard';
import { HostingVoteCard } from '@/components/hosting/HostingVoteCard';
import { HostingVoteReview } from '@/components/hosting/HostingVoteReview';
import { HostingMenuRevealCard } from '@/components/hosting/HostingMenuRevealCard';
import {
  HostingBorrowedTurnComplete,
  HostingBorrowedTurnDock,
  HostingPassThePhone,
} from '@/components/hosting/HostingPassThePhone';

interface QueuedVoteMutation {
  recipeId: string;
  vote: HostingGuestVoteChoice;
  mutationId: string;
  attempts: number;
}

type QueuedBorrowedMutation =
  | {
      kind: 'dietary';
      dietaryRestrictions: string | null;
      mutationId: string;
      grant: string;
      attempts: number;
    }
  | {
      kind: 'vote';
      recipeId: string;
      vote: HostingGuestVoteChoice;
      mutationId: string;
      grant: string;
      attempts: number;
    };

interface BorrowedTurnState {
  grant: HostingHandoffGrant;
  dishes: HostingGuestDish[];
  currentDishIndex: number;
  completed: boolean;
}

function createMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isGrantExpired(expiresAtUtc: string): boolean {
  if (!expiresAtUtc) return false;
  const expiresMs = Date.parse(expiresAtUtc);
  return Number.isFinite(expiresMs) && Date.now() >= expiresMs;
}

export default function HostingGuestPage() {
  const params = useParams<{ token?: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';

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
  const [savingBanner, setSavingBanner] = useState(false);

  const voteQueueRef = useRef<QueuedVoteMutation[]>([]);
  const processingRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryResolveRef = useRef<(() => void) | null>(null);

  const borrowedQueueRef = useRef<QueuedBorrowedMutation[]>([]);
  const borrowedProcessingRef = useRef(false);
  const borrowedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const borrowedRetryResolveRef = useRef<(() => void) | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightVisibilityRefreshRef = useRef(false);
  const mountedRef = useRef(true);

  const guestClient = useMemo(() => createHostingGuestClient(), []);

  const clearOwnerQueueAndTimers = useCallback(() => {
    voteQueueRef.current = [];
    processingRef.current = false;
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    const resolvePending = retryResolveRef.current;
    retryResolveRef.current = null;
    resolvePending?.();
    if (mountedRef.current && borrowedQueueRef.current.length === 0) {
      setSavingBanner(false);
    }
  }, []);

  const clearBorrowedQueueAndTimers = useCallback(() => {
    borrowedQueueRef.current = [];
    borrowedProcessingRef.current = false;
    if (borrowedRetryTimerRef.current !== null) {
      clearTimeout(borrowedRetryTimerRef.current);
      borrowedRetryTimerRef.current = null;
    }
    const resolvePending = borrowedRetryResolveRef.current;
    borrowedRetryResolveRef.current = null;
    resolvePending?.();
    if (mountedRef.current && voteQueueRef.current.length === 0) {
      setSavingBanner(false);
    }
  }, []);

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
      if (retryTimerRef.current !== null) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      if (borrowedRetryTimerRef.current !== null) {
        clearTimeout(borrowedRetryTimerRef.current);
        borrowedRetryTimerRef.current = null;
      }
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      const resolvePending = retryResolveRef.current;
      retryResolveRef.current = null;
      resolvePending?.();
      const resolveBorrowed = borrowedRetryResolveRef.current;
      borrowedRetryResolveRef.current = null;
      resolveBorrowed?.();
    };
  }, [applyLoadedView, guestClient, token]);

  useEffect(() => {
    if (loadState !== 'ready' || !token) return;

    const refreshIfIdle = () => {
      if (!mountedRef.current || inFlightVisibilityRefreshRef.current) return;
      if (
        voteQueueRef.current.length > 0 ||
        processingRef.current ||
        borrowedQueueRef.current.length > 0 ||
        borrowedProcessingRef.current ||
        borrowedTurn !== null
      ) {
        return;
      }
      inFlightVisibilityRefreshRef.current = true;
      void guestClient
        .getInvitation(token)
        .then((loaded) => {
          if (
            !mountedRef.current ||
            voteQueueRef.current.length > 0 ||
            processingRef.current ||
            borrowedQueueRef.current.length > 0 ||
            borrowedProcessingRef.current ||
            borrowedTurn !== null
          ) {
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
  }, [applyLoadedView, borrowedTurn, guestClient, loadState, token]);

  const flushVoteQueue = useCallback(async () => {
    if (processingRef.current || !mountedRef.current || !token) return;
    processingRef.current = true;

    try {
      while (voteQueueRef.current.length > 0 && mountedRef.current) {
        const head = voteQueueRef.current[0];
        if (!head) break;

        try {
          await guestClient.castVote(token, head.recipeId, head.vote, head.mutationId);
          if (!mountedRef.current) return;
          voteQueueRef.current.shift();
          if (voteQueueRef.current.length === 0 && borrowedQueueRef.current.length === 0) {
            setSavingBanner(false);
          }
        } catch (err) {
          if (!mountedRef.current) return;

          if (err instanceof GuestDemoResetError) {
            clearOwnerQueueAndTimers();
            clearBorrowedQueueAndTimers();
            setBorrowedTurn(null);
            setShowPassChooser(false);
            void reloadInvitation();
            return;
          }

          if (err instanceof HostingGuestApiError) {
            if (err.status === 409 || err.status === 410) {
              clearOwnerQueueAndTimers();
              clearBorrowedQueueAndTimers();
              setBorrowedTurn(null);
              setShowPassChooser(false);
              void reloadInvitation();
              return;
            }
            if (err.status === 404 || err.status === 400) {
              voteQueueRef.current.shift();
              continue;
            }
          }

          head.attempts += 1;
          if (head.attempts >= 2) {
            setSavingBanner(true);
          }

          const delayMs = Math.min(2000 * head.attempts, 5000);
          await new Promise<void>((resolve) => {
            retryResolveRef.current = resolve;
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              retryResolveRef.current = null;
              resolve();
            }, delayMs);
          });
        }
      }
    } finally {
      processingRef.current = false;
    }
  }, [clearBorrowedQueueAndTimers, clearOwnerQueueAndTimers, guestClient, reloadInvitation, token]);

  const flushBorrowedQueue = useCallback(async () => {
    if (borrowedProcessingRef.current || !mountedRef.current || !token) return;
    borrowedProcessingRef.current = true;

    try {
      while (borrowedQueueRef.current.length > 0 && mountedRef.current) {
        const head = borrowedQueueRef.current[0];
        if (!head) break;

        try {
          if (head.kind === 'dietary') {
            await guestClient.saveGuestDietaryRestrictions(
              token,
              {
                dietaryRestrictions: head.dietaryRestrictions,
                mutationId: head.mutationId,
              },
              head.grant
            );
          } else {
            await guestClient.castVote(
              token,
              head.recipeId,
              head.vote,
              head.mutationId,
              head.grant
            );
          }

          if (!mountedRef.current) return;
          borrowedQueueRef.current.shift();
          if (voteQueueRef.current.length === 0 && borrowedQueueRef.current.length === 0) {
            setSavingBanner(false);
          }
        } catch (err) {
          if (!mountedRef.current) return;

          if (err instanceof GuestDemoResetError) {
            clearOwnerQueueAndTimers();
            clearBorrowedQueueAndTimers();
            setBorrowedTurn(null);
            setShowPassChooser(false);
            void reloadInvitation();
            return;
          }

          if (err instanceof HostingGuestApiError) {
            // Target removed or grant expired: return quietly to owner's wrap-up without error modal
            if (err.status === 403 || err.status === 410) {
              clearBorrowedQueueAndTimers();
              setBorrowedTurn(null);
              setShowPassChooser(false);
              void reloadInvitation();
              return;
            }
            if (err.status === 409) {
              if (head.kind === 'dietary' && err.code !== 'OCCASION_CHOSEN') {
                borrowedQueueRef.current.shift();
                continue;
              }
              clearOwnerQueueAndTimers();
              clearBorrowedQueueAndTimers();
              setBorrowedTurn(null);
              setShowPassChooser(false);
              void reloadInvitation();
              return;
            }
            if (err.status === 404 || err.status === 400) {
              borrowedQueueRef.current.shift();
              continue;
            }
          }

          head.attempts += 1;
          if (head.attempts >= 2) {
            setSavingBanner(true);
          }

          const delayMs = Math.min(2000 * head.attempts, 5000);
          await new Promise<void>((resolve) => {
            borrowedRetryResolveRef.current = resolve;
            borrowedRetryTimerRef.current = setTimeout(() => {
              borrowedRetryTimerRef.current = null;
              borrowedRetryResolveRef.current = null;
              resolve();
            }, delayMs);
          });
        }
      }
    } finally {
      borrowedProcessingRef.current = false;
    }
  }, [clearBorrowedQueueAndTimers, clearOwnerQueueAndTimers, guestClient, reloadInvitation, token]);

  const activeOwnerDishes = useMemo(() => {
    if (!view) return [];
    if (!votingSubsetIds) return view.dishes;
    const subset = new Set(votingSubsetIds);
    return view.dishes.filter((dish) => subset.has(dish.recipeId));
  }, [view, votingSubsetIds]);

  const handleVote = useCallback(
    (recipeId: string, vote: HostingGuestVoteChoice) => {
      if (!view) return;

      const updatedDishes = view.dishes.map((dish) =>
        dish.recipeId === recipeId ? { ...dish, myVote: vote } : dish
      );
      const updatedNewDishIds = view.newDishIds.filter((id) => id !== recipeId);
      const updatedActiveDishes = votingSubsetIds
        ? updatedDishes.filter((d) => votingSubsetIds.includes(d.recipeId))
        : updatedDishes;

      const nextUnvotedAfterCurrent = updatedActiveDishes.findIndex(
        (dish, idx) => idx > currentDishIndex && dish.myVote === null
      );
      const anyUnvoted =
        nextUnvotedAfterCurrent !== -1
          ? nextUnvotedAfterCurrent
          : updatedActiveDishes.findIndex((dish) => dish.myVote === null);

      const finishedCurrentList = anyUnvoted === -1;

      setView({
        ...view,
        me: {
          ...view.me,
          hasVoted: true,
          hasCompletedOnce: view.me.hasCompletedOnce || finishedCurrentList,
        },
        dishes: updatedDishes,
        newDishIds: updatedNewDishIds,
      });

      if (finishedCurrentList) {
        setCompletedAll(true);
        setVotingSubsetIds(null);
        setCurrentDishIndex(updatedDishes.length);
      } else {
        setCurrentDishIndex(anyUnvoted);
      }

      voteQueueRef.current.push({
        recipeId,
        vote,
        mutationId: createMutationId(),
        attempts: 0,
      });
      void flushVoteQueue();
    },
    [currentDishIndex, flushVoteQueue, view, votingSubsetIds]
  );

  const handleReviewVoteUpdate = useCallback(
    (recipeId: string, vote: HostingGuestVoteChoice) => {
      if (!view) return;
      const current = view.dishes.find((d) => d.recipeId === recipeId);
      if (current?.myVote === vote) return;

      const updatedDishes = view.dishes.map((dish) =>
        dish.recipeId === recipeId ? { ...dish, myVote: vote } : dish
      );
      const updatedNewDishIds = view.newDishIds.filter((id) => id !== recipeId);

      setView({
        ...view,
        me: { ...view.me, hasVoted: true },
        dishes: updatedDishes,
        newDishIds: updatedNewDishIds,
      });

      voteQueueRef.current.push({
        recipeId,
        vote,
        mutationId: createMutationId(),
        attempts: 0,
      });
      void flushVoteQueue();
    },
    [flushVoteQueue, view]
  );

  const handleSaveOwnerDietary = useCallback(
    async (dietaryRestrictions: string | null) => {
      if (!token) return;
      try {
        const result = await guestClient.saveGuestDietaryRestrictions(token, {
          dietaryRestrictions,
          mutationId: createMutationId(),
        });
        if (!mountedRef.current) return;
        setView((prev) =>
          prev
            ? {
                ...prev,
                me: {
                  ...prev.me,
                  dietaryRestrictions: result.dietaryRestrictions,
                },
              }
            : prev
        );
      } catch (err) {
        if (
          err instanceof GuestDemoResetError ||
          (err instanceof HostingGuestApiError && (err.status === 409 || err.status === 410))
        ) {
          clearOwnerQueueAndTimers();
          clearBorrowedQueueAndTimers();
          setBorrowedTurn(null);
          setShowPassChooser(false);
          void reloadInvitation();
          return;
        }
        throw err;
      }
    },
    [clearBorrowedQueueAndTimers, clearOwnerQueueAndTimers, guestClient, reloadInvitation, token]
  );

  const handleVoteNewDishes = useCallback(() => {
    if (!view || view.newDishIds.length === 0) return;
    setWelcomeBackToast(null);
    setVotingSubsetIds(view.newDishIds);
    setCurrentDishIndex(0);
    setCompletedAll(false);
    setShowPassChooser(false);
  }, [view]);

  const handleRequestHandoff = useCallback(
    async (participantId: string): Promise<HostingHandoffGrant> => {
      try {
        return await guestClient.startGuestHandoff(token, {
          participantId,
          mutationId: createMutationId(),
        });
      } catch (err) {
        if (
          err instanceof GuestDemoResetError ||
          (err instanceof HostingGuestApiError &&
            (err.status === 410 || err.code === 'OCCASION_CHOSEN'))
        ) {
          void reloadInvitation();
        }
        throw err;
      }
    },
    [guestClient, reloadInvitation, token]
  );

  const handleCreatePlusOne = useCallback(
    async (input: {
      name: string;
      dietaryRestrictions: string | null;
      mutationId: string;
    }): Promise<HostingHandoffGrant> => {
      try {
        const grant = await guestClient.createGuestPlusOne(token, input);
        if (mountedRef.current) {
          setView((prev) => {
            if (!prev) return prev;
            if (prev.otherGuests.some((g) => g.participantId === grant.targetParticipantId)) {
              return prev;
            }
            return {
              ...prev,
              otherGuests: [
                ...prev.otherGuests,
                {
                  participantId: grant.targetParticipantId,
                  name: grant.targetName,
                  voted: false,
                },
              ],
            };
          });
        }
        return grant;
      } catch (err) {
        if (
          err instanceof GuestDemoResetError ||
          (err instanceof HostingGuestApiError &&
            (err.status === 410 || err.code === 'OCCASION_CHOSEN'))
        ) {
          void reloadInvitation();
        }
        throw err;
      }
    },
    [guestClient, reloadInvitation, token]
  );

  const handleConfirmBorrowedTurn = useCallback(
    (grant: HostingHandoffGrant, dietaryRestrictions: string | null) => {
      if (!view) return;
      if (isGrantExpired(grant.expiresAtUtc)) {
        setShowPassChooser(false);
        void reloadInvitation();
        return;
      }

      const unvotedSet = new Set(grant.unvotedRecipeIds);
      const borrowedDishes = view.dishes
        .filter((dish) => unvotedSet.has(dish.recipeId))
        .map((dish) => ({ ...dish, myVote: null as HostingGuestVoteChoice | null }));

      clearBorrowedQueueAndTimers();
      setWelcomeBackToast(null);
      setShowPassChooser(false);

      if (!grant.hasDietaryRestrictions && dietaryRestrictions !== null) {
        borrowedQueueRef.current.push({
          kind: 'dietary',
          dietaryRestrictions,
          mutationId: createMutationId(),
          grant: grant.grant,
          attempts: 0,
        });
        void flushBorrowedQueue();
      }

      setBorrowedTurn({
        grant,
        dishes: borrowedDishes,
        currentDishIndex: 0,
        completed: borrowedDishes.length === 0,
      });
    },
    [clearBorrowedQueueAndTimers, flushBorrowedQueue, reloadInvitation, view]
  );

  const handleBorrowedVote = useCallback(
    (recipeId: string, vote: HostingGuestVoteChoice) => {
      if (!borrowedTurn) return;
      if (isGrantExpired(borrowedTurn.grant.expiresAtUtc)) {
        clearBorrowedQueueAndTimers();
        setBorrowedTurn(null);
        void reloadInvitation();
        return;
      }

      const updatedDishes = borrowedTurn.dishes.map((dish) =>
        dish.recipeId === recipeId ? { ...dish, myVote: vote } : dish
      );
      const nextUnvotedAfterCurrent = updatedDishes.findIndex(
        (dish, idx) => idx > borrowedTurn.currentDishIndex && dish.myVote === null
      );
      const anyUnvoted =
        nextUnvotedAfterCurrent !== -1
          ? nextUnvotedAfterCurrent
          : updatedDishes.findIndex((dish) => dish.myVote === null);

      const finished = anyUnvoted === -1;

      setBorrowedTurn({
        ...borrowedTurn,
        dishes: updatedDishes,
        currentDishIndex: finished ? updatedDishes.length : anyUnvoted,
        completed: finished,
      });

      borrowedQueueRef.current.push({
        kind: 'vote',
        recipeId,
        vote,
        mutationId: createMutationId(),
        grant: borrowedTurn.grant.grant,
        attempts: 0,
      });
      void flushBorrowedQueue();
    },
    [borrowedTurn, clearBorrowedQueueAndTimers, flushBorrowedQueue, reloadInvitation]
  );

  const handleReturnToOwner = useCallback(() => {
    if (!view || !borrowedTurn) return;
    const ownerName = view.me.name;
    const guestName = borrowedTurn.grant.targetName;

    setBorrowedTurn(null);
    setShowPassChooser(false);
    setCompletedAll(true);
    showToast(
      tWithVars(
        'hostingGuest.passThePhone.welcomeBackToast',
        "Welcome back, {{owner}} — {{guest}}'s votes are saved.",
        { owner: ownerName, guest: guestName },
        locale
      )
    );
    void reloadInvitation();
  }, [borrowedTurn, locale, reloadInvitation, showToast, view]);

  if (loadState === 'loading' || (!view && loadState !== 'error')) {
    return <HostingGuestShell status="loading" locale={locale} onLocaleChange={setLocale} />;
  }

  if (loadState === 'error' || !view) {
    return (
      <HostingGuestShell
        status="error"
        locale={locale}
        onLocaleChange={setLocale}
        onRetry={() => {
          setLoadState('loading');
          void reloadInvitation();
        }}
      />
    );
  }

  if (view.state === 'expired') {
    return (
      <HostingGuestShell
        status="expired"
        locale={locale}
        onLocaleChange={setLocale}
        expiredContext={{
          reason: view.expiredReason ?? 'notActive',
          occasionTitle: view.occasion.title,
          supperDate: view.occasion.supperDate,
        }}
      />
    );
  }

  if (view.state === 'menuReveal' && view.menu) {
    return (
      <HostingGuestShell status="ready" locale={locale} onLocaleChange={setLocale}>
        <HostingMenuRevealCard
          menu={view.menu}
          occasionTitle={view.occasion.title}
          supperDate={view.occasion.supperDate}
          dateChanged={view.occasion.dateChanged}
          dietaryRestrictions={view.me.dietaryRestrictions}
          locale={locale}
          onSaveDietaryRestrictions={handleSaveOwnerDietary}
        />
      </HostingGuestShell>
    );
  }

  if (view.dishes.length === 0) {
    return (
      <HostingGuestShell
        status="empty"
        locale={locale}
        onLocaleChange={setLocale}
        onRefresh={() => void reloadInvitation()}
        emptyContext={{
          guestName: view.me.name,
          occasionTitle: view.occasion.title,
        }}
      />
    );
  }

  const occasionTitle = resolveOccasionTitle(view.occasion.title, locale);
  const formattedDate = formatHostingDate(view.occasion.supperDate, locale);
  const contextLabel = `${occasionTitle} · ${formattedDate}`;

  if (borrowedTurn) {
    return (
      <HostingGuestShell
        status="ready"
        locale={locale}
        onLocaleChange={setLocale}
        fillViewport={!borrowedTurn.completed}
        topSlot={
          <HostingBorrowedTurnDock
            guestName={borrowedTurn.grant.targetName}
            ownerName={view.me.name}
            hasRemainingDishes={!borrowedTurn.completed}
            locale={locale}
            onReturnToOwner={handleReturnToOwner}
          />
        }
      >
        {borrowedTurn.completed ? (
          <HostingBorrowedTurnComplete
            guestName={borrowedTurn.grant.targetName}
            savingBanner={savingBanner}
            locale={locale}
          />
        ) : (
          <HostingVoteCard
            dishes={borrowedTurn.dishes}
            currentIndex={borrowedTurn.currentDishIndex}
            onVote={handleBorrowedVote}
            contextLabel={contextLabel}
            dateChanged={view.occasion.dateChanged}
            locale={locale}
            savingBanner={savingBanner}
          />
        )}
      </HostingGuestShell>
    );
  }

  return (
    <HostingGuestShell
      status="ready"
      locale={locale}
      onLocaleChange={setLocale}
      fillViewport={!showWelcome && !showPassChooser && !completedAll}
      toastMessage={welcomeBackToast}
    >
      {showWelcome ? (
        <HostingWelcomeCard
          guestName={view.me.name}
          occasionTitle={occasionTitle}
          supperDate={view.occasion.supperDate}
          dateChanged={view.occasion.dateChanged}
          dishCount={view.dishes.length}
          locale={locale}
          onStartVoting={() => setShowWelcome(false)}
        />
      ) : showPassChooser ? (
        <HostingPassThePhone
          ownerName={view.me.name}
          otherGuests={view.otherGuests}
          locale={locale}
          onBack={() => setShowPassChooser(false)}
          onRequestHandoff={handleRequestHandoff}
          onCreatePlusOne={handleCreatePlusOne}
          onConfirmTurn={handleConfirmBorrowedTurn}
        />
      ) : completedAll ? (
        <HostingVoteReview
          guestName={view.me.name}
          dietaryRestrictions={view.me.dietaryRestrictions}
          dishes={view.dishes}
          newDishIds={view.newDishIds}
          savingBanner={savingBanner}
          locale={locale}
          onSaveDietaryRestrictions={handleSaveOwnerDietary}
          onUpdateVote={handleReviewVoteUpdate}
          onVoteNewDishes={handleVoteNewDishes}
          onPassThePhone={() => {
            setWelcomeBackToast(null);
            setShowPassChooser(true);
          }}
        />
      ) : (
        <HostingVoteCard
          dishes={activeOwnerDishes}
          currentIndex={currentDishIndex}
          onVote={handleVote}
          contextLabel={contextLabel}
          dateChanged={view.occasion.dateChanged}
          locale={locale}
          savingBanner={savingBanner}
        />
      )}
    </HostingGuestShell>
  );
}
