'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, RefreshCcw, Star } from 'lucide-react';
import { DiscoveryCard } from '@/components/discovery/DiscoveryCard';
import { FamilyNudgeDialog } from '@/components/discovery/FamilyNudgeDialog';
import { PassThePhone } from '@/components/discovery/PassThePhone';
import { tWithVars } from '@/locales';
import { DiscoveryConvergedView } from './_components/DiscoveryConvergedView';
import { DiscoveryEmptyState } from './_components/DiscoveryEmptyState';
import { DiscoveryQuickVotesCheckIn } from './_components/DiscoveryQuickVotesCheckIn';
import { useDiscoveryController } from './_components/useDiscoveryController';

export default function DiscoveryPage() {
  const {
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
  } = useDiscoveryController();

  if (converged && session) {
    return (
      <DiscoveryConvergedView
        weekStartDate={session.weekStartDate!.toString()}
        handoffLock={handoffLock}
        familyMembers={familyMembers}
        currentMemberName={currentMember?.name ?? ''}
        selectFamilyMember={selectFamilyMember}
      />
    );
  }

  if (isLoading && recipes.length === 0) {
    return (
      <div className="flex h-[calc(100dvh-6rem)] w-full items-center justify-center">
        <Loader2
          className="animate-spin text-hearth-ink"
          size={48}
          data-testid="discovery-loader"
        />
        {isCurtainPending && currentMember && (
          <PassThePhone
            currentMember={currentMember}
            otherMembers={otherMembers}
            pendingTarget={pendingCurtainTarget}
            onSelectTarget={handleSelectHandoffTarget}
            onCancelTarget={handleCancelHandoffTarget}
            onConfirmHandoff={handleConfirmHandoff}
            hideTrigger
          />
        )}
      </div>
    );
  }

  const showingCheckIn = quickVotesCheckInOpen && !isLockedTurn && recipes.length > 0;
  const showingKidWrapUp = isLockedTurn && (recipes.length === 0 || quickVotesKidCompleted);
  const showPassThePhone =
    (passThePhoneEnabled || isCurtainPending) && !converged && otherMembers.length > 0;

  return (
    <div
      className={`flex flex-col items-center px-4 sm:px-6 pt-2 pb-12 min-h-[calc(100dvh-6rem)] relative ${
        recipes.length > 0 && !showingCheckIn && !showingKidWrapUp
          ? 'h-content overflow-hidden'
          : 'overflow-y-auto'
      }`}
    >
      <div className="flex-1 flex flex-col items-center justify-center w-full">
        <div
          className={
            recipes.length > 0 && !showingCheckIn && !showingKidWrapUp
              ? 'relative z-10 w-full max-w-sm aspect-[3/4] md:aspect-auto md:h-[60vh] min-h-[400px]'
              : 'relative z-10 w-full max-w-sm py-4'
          }
        >
          <AnimatePresence>
            {showJustPlannedBadge && !showingCheckIn && !showingKidWrapUp && (
              <motion.div
                key="just-planned-badge"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                data-testid="just-planned-badge"
                className="absolute -top-8 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 rounded-full bg-sage-50 border border-garden-line px-3 py-1 text-xs font-semibold text-garden-ink whitespace-nowrap"
              >
                Just planned ✓
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {showingCheckIn ? (
              <DiscoveryQuickVotesCheckIn
                onKeepVoting={handleKeepVoting}
                showPassThePhone={showPassThePhone}
                currentMember={currentMember}
                otherMembers={otherMembers}
                pendingCurtainTarget={pendingCurtainTarget}
                onSelectHandoffTarget={handleSelectHandoffTarget}
                onCancelHandoffTarget={handleCancelHandoffTarget}
                onConfirmHandoff={handleConfirmHandoff}
                ownsRound={ownsRound}
                onNudgeFamily={() => setShowNudgeDialog(true)}
              />
            ) : showingKidWrapUp ? (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                data-testid="discovery-kid-wrap-up"
                className="flex w-full min-w-0 flex-col items-center justify-center rounded-[2.5rem] border border-chrome-line bg-white px-4 py-8 text-center shadow-card sm:px-6 sm:py-12"
              >
                <div className="mb-5 flex h-20 w-20 shrink-0 items-center justify-center rounded-full border border-sunlight-line bg-ochre-100">
                  <Star size={36} fill="#E1AD01" stroke="#E1AD01" aria-hidden="true" />
                </div>
                <h1 className="max-w-full break-words font-heading text-2xl font-extrabold text-ink-body sm:text-3xl">
                  {tWithVars('discovery.passThePhone.kidWrapUpTitle', 'Nice picks, {{name}}!', {
                    name: handoffLock?.participantName ?? currentMember?.name ?? '',
                  })}
                </h1>
              </motion.div>
            ) : recipes.length > 0 ? (
              visibleRecipes.map((recipe, index) => (
                <DiscoveryCard
                  key={recipe.id}
                  {...recipe}
                  isFront={index === 0}
                  stackIndex={index}
                  onSwipeRight={() => handleSwipeRight(recipe.id)}
                  onSwipeLeft={() => handleSwipeLeft(recipe.id)}
                />
              ))
            ) : (
              <DiscoveryEmptyState
                matchCount={matchCount}
                showPassThePhone={showPassThePhone}
                currentMember={currentMember}
                otherMembers={otherMembers}
                pendingCurtainTarget={pendingCurtainTarget}
                onSelectHandoffTarget={handleSelectHandoffTarget}
                onCancelHandoffTarget={handleCancelHandoffTarget}
                onConfirmHandoff={handleConfirmHandoff}
                ownsRound={ownsRound}
                onNudgeFamily={() => setShowNudgeDialog(true)}
              />
            )}
          </AnimatePresence>
        </div>
      </div>

      <FamilyNudgeDialog open={showNudgeDialog} onClose={closeNudgeDialog} />

      {isCurtainPending &&
        recipes.length > 0 &&
        !showingCheckIn &&
        !showingKidWrapUp &&
        currentMember && (
          <PassThePhone
            currentMember={currentMember}
            otherMembers={otherMembers}
            pendingTarget={pendingCurtainTarget}
            onSelectTarget={handleSelectHandoffTarget}
            onCancelTarget={handleCancelHandoffTarget}
            onConfirmHandoff={handleConfirmHandoff}
            hideTrigger
          />
        )}

      {!showingKidWrapUp && !showingCheckIn && (
        <div className="mt-10 flex w-full max-w-sm shrink-0 items-center justify-between px-8 pb-4">
          <button
            type="button"
            disabled={!recipes[0]}
            onClick={() => {
              const topRecipe = recipes[0];
              if (topRecipe) handleSwipeLeft(topRecipe.id);
            }}
            data-testid="dislike-button"
            aria-label="Dislike recipe"
            className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-hearth-ink shadow-card border border-hearth-line active:scale-90 transition-transform disabled:opacity-20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <span className="text-2xl" aria-hidden="true">
              ✕
            </span>
          </button>

          {recipes.length === 0 ? (
            <button
              type="button"
              onClick={fetchSupperStack}
              data-testid="refresh-button"
              aria-label="Refresh recipe suggestions"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-white text-ink-muted shadow-sm border border-chrome-line hover:bg-charcoal-50 active:rotate-180 transition-transform duration-500 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
            >
              <RefreshCcw size={18} aria-hidden="true" />
            </button>
          ) : (
            <div className="h-12 w-12" />
          )}

          <button
            type="button"
            disabled={!recipes[0]}
            onClick={() => {
              const topRecipe = recipes[0];
              if (topRecipe) handleSwipeRight(topRecipe.id);
            }}
            data-testid="like-button"
            aria-label="Like recipe"
            className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-garden-ink shadow-card border border-garden-line active:scale-90 transition-transform disabled:opacity-20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <span className="text-3xl" aria-hidden="true">
              ♥
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
