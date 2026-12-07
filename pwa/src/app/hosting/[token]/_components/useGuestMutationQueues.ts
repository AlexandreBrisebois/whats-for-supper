import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import {
  GuestDemoResetError,
  HostingGuestApiError,
  type HostingGuestClient,
  type HostingGuestVoteChoice,
} from '@/lib/api/hosting-guest';
import {
  clearRetryTimer,
  createMutationId,
  waitBackoff,
  type QueuedBorrowedMutation,
  type QueuedVoteMutation,
} from './guestTypes';

interface UseGuestMutationQueuesParams {
  token: string;
  guestClient: HostingGuestClient;
  mountedRef: MutableRefObject<boolean>;
  reloadInvitationRef: MutableRefObject<() => Promise<void>>;
  onClearBorrowedUi: () => void;
}

export function useGuestMutationQueues({
  token,
  guestClient,
  mountedRef,
  reloadInvitationRef,
  onClearBorrowedUi,
}: UseGuestMutationQueuesParams) {
  const [savingBanner, setSavingBanner] = useState(false);

  const voteQueueRef = useRef<QueuedVoteMutation[]>([]);
  const processingRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryResolveRef = useRef<(() => void) | null>(null);

  const borrowedQueueRef = useRef<QueuedBorrowedMutation[]>([]);
  const borrowedProcessingRef = useRef(false);
  const borrowedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const borrowedRetryResolveRef = useRef<(() => void) | null>(null);

  const clearOwnerQueueAndTimers = useCallback(() => {
    voteQueueRef.current = [];
    processingRef.current = false;
    clearRetryTimer(retryTimerRef, retryResolveRef);
    if (mountedRef.current && borrowedQueueRef.current.length === 0) {
      setSavingBanner(false);
    }
  }, [mountedRef]);

  const clearBorrowedQueueAndTimers = useCallback(() => {
    borrowedQueueRef.current = [];
    borrowedProcessingRef.current = false;
    clearRetryTimer(borrowedRetryTimerRef, borrowedRetryResolveRef);
    if (mountedRef.current && voteQueueRef.current.length === 0) {
      setSavingBanner(false);
    }
  }, [mountedRef]);

  const cleanupTimersOnUnmount = useCallback(() => {
    clearRetryTimer(retryTimerRef, retryResolveRef);
    clearRetryTimer(borrowedRetryTimerRef, borrowedRetryResolveRef);
  }, []);

  const hasPendingMutations = useCallback(() => {
    return (
      voteQueueRef.current.length > 0 ||
      processingRef.current ||
      borrowedQueueRef.current.length > 0 ||
      borrowedProcessingRef.current
    );
  }, []);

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
            onClearBorrowedUi();
            void reloadInvitationRef.current();
            return;
          }

          if (err instanceof HostingGuestApiError) {
            if (err.status === 409 || err.status === 410) {
              clearOwnerQueueAndTimers();
              clearBorrowedQueueAndTimers();
              onClearBorrowedUi();
              void reloadInvitationRef.current();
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

          await waitBackoff(retryTimerRef, retryResolveRef, head.attempts);
        }
      }
    } finally {
      processingRef.current = false;
    }
  }, [
    clearBorrowedQueueAndTimers,
    clearOwnerQueueAndTimers,
    guestClient,
    mountedRef,
    onClearBorrowedUi,
    reloadInvitationRef,
    token,
  ]);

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
            onClearBorrowedUi();
            void reloadInvitationRef.current();
            return;
          }

          if (err instanceof HostingGuestApiError) {
            // Target removed or grant expired: return quietly to owner's wrap-up without error modal
            if (err.status === 403 || err.status === 410) {
              clearBorrowedQueueAndTimers();
              onClearBorrowedUi();
              void reloadInvitationRef.current();
              return;
            }
            if (err.status === 409) {
              if (head.kind === 'dietary' && err.code !== 'OCCASION_CHOSEN') {
                borrowedQueueRef.current.shift();
                continue;
              }
              clearOwnerQueueAndTimers();
              clearBorrowedQueueAndTimers();
              onClearBorrowedUi();
              void reloadInvitationRef.current();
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

          await waitBackoff(borrowedRetryTimerRef, borrowedRetryResolveRef, head.attempts);
        }
      }
    } finally {
      borrowedProcessingRef.current = false;
    }
  }, [
    clearBorrowedQueueAndTimers,
    clearOwnerQueueAndTimers,
    guestClient,
    mountedRef,
    onClearBorrowedUi,
    reloadInvitationRef,
    token,
  ]);

  const enqueueOwnerVote = useCallback(
    (recipeId: string, vote: HostingGuestVoteChoice) => {
      voteQueueRef.current.push({
        recipeId,
        vote,
        mutationId: createMutationId(),
        attempts: 0,
      });
      void flushVoteQueue();
    },
    [flushVoteQueue]
  );

  const enqueueBorrowedDietary = useCallback(
    (grant: string, dietaryRestrictions: string | null) => {
      borrowedQueueRef.current.push({
        kind: 'dietary',
        dietaryRestrictions,
        mutationId: createMutationId(),
        grant,
        attempts: 0,
      });
      void flushBorrowedQueue();
    },
    [flushBorrowedQueue]
  );

  const enqueueBorrowedVote = useCallback(
    (grant: string, recipeId: string, vote: HostingGuestVoteChoice) => {
      borrowedQueueRef.current.push({
        kind: 'vote',
        recipeId,
        vote,
        mutationId: createMutationId(),
        grant,
        attempts: 0,
      });
      void flushBorrowedQueue();
    },
    [flushBorrowedQueue]
  );

  return {
    savingBanner,
    clearOwnerQueueAndTimers,
    clearBorrowedQueueAndTimers,
    cleanupTimersOnUnmount,
    hasPendingMutations,
    enqueueOwnerVote,
    enqueueBorrowedDietary,
    enqueueBorrowedVote,
  };
}
