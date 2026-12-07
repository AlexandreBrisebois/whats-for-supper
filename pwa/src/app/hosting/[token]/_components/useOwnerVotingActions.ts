import {
  useCallback,
  useMemo,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  GuestDemoResetError,
  HostingGuestApiError,
  type HostingGuestClient,
  type HostingGuestView,
  type HostingGuestVoteChoice,
} from '@/lib/api/hosting-guest';
import { createMutationId } from './guestTypes';

interface UseOwnerVotingActionsParams {
  token: string;
  view: HostingGuestView | null;
  votingSubsetIds: string[] | null;
  currentDishIndex: number;
  guestClient: HostingGuestClient;
  mountedRef: MutableRefObject<boolean>;
  setView: Dispatch<SetStateAction<HostingGuestView | null>>;
  setVotingSubsetIds: Dispatch<SetStateAction<string[] | null>>;
  setCurrentDishIndex: Dispatch<SetStateAction<number>>;
  setCompletedAll: Dispatch<SetStateAction<boolean>>;
  setShowPassChooser: Dispatch<SetStateAction<boolean>>;
  setWelcomeBackToast: Dispatch<SetStateAction<string | null>>;
  enqueueOwnerVote: (recipeId: string, vote: HostingGuestVoteChoice) => void;
  clearOwnerQueueAndTimers: () => void;
  clearBorrowedQueueAndTimers: () => void;
  clearBorrowedUi: () => void;
  reloadInvitation: () => Promise<void>;
}

export function useOwnerVotingActions({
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
}: UseOwnerVotingActionsParams) {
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

      enqueueOwnerVote(recipeId, vote);
    },
    [
      currentDishIndex,
      enqueueOwnerVote,
      setCompletedAll,
      setCurrentDishIndex,
      setView,
      setVotingSubsetIds,
      view,
      votingSubsetIds,
    ]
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

      enqueueOwnerVote(recipeId, vote);
    },
    [enqueueOwnerVote, setView, view]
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
          clearBorrowedUi();
          void reloadInvitation();
          return;
        }
        throw err;
      }
    },
    [
      clearBorrowedQueueAndTimers,
      clearBorrowedUi,
      clearOwnerQueueAndTimers,
      guestClient,
      mountedRef,
      reloadInvitation,
      setView,
      token,
    ]
  );

  const handleVoteNewDishes = useCallback(() => {
    if (!view || view.newDishIds.length === 0) return;
    setWelcomeBackToast(null);
    setVotingSubsetIds(view.newDishIds);
    setCurrentDishIndex(0);
    setCompletedAll(false);
    setShowPassChooser(false);
  }, [
    setCompletedAll,
    setCurrentDishIndex,
    setShowPassChooser,
    setVotingSubsetIds,
    setWelcomeBackToast,
    view,
  ]);

  return {
    activeOwnerDishes,
    handleVote,
    handleReviewVoteUpdate,
    handleSaveOwnerDietary,
    handleVoteNewDishes,
  };
}
