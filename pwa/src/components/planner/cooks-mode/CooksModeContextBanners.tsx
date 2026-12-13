import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { PreparationStatus } from '@/components/planner/PreparationStatus';
import { Button } from '@/components/ui/button';
import type { IngredientProjection } from '@/lib/api/generated/models';
import type { IngredientContext } from '@/lib/api/recipes';
import type { CookingStep } from '@/lib/cooking/stepParser';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { t, tWithVars } from '@/locales';
import type { PreparationReviewState } from './types';

export interface CooksModeProgressHeaderProps {
  hasInstructions: boolean;
  isPrepStep: boolean;
  currentStep: number;
  stepsCount: number;
  singlePageCooking: boolean;
  stackedLayout: boolean;
  focusedEdit: ReactNode;
}

export function CooksModeProgressHeader({
  hasInstructions,
  isPrepStep,
  currentStep,
  stepsCount,
  singlePageCooking,
  stackedLayout,
  focusedEdit,
}: CooksModeProgressHeaderProps) {
  return (
    <>
      {(!hasInstructions || !isPrepStep) && (
        <div
          data-testid="cooking-reading-context"
          className="hidden min-h-11 shrink-0 items-center justify-between gap-3 px-4 py-1 text-sm font-medium text-ink-muted md:flex md:px-8"
        >
          <span data-testid="cooks-mode-step-indicator">
            {!hasInstructions
              ? t('cook.stepsUnavailable', 'Steps unavailable')
              : `${currentStep} / ${stepsCount}`}
          </span>
          {!stackedLayout && focusedEdit}
        </div>
      )}
      <div
        role="progressbar"
        aria-label={singlePageCooking ? 'Reading position' : 'Cooking progress'}
        aria-valuemin={0}
        aria-valuemax={Math.max(stepsCount, 1)}
        aria-valuenow={currentStep}
        className="flex w-full h-1.5 bg-charcoal/5 shrink-0"
      >
        {Array.from({ length: stepsCount }).map((_, i) => (
          <motion.div
            key={i}
            animate={{
              backgroundColor: i < currentStep ? 'var(--color-terracotta)' : 'var(--color-cream)',
            }}
            className="flex-1"
          />
        ))}
      </div>
    </>
  );
}

export interface CooksModeContextBannersProps {
  ingredientContext?: IngredientContext;
  projection?: IngredientProjection;
  projectionError: boolean;
  scaled: boolean;
  projectedSteps: CookingStep[] | null;
  quantitiesAvailable: boolean;
  quantityRefreshError: boolean;
  quantityRefreshing: boolean;
  preparationReview: PreparationReviewState;
  reviewingPreparation: boolean;
  completionError: string | null;
  isEditing: boolean;
  hasInstructions: boolean;
  isPrepStep: boolean;
  showOriginalAmounts?: boolean;
  onRetryProjection: () => void;
  onReviewPreparation: () => void;
  onRefreshQuantities: () => void;
}

export function CooksModeContextBanners({
  ingredientContext,
  projection,
  projectionError,
  scaled,
  projectedSteps,
  quantitiesAvailable,
  quantityRefreshError,
  quantityRefreshing,
  preparationReview,
  reviewingPreparation,
  completionError,
  isEditing,
  hasInstructions,
  isPrepStep,
  showOriginalAmounts = false,
  onRetryProjection,
  onReviewPreparation,
  onRefreshQuantities,
}: CooksModeContextBannersProps) {
  const projectionLoading = Boolean(ingredientContext && !projection && !projectionError);
  const needsReview = projection?.status === 'partial' || projection?.status === 'unresolved';
  const stepsUnscaled = Boolean(scaled && !projectedSteps && !showOriginalAmounts);
  const preparedOn = projection?.preparation?.preparedOn?.toString() ?? '';
  const isPreparedOnDifferentDay = Boolean(
    preparedOn && ingredientContext?.supperDate && preparedOn !== ingredientContext.supperDate
  );
  const dishPreparedOn = projection?.dishPreparation?.preparedOn?.toString() ?? '';
  const isDishPreparedOnDifferentDay = Boolean(
    dishPreparedOn &&
    ingredientContext?.supperDate &&
    dishPreparedOn !== ingredientContext.supperDate
  );
  const displayedServings =
    showOriginalAmounts && projection?.baseServings != null
      ? projection.baseServings
      : projection?.targetServings;
  const hasPreparationBadge = Boolean(projection?.preparation || dishPreparedOn);
  const showContextBanner =
    hasPreparationBadge || projectionLoading || needsReview || stepsUnscaled || projectionError;

  return (
    <>
      {ingredientContext && (!hasInstructions || !isPrepStep) && (
        <span data-testid="cooking-portion-context" className="sr-only">
          {displayedServings != null
            ? tWithVars('recipes.portionCount', '{{count}} portions', {
                count: displayedServings,
              })
            : ''}
        </span>
      )}
      {ingredientContext && showContextBanner && (
        <div
          className={`border-b border-charcoal/10 px-4 py-2 text-sm text-ink-body md:px-6 ${isEditing ? 'max-md:border-b-0 max-md:py-0' : ''}`}
        >
          {hasPreparationBadge && (
            <div
              data-testid="cooking-context-chip"
              className={`flex min-h-10 w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-chrome-line bg-cream px-3 py-1.5 text-xs font-semibold text-ink-body sm:text-sm ${isEditing ? 'max-md:hidden' : ''}`}
            >
              {projection?.preparation ? (
                <>
                  <PreparationStatus
                    variant="compact"
                    preparation={projection.preparation}
                    supperDate={ingredientContext.supperDate}
                  />
                  {isPreparedOnDifferentDay && (
                    <span className="text-xs font-medium text-garden-ink">
                      · {formatSupperPlanDate(preparedOn)}
                    </span>
                  )}
                </>
              ) : dishPreparedOn ? (
                <span
                  data-testid="dish-preparation-status"
                  className="inline-flex w-fit items-center rounded-full border border-garden-line bg-sage-50 px-2 py-0.5 text-xs font-semibold text-garden-ink"
                >
                  {isDishPreparedOnDifferentDay
                    ? tWithVars('cook.preparedOn', 'Prepared {{date}}', {
                        date: formatSupperPlanDate(dishPreparedOn),
                      })
                    : t('cook.prepared', 'Prepared')}
                </span>
              ) : null}
            </div>
          )}

          {projectionLoading && (
            <p role="status" className="mt-1.5 text-xs font-medium text-ink-muted sm:text-sm">
              {t('recipes.projectionLoading', 'Loading ingredients for this date…')}
            </p>
          )}
          {needsReview && (
            <p role="status" className="mt-1.5 text-xs font-medium text-hearth-ink sm:text-sm">
              {t(
                'recipes.projectionReview',
                'Some amounts need review. Consult the original recipe.'
              )}
            </p>
          )}
          {stepsUnscaled && (
            <p
              data-testid="cooking-instruction-limitation"
              className="mt-1.5 text-xs font-medium text-ink-muted sm:text-sm"
            >
              {t('cook.originalAmounts', 'Ingredients are adjusted; step amounts remain original.')}
            </p>
          )}

          {projectionError && (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body shadow-sm"
            >
              <p className="min-w-0 flex-1 font-medium text-hearth-ink">
                {t('recipes.projectionFailed', 'Could not confirm ingredients for this supper.')}
              </p>
              <Button type="button" variant="primary" size="md" onClick={onRetryProjection}>
                {t('common.retry', 'Retry')}
              </Button>
            </div>
          )}
        </div>
      )}
      {(quantitiesAvailable || quantityRefreshError || preparationReview) && (
        <div
          data-testid={preparationReview ? 'preparation-review' : 'cooking-update-bar'}
          className="sticky top-0 z-10 shrink-0 flex flex-wrap items-center justify-between gap-3 border-y border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body md:px-6"
        >
          <div className="min-w-0 flex-1 space-y-1">
            {preparationReview === 'required' ? (
              <p role="status" className="font-medium text-ink-body">
                {t(
                  'cook.reviewCurrentSupperHelp',
                  'Review the current supper and quantities before another attempt. Your cooking work is kept.'
                )}
              </p>
            ) : (
              <>
                {quantitiesAvailable && (
                  <p
                    data-testid="cooking-quantities-available"
                    role="status"
                    className="font-medium text-ink-body"
                  >
                    {preparationReview === 'quantities'
                      ? t(
                          'cook.reviewChangedQuantities',
                          'Refresh the changed quantities before marking this supper prepared.'
                        )
                      : t('cook.quantitiesAvailable', 'Updated quantities are available.')}
                  </p>
                )}
                {quantityRefreshError && (
                  <p role="alert" className="font-semibold text-hearth-ink">
                    {t(
                      'cook.quantityRefreshFailed',
                      'Could not confirm updated quantities. Your current quantities and cooking work are kept.'
                    )}
                  </p>
                )}
              </>
            )}
          </div>
          {preparationReview === 'required' ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              className="max-w-full whitespace-normal text-center"
              disabled={reviewingPreparation}
              onClick={onReviewPreparation}
            >
              {reviewingPreparation
                ? t('cook.reviewingCurrentSupper', 'Reviewing supper…')
                : t('cook.reviewCurrentSupper', 'Review current supper')}
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="md"
              className="max-w-full whitespace-normal text-center"
              disabled={quantityRefreshing}
              onClick={onRefreshQuantities}
            >
              {quantityRefreshing
                ? t('cook.refreshingQuantities', 'Refreshing quantities…')
                : t('cook.refreshQuantities', 'Refresh quantities')}
            </Button>
          )}
        </div>
      )}
      {completionError && (
        <p
          role="alert"
          className="border-y border-hearth-line bg-terracotta-50 px-4 py-3 text-sm font-medium text-hearth-ink md:px-6"
        >
          {completionError}
        </p>
      )}
    </>
  );
}
