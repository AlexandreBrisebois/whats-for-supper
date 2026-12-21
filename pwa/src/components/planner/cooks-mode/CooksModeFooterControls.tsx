import type { RefObject } from 'react';
import { Check, ChevronLeft, ChevronRight, ListChecks } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import type { IngredientProjection } from '@/lib/api/generated/models';
import type { IngredientContext } from '@/lib/api/recipes';
import { t, tWithVars } from '@/locales';
import type { CookingViewSaveState, PreparationReviewState } from './types';

export interface CooksModeFooterControlsProps {
  currentViewSaveState: CookingViewSaveState;
  selectedMemberName?: string;
  reimportAcknowledgement: boolean;
  hasInstructions: boolean;
  singlePageEnabled: boolean;
  stackedLayout: boolean;
  isEditing: boolean;
  currentStep: number;
  isPrepStep: boolean;
  isCompletionAction: boolean;
  isCompleting: boolean;
  checkingPreparation: boolean;
  preparationReview: PreparationReviewState;
  ingredientContext?: IngredientContext;
  projection?: IngredientProjection;
  projectionError?: boolean;
  ingredientsTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpenIngredientsSheet: () => void;
  onRetryViewSave: () => void;
  onPrevOrIngredients: () => void;
  onNextOrComplete: () => void;
}

export function CooksModeFooterControls({
  currentViewSaveState,
  selectedMemberName,
  reimportAcknowledgement,
  hasInstructions,
  singlePageEnabled,
  stackedLayout,
  isEditing,
  currentStep,
  isPrepStep,
  isCompletionAction,
  isCompleting,
  checkingPreparation,
  preparationReview,
  ingredientContext,
  projection,
  projectionError,
  ingredientsTriggerRef,
  onOpenIngredientsSheet,
  onRetryViewSave,
  onPrevOrIngredients,
  onNextOrComplete,
}: CooksModeFooterControlsProps) {
  const { locale } = useLocale();
  const waitingForAssignedProjection = Boolean(
    isCompletionAction && ingredientContext?.context === 'assigned' && !projection
  );
  const showMobilePeek = stackedLayout && hasInstructions && !isPrepStep && !isEditing;
  const showBackButton = hasInstructions && !singlePageEnabled && !isPrepStep;
  const compactStepFooter = showBackButton && showMobilePeek;
  const backDisabled = stackedLayout ? currentStep === 0 : currentStep <= 1;
  const peekLabel = t('cook.ingredients', 'Ingredients', locale);
  const nextLabel = isCompletionAction
    ? checkingPreparation
      ? t('cook.checkPreparation', 'Check preparation', locale)
      : t('cook.cooked', 'Cooked', locale)
    : isPrepStep
      ? t('cook.letsCook', "Let's Cook", locale)
      : t('cook.next', 'Next', locale);
  const nextAriaLabel = isCompletionAction
    ? checkingPreparation
      ? t('cook.checkPreparation', 'Check preparation', locale)
      : t('cook.markCooked', 'Mark recipe as cooked', locale)
    : undefined;

  return (
    <>
      {currentViewSaveState === 'failed' && selectedMemberName && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body md:px-6"
        >
          <p className="min-w-0 flex-1 font-semibold text-hearth-ink">
            {tWithVars(
              'cook.viewSaveFailed',
              "View changed for now. Couldn't save for {{name}}.",
              {
                name: selectedMemberName,
              },
              locale
            )}
          </p>
          <Button type="button" variant="primary" size="md" onClick={onRetryViewSave}>
            {t('cook.viewRetry', 'Retry', locale)}
          </Button>
        </div>
      )}
      {reimportAcknowledgement && (
        <p role="status" className="shrink-0 px-4 py-2 text-sm font-semibold text-ink-body md:px-6">
          {t('recipes.reimportingInBackground', 'Reimporting in background', locale)}
        </p>
      )}
      <div
        data-testid="cooks-mode-controls"
        className={`px-3 sm:px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-6 flex flex-wrap items-center gap-2 sm:gap-3 bg-white border-t border-chrome-line shrink-0 ${isEditing ? 'max-md:hidden' : ''}`}
      >
        {showBackButton && (
          <button
            type="button"
            disabled={backDisabled}
            onClick={onPrevOrIngredients}
            data-testid="cooks-mode-step-prev"
            className={
              compactStepFooter
                ? 'inline-flex min-h-12 min-w-12 flex-1 items-center justify-center gap-1 rounded-2xl border border-chrome-line bg-white px-3 py-2 text-sm font-semibold text-ink-body transition hover:bg-charcoal-50 active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-50 sm:text-base'
                : 'inline-flex h-auto min-h-12 min-w-0 flex-auto items-center justify-center space-x-2 whitespace-normal rounded-2xl border border-chrome-line bg-white px-6 py-2 text-base font-semibold text-ink-body transition-all hover:bg-terracotta-50 active:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-50'
            }
          >
            <ChevronLeft
              size={compactStepFooter ? 18 : 22}
              aria-hidden="true"
              className="shrink-0"
            />
            {compactStepFooter ? (
              <span className="min-w-0 truncate">{t('cook.back', 'Back', locale)}</span>
            ) : (
              <span className="min-w-0 break-words">{t('cook.back', 'Back', locale)}</span>
            )}
          </button>
        )}
        {showMobilePeek && (
          <button
            ref={ingredientsTriggerRef}
            type="button"
            data-testid="cooks-mode-ingredients-peek"
            onClick={onOpenIngredientsSheet}
            aria-label={compactStepFooter ? peekLabel : undefined}
            title={compactStepFooter ? peekLabel : undefined}
            className={
              compactStepFooter
                ? 'inline-flex min-h-12 min-w-12 h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-chrome-line bg-white text-ink-body transition hover:bg-charcoal-50 active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body'
                : 'inline-flex h-auto min-h-12 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-2xl border border-chrome-line bg-white px-2.5 py-2 text-sm font-semibold text-ink-body transition hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body'
            }
          >
            <ListChecks size={20} aria-hidden="true" className="shrink-0 text-ink-body" />
            {!compactStepFooter && <span className="min-w-0 truncate">{peekLabel}</span>}
          </button>
        )}
        {!((projection?.preparation || projection?.dishPreparation) && isCompletionAction) && (
          <button
            type="button"
            disabled={isCompleting || !!preparationReview || waitingForAssignedProjection}
            aria-busy={waitingForAssignedProjection && !projectionError ? true : undefined}
            onClick={onNextOrComplete}
            data-testid="cooks-mode-step-next"
            aria-label={nextAriaLabel}
            className={
              compactStepFooter
                ? 'inline-flex min-h-12 min-w-12 flex-1 items-center justify-center gap-1 rounded-2xl bg-hearth-fill px-3 py-2 text-center text-sm font-bold leading-tight whitespace-normal text-cream-100 shadow-sm transition-all hover:bg-hearth-fill-hover active:bg-hearth-fill-active active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-50 sm:text-base'
                : 'inline-flex h-auto min-h-12 min-w-0 flex-auto items-center justify-center gap-1.5 whitespace-normal rounded-2xl bg-hearth-fill px-5 py-2 text-lg font-bold text-cream-100 shadow-sm transition-all hover:bg-hearth-fill-hover active:bg-hearth-fill-active active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-50'
            }
          >
            {isCompletionAction && !checkingPreparation && (
              <Check size={18} strokeWidth={2.5} aria-hidden="true" className="shrink-0" />
            )}
            <span className="min-w-0 break-words">{nextLabel}</span>
            {!isCompletionAction && (
              <ChevronRight
                size={compactStepFooter ? 18 : 20}
                aria-hidden="true"
                className="shrink-0"
              />
            )}
          </button>
        )}
      </div>
    </>
  );
}
