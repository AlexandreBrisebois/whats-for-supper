'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, RefreshCcw, Star } from 'lucide-react';
import { DiscoveryCard } from '@/components/discovery/DiscoveryCard';
import { FamilyNudgeDialog } from '@/components/discovery/FamilyNudgeDialog';
import { PassThePhone } from '@/components/discovery/PassThePhone';
import { useLocale } from '@/components/common/LocaleProvider';
import { t, tWithVars } from '@/locales';
import { DiscoveryConvergedView } from './_components/DiscoveryConvergedView';
import { DiscoveryEmptyState } from './_components/DiscoveryEmptyState';
import { DiscoveryQuickVotesCheckIn } from './_components/DiscoveryQuickVotesCheckIn';
import { useDiscoveryController } from './_components/useDiscoveryController';

export default function DiscoveryPage() {
  const { locale } = useLocale();
  const {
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

  const showingLoading = isLoading && recipes.length === 0;
  const showingCheckIn = quickVotesCheckInOpen && !isLockedTurn && recipes.length > 0;
  const showingKidWrapUp = isLockedTurn && (recipes.length === 0 || quickVotesKidCompleted);
  const showPassThePhone =
    (passThePhoneEnabled || isCurtainPending) && !converged && otherMembers.length > 0;
  const hasAnotherHandoffRecipient =
    !isLockedTurn ||
    otherMembers.some(
      (m) => m.id.toLowerCase() !== (handoffLock?.originMemberId ?? '').toLowerCase()
    );
  const showPassThePhoneTrigger =
    showPassThePhone &&
    (showingCheckIn ||
      (!isLoading && recipes.length === 0 && !showingKidWrapUp) ||
      (showingKidWrapUp && hasAnotherHandoffRecipient));
  const originMember = handoffLock
    ? familyMembers.find((m) => m.id.toLowerCase() === handoffLock.originMemberId.toLowerCase())
    : undefined;

  return (
    <div
      className={`flex flex-col items-center px-4 sm:px-6 pt-2 pb-12 min-h-[calc(100dvh-6rem)] relative ${
        !showingLoading && recipes.length > 0 && !showingCheckIn && !showingKidWrapUp
          ? 'h-content overflow-hidden'
          : 'overflow-y-auto'
      }`}
    >
      {showingLoading ? (
        <div className="flex flex-1 w-full items-center justify-center">
          <Loader2
            className="animate-spin text-hearth-ink"
            size={48}
            data-testid="discovery-loader"
          />
        </div>
      ) : (
        <>
          <div className="flex-1 flex flex-col items-center justify-center w-full">
            <div
              className={
                recipes.length > 0 && !showingCheckIn && !showingKidWrapUp
                  ? 'relative z-10 w-full max-w-sm aspect-[3/4] md:aspect-auto md:h-[60vh] min-h-[400px]'
                  : 'relative z-10 w-full max-w-sm py-4'
              }
            >
              <AnimatePresence>
                {showingCheckIn ? (
                  <DiscoveryQuickVotesCheckIn
                    onKeepVoting={handleKeepVoting}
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
                      {tWithVars(
                        'discovery.passThePhone.kidWrapUpTitle',
                        'Nice picks, {{name}}!',
                        {
                          name: handoffLock?.participantName ?? currentMember?.name ?? '',
                        },
                        locale
                      )}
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
                ) : loadError ? (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    role="alert"
                    data-testid="discovery-load-error"
                    className="flex w-full min-w-0 flex-col items-center justify-center rounded-[2.5rem] bg-white border-2 border-dashed border-hearth-line px-4 sm:px-6 py-8 text-center shadow-card"
                  >
                    <div className="mb-4 rounded-full bg-terracotta-50 p-4 text-hearth-ink">
                      <RefreshCcw size={32} aria-hidden="true" />
                    </div>
                    <h3 className="max-w-full break-words text-xl font-bold font-heading text-ink-body mb-2">
                      {t('discovery.loadErrorTitle', "Couldn't load suggestions", locale)}
                    </h3>
                    <p className="max-w-full break-words px-2 text-sm font-medium text-ink-muted leading-relaxed mb-8">
                      {t('discovery.loadErrorBody', 'Check your connection and try again.', locale)}
                    </p>
                    <button
                      type="button"
                      data-testid="discovery-retry-button"
                      onClick={fetchSupperStack}
                      className="min-h-12 w-full min-w-0 break-words rounded-full bg-hearth-fill px-4 sm:px-6 py-3.5 font-semibold text-cream-100 shadow-sm active:scale-95 transition-all hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                    >
                      {t('discovery.retry', 'Retry', locale)}
                    </button>
                  </motion.div>
                ) : (
                  <DiscoveryEmptyState
                    matchCount={matchCount}
                    ownsRound={ownsRound}
                    onNudgeFamily={() => setShowNudgeDialog(true)}
                  />
                )}
              </AnimatePresence>
            </div>
          </div>

          <FamilyNudgeDialog open={showNudgeDialog} onClose={closeNudgeDialog} />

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
                aria-label={t('discovery.dislikeRecipeAria', 'Dislike recipe', locale)}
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
                  aria-label={t(
                    'discovery.refreshSuggestionsAria',
                    'Refresh recipe suggestions',
                    locale
                  )}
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
                aria-label={t('discovery.likeRecipeAria', 'Like recipe', locale)}
                className="flex h-20 w-20 items-center justify-center rounded-full bg-white text-garden-ink shadow-card border border-garden-line active:scale-90 transition-transform disabled:opacity-20 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              >
                <span className="text-3xl" aria-hidden="true">
                  ♥
                </span>
              </button>
            </div>
          )}
        </>
      )}

      {(showPassThePhone || isCurtainPending) && currentMember && (
        <div
          className={
            showPassThePhoneTrigger ? 'mt-3 w-full max-w-sm min-w-0' : 'w-full max-w-sm min-w-0'
          }
        >
          {handoffReturnError && showingKidWrapUp && handoffLock && (
            <div
              role="alert"
              data-testid="discovery-handoff-return-error"
              className="mb-3 w-full min-w-0 break-words rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-left text-sm text-hearth-ink"
            >
              <p className="font-bold">
                {tWithVars(
                  'discovery.passThePhone.switchError',
                  "Couldn't switch to {{name}} just now.",
                  { name: originMember?.name ?? '' },
                  locale
                )}
              </p>
              <p className="mt-0.5">
                {tWithVars(
                  'discovery.passThePhone.stillSelected',
                  '{{name}} is still selected.',
                  { name: handoffLock.participantName || currentMember.name },
                  locale
                )}
              </p>
            </div>
          )}
          <PassThePhone
            currentMember={currentMember}
            otherMembers={otherMembers}
            pendingTarget={pendingCurtainTarget}
            onSelectTarget={handleSelectHandoffTarget}
            onCancelTarget={handleCancelHandoffTarget}
            onConfirmHandoff={handleConfirmHandoff}
            hideTrigger={!showPassThePhoneTrigger}
          />
        </div>
      )}
    </div>
  );
}
