'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { QuickCaptureTrigger } from './HomeSections';
import { CaptureActivityBar } from './CaptureActivityBar';
import { ReadyToReviewBadge } from './ReadyToReviewBadge';
import { TonightMenuCard } from './TonightMenuCard';
import { TonightPivotCard } from './TonightPivotCard';
import { SolarLoader } from '../ui/SolarLoader';
import { useTodayPlan, useWeekStore } from '@/store/weekStore';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { displayHostingTitle } from '@/lib/api/hosting';
import { headlineDish } from '@/lib/planner/supperPlan';
import { HomeCommandOverlays } from './command-center/HomeCommandOverlays';
import { HomeCookedStatusSection } from './command-center/HomeCookedStatusSection';
import { SavedNonCookingPlanCard } from './command-center/SavedNonCookingPlanCard';
import type { HomeCommandCenterProps } from './command-center/types';
import { useHomeTonightActions } from './command-center/useHomeTonightActions';
import { useTonightRecoveryFlow } from './command-center/useTonightRecoveryFlow';

export function HomeCommandCenter({ todaysRecipe, todayStatus }: HomeCommandCenterProps) {
  void todaysRecipe;
  void todayStatus;

  const router = useRouter();
  const { locale } = useLocale();
  const [retryStart, setRetryStart] = useState<(() => void) | null>(null);

  const { calendar, calendarError, plan, occurrenceId, preparation, status, isLoading } =
    useTodayPlan();
  const assignRecipe = useWeekStore((s) => s.assignTonightRecipe);
  const saveRecoveryRecipe = useWeekStore((s) => s.saveRecoveryRecipe);
  const markOrderedIn = useWeekStore((s) => s.markOrderedIn);
  const sync = useWeekStore((s) => s.syncToday);

  const currentRecipe = headlineDish(plan)?.recipe ?? null;
  const allDishesPrepared =
    (plan.kind === 'meal' || (plan.kind === 'hosting' && plan.status === 'chosen')) &&
    (plan.dishes?.length ?? 0) > 0 &&
    (plan.dishes ?? []).every((dish) => Boolean(dish.preparation));
  const isCooked = status === 2 || allDishesPrepared;
  const isMysteryNight = plan.kind === 'mystery';
  const isHostingOpen = plan.kind === 'hosting' && plan.status === 'open';
  const isHostingChosen = plan.kind === 'hosting' && plan.status === 'chosen';
  const showSupperChoices = !isCooked && (plan.kind === 'empty' || isMysteryNight || isHostingOpen);

  const recovery = useTonightRecoveryFlow({
    router,
    currentRecipe,
    assignRecipe,
    saveRecoveryRecipe,
    markOrderedIn,
    sync,
    setRetryStart,
  });

  const tonightActions = useHomeTonightActions({
    router,
    calendar,
    plan,
    assignRecipe,
    markOrderedIn,
    sync,
    startAction: recovery.startAction,
    setRetryStart,
  });

  const isWideSpread =
    !isLoading &&
    (((plan.kind === 'meal' || isHostingChosen) &&
      Boolean(currentRecipe?.id && currentRecipe?.name) &&
      !isCooked) ||
      (showSupperChoices && !isHostingOpen));

  return (
    <div
      className={`flex flex-col gap-5 pt-3 pb-12 max-w-[27rem] mx-auto w-full px-4 sm:gap-8 sm:px-0 sm:pt-4 sm:max-w-sm md:px-6 ${
        isWideSpread ? 'md:max-w-4xl' : 'md:max-w-xl'
      }`}
    >
      {tonightActions.takeOutError && (
        <div
          role="alert"
          data-testid="take-out-save-error"
          className="rounded-2xl bg-cream border border-hearth-line p-4 text-base text-ink-body"
        >
          <p>{t('planner.nonCookingSaveError', 'Could not save this plan. Try again.', locale)}</p>
          <button
            onClick={() => void tonightActions.replaceMysteryWithTakeOut()}
            className="mt-2 min-h-12 px-3 font-semibold text-hearth-ink focus-visible:outline-2 focus-visible:outline-ink-body"
          >
            {t('errors.tryAgain', 'Try again', locale)}
          </button>
        </div>
      )}
      {calendarError && (
        <div
          role="alert"
          className="rounded-2xl bg-terracotta/10 border border-hearth-line p-4 text-sm text-ink-body"
        >
          <p>{calendarError}</p>
          <button
            type="button"
            className="mt-2 min-h-12 min-w-12 px-3 font-bold text-hearth-ink focus-visible:outline-2 focus-visible:outline-ink-body"
            onClick={() =>
              retryStart ? retryStart() : void useWeekStore.getState().retryCalendarAction()
            }
          >
            {t('errors.tryAgain', 'Try again', locale)}
          </button>
        </div>
      )}
      {isLoading ? (
        <div className="flex flex-col items-center justify-center py-20" data-testid="home-loader">
          <SolarLoader label={t('home.aligningDay', 'Aligning your day...', locale)} />
        </div>
      ) : (
        <>
          {plan.kind === 'notCooking' && !isCooked && (
            <SavedNonCookingPlanCard
              plan={plan}
              onEditPlan={tonightActions.handleEditNonCookingPlan}
            />
          )}
          {showSupperChoices && (
            <TonightPivotCard
              actionPending={tonightActions.takeOutPending}
              hasCheckedActive={tonightActions.hasCheckedActive}
              gotoDescription={tonightActions.gotoDescription}
              gotoRecipeId={tonightActions.gotoRecipeId}
              gotoImageUrl={tonightActions.gotoImageUrl}
              gotoStatus={tonightActions.gotoStatus}
              plan={isMysteryNight || isHostingOpen ? plan : null}
              onConfirmGoto={tonightActions.handleConfirmGoto}
              onDiscover={tonightActions.handleDiscover}
              onOrderIn={tonightActions.handleOrderIn}
              onChangePlan={isHostingOpen ? recovery.handleSkipTrigger : undefined}
            />
          )}

          <HomeCookedStatusSection
            isCooked={isCooked}
            preparation={preparation}
            today={calendar?.today}
            cookedDismissed={tonightActions.cookedDismissed}
            onCookMode={tonightActions.handleCookMode}
            onDismissCelebration={tonightActions.dismissCookedCelebration}
          />

          {(plan.kind === 'meal' || isHostingChosen) &&
            currentRecipe &&
            currentRecipe.id &&
            currentRecipe.name &&
            !isCooked && (
              <TonightMenuCard
                recipeId={currentRecipe.id}
                recipeName={currentRecipe.name}
                description={
                  currentRecipe.description ||
                  t('home.defaultDescription', 'A delicious meal planned for tonight.', locale)
                }
                imageUrl={currentRecipe.image || undefined}
                ingredients={currentRecipe.ingredients || []}
                dishes={plan.dishes}
                hostingTitle={isHostingChosen ? displayHostingTitle(plan.title) : null}
                ingredientContext={
                  calendar && occurrenceId
                    ? {
                        context: 'assigned',
                        supperDate: calendar.today,
                        occurrenceId,
                      }
                    : null
                }
                totalTime={currentRecipe.totalTime || undefined}
                onCookMode={tonightActions.handleCookMode}
                onSkip={recovery.handleSkipTrigger}
              />
            )}
        </>
      )}

      <div className="flex flex-col gap-4 w-full md:max-w-xl md:mx-auto">
        <QuickCaptureTrigger />
        <CaptureActivityBar />
        <ReadyToReviewBadge />
      </div>

      <HomeCommandOverlays
        showCooksMode={tonightActions.showCooksMode}
        cookingContext={
          calendar && occurrenceId
            ? {
                context: 'assigned',
                supperDate: calendar.today,
                occurrenceId,
              }
            : tonightActions.cookingContext
        }
        cookingRecipe={tonightActions.cookingRecipe}
        onCloseCooksMode={tonightActions.closeCooksMode}
        showRecovery={recovery.showRecovery}
        hostingContext={recovery.hostingContext}
        hostingChangeDishState={recovery.hostingChangeDishState}
        hostingFindDateState={recovery.hostingFindDateState}
        hostingCancelState={recovery.hostingCancelState}
        onCloseHostingOverlay={recovery.onCloseHostingOverlay}
        onHostingChanged={recovery.onHostingChanged}
        recoveryPending={recovery.recoveryPending}
        recoveryStep={recovery.recoveryStep}
        backupIntent={recovery.backupIntent}
        recoverySource={recovery.recoverySource}
        replacementFeedback={recovery.replacementFeedback}
        searchError={recovery.searchError}
        onRetrySearch={recovery.onRetrySearch}
        onRetryReplacement={recovery.onRetryReplacement}
        confirmAbandon={recovery.confirmAbandon}
        onCancelAbandon={recovery.onCancelAbandon}
        onAbandon={recovery.onAbandon}
        onReviewPlan={recovery.onReviewPlan}
        onChooseAnotherDay={recovery.onChooseAnotherDay}
        onCloseRecovery={recovery.onCloseRecovery}
        onBack={recovery.onBack}
        onCustomPlan={recovery.onCustomPlan}
        onAction={recovery.onAction}
        showQuickFind={recovery.showQuickFind}
        actionContext={recovery.actionContext}
        onCloseQuickFind={recovery.onCloseQuickFind}
        onSelectQuickFind={recovery.onSelectQuickFind}
        addOrReplaceState={recovery.addOrReplaceState}
        onConfirmAddDish={recovery.onConfirmAddDish}
        onConfirmReplaceMeal={recovery.onConfirmReplaceMeal}
        onOpenAddOrReplaceDay={recovery.onOpenAddOrReplaceDay}
        onCloseAddOrReplace={recovery.onCloseAddOrReplace}
        dayChooserState={recovery.dayChooserState}
        onCloseDayChooser={recovery.onCloseDayChooser}
        onSelectDayChooserSlot={recovery.onSelectDayChooserSlot}
      />
    </div>
  );
}
