'use client';

import { Sparkles } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { HostingOverviewDto, HostingParticipantDto } from '@/lib/api/hosting';
import { t, tWithVars } from '@/locales';
import { HostingFullScreenShell } from './HostingFullScreenShell';
import { HostingOverviewDishesSection } from './overview/HostingOverviewDishesSection';
import { HostingOverviewFooter } from './overview/HostingOverviewFooter';
import { HostingOverviewOverlays } from './overview/HostingOverviewOverlays';
import { HostingOverviewParticipantsSection } from './overview/HostingOverviewParticipantsSection';
import { useHostingOverviewController } from './overview/useHostingOverviewController';

export interface HostingOverviewSheetProps {
  isOpen: boolean;
  occasionId: string;
  initialOverview?: HostingOverviewDto | null;
  weekOffset: number;
  referenceWeekStartDate?: string | null;
  onClose: () => void;
  onInvite: (participant: HostingParticipantDto, overview: HostingOverviewDto) => void;
  onEdit?: (overview: HostingOverviewDto) => void;
  onChangeDish?: (overview: HostingOverviewDto) => void;
  onFindNewDate?: (overview: HostingOverviewDto) => void;
  onCancelled?: () => void;
}

export function HostingOverviewSheet({
  isOpen,
  occasionId,
  initialOverview = null,
  weekOffset,
  referenceWeekStartDate,
  onClose,
  onInvite,
  onEdit,
  onFindNewDate,
  onCancelled,
}: HostingOverviewSheetProps) {
  const { locale } = useLocale();
  const {
    overview,
    loadError,
    loading,
    eyebrow,
    orderedDishes,
    isChosen,
    chosenRecipeId,
    canShare,
    votersCount,
    votedCount,
    notVotedCount,
    portions,
    canFamilyVote,
    includedParticipants,
    householdNamesLower,
    dietaryEntries,
    voteSheetOpen,
    setVoteSheetOpen,
    findDateOpen,
    setFindDateOpen,
    chooseTarget,
    setChooseTarget,
    cancelDialogOpen,
    setCancelDialogOpen,
    changingDish,
    changingDishId,
    changeDishError,
    loadOverview,
    applyUpdatedOverview,
    handleRetry,
    handleOpenAddDish,
    handleInlineChangeDish,
    handleToggleChangeDish,
  } = useHostingOverviewController({
    isOpen,
    occasionId,
    initialOverview,
    weekOffset,
    referenceWeekStartDate,
  });

  if (!isOpen) return null;

  return (
    <>
      <HostingFullScreenShell
        title={isChosen ? t('discovery.menuIsIn', "Menu's in!", locale) : eyebrow}
        subtitle={isChosen ? eyebrow : undefined}
        onClose={onClose}
        childOverlayOpen={Boolean(
          findDateOpen || voteSheetOpen || chooseTarget || cancelDialogOpen
        )}
        panelTestId="hosting-overview-sheet"
        headerTestId="hosting-overview-header"
        closeTestId="hosting-overview-close"
        zIndexClass="z-[80]"
      >
        {loading ? (
          <div className="py-8 text-center text-sm font-medium text-ink-muted">
            {t('common.loading', 'Loading…', locale)}
          </div>
        ) : loadError || !overview ? (
          <div className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4">
            <p role="alert" className="text-sm font-medium text-hearth-ink">
              {loadError ??
                t('hostingHost.overviewLoadError', 'Could not load this occasion.', locale)}
            </p>
            <button
              type="button"
              onClick={handleRetry}
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white"
            >
              {t('hostingHost.retry', 'Try again', locale)}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h3 className="font-heading text-xl font-extrabold leading-tight text-ink-body">
                {portions === 1
                  ? tWithVars(
                      'hostingHost.votedProgressSingle',
                      '{{voted}} of {{voters}} voted · 1 portion',
                      { voted: votedCount, voters: votersCount },
                      locale
                    )
                  : tWithVars(
                      'hostingHost.votedProgress',
                      '{{voted}} of {{voters}} voted · {{portions}} portions',
                      { voted: votedCount, voters: votersCount, portions },
                      locale
                    )}
              </h3>
              {!isChosen && votedCount === 0 && (
                <p className="mt-1 text-xs font-medium text-ink-muted">
                  {t(
                    'hostingHost.waitingForVotes',
                    'Waiting for votes — share invite links below',
                    locale
                  )}
                </p>
              )}
              {canFamilyVote && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setVoteSheetOpen(true)}
                    data-testid="hosting-overview-vote-cta"
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-garden-fill px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-garden-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <Sparkles size={16} aria-hidden="true" />
                    <span>
                      {t('hostingHost.voteToHelpPick', 'Vote to help pick the menu', locale)}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <hr className="border-0 border-t border-chrome-line" />

            <HostingOverviewDishesSection
              status={overview.status}
              orderedDishes={orderedDishes}
              isChosen={isChosen}
              chosenRecipeId={chosenRecipeId}
              canShare={canShare}
              changingDish={changingDish}
              changingDishId={changingDishId}
              changeDishError={changeDishError}
              onSelectChooseTarget={setChooseTarget}
              onInlineChangeDish={(recipeId) => void handleInlineChangeDish(recipeId)}
              onOpenAddDish={handleOpenAddDish}
              onToggleChangeDish={handleToggleChangeDish}
            />

            <HostingOverviewParticipantsSection
              occasionId={occasionId}
              overview={overview}
              includedParticipants={includedParticipants}
              householdNamesLower={householdNamesLower}
              votersCount={votersCount}
              notVotedCount={notVotedCount}
              isChosen={isChosen}
              canShare={canShare}
              onInvite={onInvite}
              onGuestAdded={applyUpdatedOverview}
            />

            <HostingOverviewFooter
              overview={overview}
              dietaryEntries={dietaryEntries}
              onEdit={onEdit}
              onFindNewDate={onFindNewDate}
              onOpenFindDate={() => setFindDateOpen(true)}
              onOpenCancel={() => setCancelDialogOpen(true)}
            />
          </div>
        )}
      </HostingFullScreenShell>

      <HostingOverviewOverlays
        occasionId={occasionId}
        overview={overview}
        weekOffset={weekOffset}
        referenceWeekStartDate={referenceWeekStartDate}
        findDateOpen={findDateOpen}
        hasCustomFindNewDate={Boolean(onFindNewDate)}
        voteSheetOpen={voteSheetOpen}
        chooseTarget={chooseTarget}
        cancelDialogOpen={cancelDialogOpen}
        onCloseFindDate={() => setFindDateOpen(false)}
        onCloseVoteSheet={() => setVoteSheetOpen(false)}
        onCloseChooseTarget={() => setChooseTarget(null)}
        onCloseCancelDialog={() => setCancelDialogOpen(false)}
        onUpdatedOverview={applyUpdatedOverview}
        onRefreshOverview={() => loadOverview(true)}
        onCancelled={onCancelled}
        onCloseSheet={onClose}
      />
    </>
  );
}
