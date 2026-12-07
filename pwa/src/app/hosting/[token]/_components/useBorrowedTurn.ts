import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Locale } from '@/lib/i18n';
import { tWithVars } from '@/locales';
import {
  GuestDemoResetError,
  HostingGuestApiError,
  type HostingGuestClient,
  type HostingGuestView,
  type HostingGuestVoteChoice,
  type HostingHandoffGrant,
} from '@/lib/api/hosting-guest';
import { createMutationId, isGrantExpired, type BorrowedTurnState } from './guestTypes';

interface UseBorrowedTurnParams {
  token: string;
  locale: Locale;
  view: HostingGuestView | null;
  borrowedTurn: BorrowedTurnState | null;
  guestClient: HostingGuestClient;
  mountedRef: MutableRefObject<boolean>;
  setView: Dispatch<SetStateAction<HostingGuestView | null>>;
  setShowPassChooser: Dispatch<SetStateAction<boolean>>;
  setBorrowedTurn: Dispatch<SetStateAction<BorrowedTurnState | null>>;
  setCompletedAll: Dispatch<SetStateAction<boolean>>;
  setWelcomeBackToast: Dispatch<SetStateAction<string | null>>;
  clearBorrowedQueueAndTimers: () => void;
  enqueueBorrowedDietary: (grant: string, dietaryRestrictions: string | null) => void;
  enqueueBorrowedVote: (grant: string, recipeId: string, vote: HostingGuestVoteChoice) => void;
  showToast: (message: string) => void;
  reloadInvitation: () => Promise<void>;
}

export function useBorrowedTurn({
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
}: UseBorrowedTurnParams) {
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
    [guestClient, mountedRef, reloadInvitation, setView, token]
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
        enqueueBorrowedDietary(grant.grant, dietaryRestrictions);
      }

      setBorrowedTurn({
        grant,
        dishes: borrowedDishes,
        currentDishIndex: 0,
        completed: borrowedDishes.length === 0,
      });
    },
    [
      clearBorrowedQueueAndTimers,
      enqueueBorrowedDietary,
      reloadInvitation,
      setBorrowedTurn,
      setShowPassChooser,
      setWelcomeBackToast,
      view,
    ]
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

      enqueueBorrowedVote(borrowedTurn.grant.grant, recipeId, vote);
    },
    [
      borrowedTurn,
      clearBorrowedQueueAndTimers,
      enqueueBorrowedVote,
      reloadInvitation,
      setBorrowedTurn,
    ]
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
  }, [
    borrowedTurn,
    locale,
    reloadInvitation,
    setBorrowedTurn,
    setCompletedAll,
    setShowPassChooser,
    showToast,
    view,
  ]);

  return {
    handleRequestHandoff,
    handleCreatePlusOne,
    handleConfirmBorrowedTurn,
    handleBorrowedVote,
    handleReturnToOwner,
  };
}
