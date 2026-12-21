import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import type { IngredientProjection } from '@/lib/api/generated/models';
import type { IngredientContext } from '@/lib/api/recipes';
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
  const { locale } = useLocale();
  return (
    <>
      {(!hasInstructions || !isPrepStep) && (
        <div
          data-testid="cooking-reading-context"
          className="hidden min-h-11 shrink-0 items-center justify-between gap-3 px-4 py-1 text-sm font-medium text-ink-muted md:flex md:px-8"
        >
          <span data-testid="cooks-mode-step-indicator">
            {!hasInstructions
              ? t('cook.stepsUnavailable', 'Steps unavailable', locale)
              : `${currentStep} / ${stepsCount}`}
          </span>
          {!stackedLayout && focusedEdit}
        </div>
      )}
      <div
        role="progressbar"
        aria-label={
          singlePageCooking
            ? t('cook.readingPosition', 'Reading position', locale)
            : t('cook.cookingProgress', 'Cooking progress', locale)
        }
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
  hasScaledStepSpans: boolean;
  quantitiesAvailable: boolean;
  quantityRefreshError: boolean;
  quantityRefreshing: boolean;
  preparationReview: PreparationReviewState;
  reviewingPreparation: boolean;
  completionError: string | null;
  isEditing: boolean;
  hasInstructions: boolean;
  isPrepStep: boolean;
  stackedLayout: boolean;
  ingredientsSheetOpen?: boolean;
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
  hasScaledStepSpans,
  quantitiesAvailable,
  quantityRefreshError,
  quantityRefreshing,
  preparationReview,
  reviewingPreparation,
  completionError,
  isEditing,
  hasInstructions,
  isPrepStep,
  stackedLayout,
  ingredientsSheetOpen = false,
  showOriginalAmounts = false,
  onRetryProjection,
  onReviewPreparation,
  onRefreshQuantities,
}: CooksModeContextBannersProps) {
  const { locale } = useLocale();
  const projectionLoading = Boolean(ingredientContext && !projection && !projectionError);
  const needsReview = projection?.status === 'partial' || projection?.status === 'unresolved';
  const stepsUnscaled = Boolean(
    !isPrepStep && scaled && !hasScaledStepSpans && !showOriginalAmounts
  );
  const displayedServings =
    showOriginalAmounts && projection?.baseServings != null
      ? projection.baseServings
      : projection?.targetServings;
  const showContextBanner = projectionLoading || needsReview || stepsUnscaled || projectionError;

  return (
    <>
      {ingredientContext &&
        stackedLayout &&
        !ingredientsSheetOpen &&
        (!hasInstructions || !isPrepStep) && (
          <span data-testid="cooking-portion-context" className="sr-only">
            {displayedServings != null
              ? tWithVars(
                  'recipes.portionCount',
                  '{{count}} portions',
                  {
                    count: displayedServings,
                  },
                  locale
                )
              : ''}
          </span>
        )}
      {ingredientContext && showContextBanner && (
        <div
          className={`border-b border-charcoal/10 px-4 py-2 text-sm text-ink-body md:px-6 ${isEditing ? 'max-md:border-b-0 max-md:py-0' : ''}`}
        >
          {projectionLoading && (
            <p role="status" className="mt-1.5 text-xs font-medium text-ink-muted sm:text-sm">
              {t('recipes.projectionLoading', 'Loading ingredients for this date…', locale)}
            </p>
          )}
          {needsReview && (
            <p role="status" className="mt-1.5 text-xs font-medium text-hearth-ink sm:text-sm">
              {t(
                'recipes.projectionReview',
                'Some amounts need review. Consult the original recipe.',
                locale
              )}
            </p>
          )}
          {stepsUnscaled && (
            <p
              data-testid="cooking-instruction-limitation"
              className="mt-1.5 text-xs font-medium text-ink-muted sm:text-sm"
            >
              {t(
                'cook.originalAmounts',
                'Ingredients are adjusted; step amounts remain original.',
                locale
              )}
            </p>
          )}

          {projectionError && (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body shadow-sm"
            >
              <p className="min-w-0 flex-1 font-medium text-hearth-ink">
                {t(
                  'recipes.projectionFailed',
                  'Could not confirm ingredients for this supper.',
                  locale
                )}
              </p>
              <Button type="button" variant="primary" size="md" onClick={onRetryProjection}>
                {t('common.retry', 'Retry', locale)}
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
                  'Review the current supper and quantities before another attempt. Your cooking work is kept.',
                  locale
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
                          'Refresh the changed quantities before marking this supper prepared.',
                          locale
                        )
                      : t('cook.quantitiesAvailable', 'Updated quantities are available.', locale)}
                  </p>
                )}
                {quantityRefreshError && (
                  <p role="alert" className="font-semibold text-hearth-ink">
                    {t(
                      'cook.quantityRefreshFailed',
                      'Could not confirm updated quantities. Your current quantities and cooking work are kept.',
                      locale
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
                ? t('cook.reviewingCurrentSupper', 'Reviewing supper…', locale)
                : t('cook.reviewCurrentSupper', 'Review current supper', locale)}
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
                ? t('cook.refreshingQuantities', 'Refreshing quantities…', locale)
                : t('cook.refreshQuantities', 'Refresh quantities', locale)}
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
