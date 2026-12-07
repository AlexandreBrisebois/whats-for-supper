'use client';

import { useParams } from 'next/navigation';
import {
  formatHostingDate,
  HostingGuestShell,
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
import { useHostingGuestSession } from './_components/useHostingGuestSession';

export default function HostingGuestPage() {
  const params = useParams<{ token?: string }>();
  const token = typeof params?.token === 'string' ? params.token : '';

  const {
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
    activeOwnerDishes,
    reloadInvitation,
    handleRetryLoad,
    handleVote,
    handleReviewVoteUpdate,
    handleSaveOwnerDietary,
    handleVoteNewDishes,
    handleOpenPassChooser,
    handleRequestHandoff,
    handleCreatePlusOne,
    handleConfirmBorrowedTurn,
    handleBorrowedVote,
    handleReturnToOwner,
  } = useHostingGuestSession(token);

  if (loadState === 'loading' || (!view && loadState !== 'error')) {
    return <HostingGuestShell status="loading" locale={locale} onLocaleChange={setLocale} />;
  }

  if (loadState === 'error' || !view) {
    return (
      <HostingGuestShell
        status="error"
        locale={locale}
        onLocaleChange={setLocale}
        onRetry={handleRetryLoad}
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
          onPassThePhone={handleOpenPassChooser}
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
