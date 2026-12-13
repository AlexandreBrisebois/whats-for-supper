import { useState } from 'react';
import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeftRight, Check, CheckCircle2, Flag, UtensilsCrossed } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t, tWithVars } from '@/locales';
import type { CookingIngredientItem } from './types';

export interface CooksModeAmountsPillProps {
  showOriginalAmounts: boolean;
  disabled?: boolean;
  onToggle: (showOriginal: boolean) => void;
}

export function CooksModeAmountsPill({
  showOriginalAmounts,
  disabled = false,
  onToggle,
}: CooksModeAmountsPillProps) {
  return (
    <button
      type="button"
      data-testid="cooks-mode-amounts-toggle"
      aria-pressed={showOriginalAmounts}
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onToggle(!showOriginalAmounts);
      }}
      className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span
        className={`inline-flex h-8 items-center gap-1.5 rounded-full border border-hearth-line px-3 text-xs transition-colors ${
          showOriginalAmounts
            ? 'bg-terracotta-50 font-bold text-hearth-ink'
            : 'bg-white font-semibold text-hearth-ink hover:bg-cream'
        }`}
      >
        <ArrowLeftRight size={14} aria-hidden="true" className="shrink-0" />
        <span>
          {showOriginalAmounts
            ? t('cook.amountsPlanned', 'Planned')
            : t('cook.amountsOriginal', 'Original')}
        </span>
      </span>
    </button>
  );
}

export interface CooksModeNoStepsCardProps {
  contentError: boolean;
  canReimport?: boolean;
  onRetry: () => void;
  onReportSteps: () => void;
  onOpenDetails: () => void;
}

export function CooksModeNoStepsCard({
  contentError,
  canReimport,
  onRetry,
  onReportSteps,
  onOpenDetails,
}: CooksModeNoStepsCardProps) {
  return (
    <div
      data-testid="cooks-mode-no-steps"
      className={`space-y-5 rounded-3xl border p-6 text-ink-body ${
        contentError ? 'border-hearth-line bg-terracotta-50' : 'border-chrome-line bg-white'
      }`}
    >
      <p
        role={contentError ? 'alert' : 'status'}
        className={`text-lg font-bold ${contentError ? 'text-hearth-ink' : 'text-ink-body'}`}
      >
        {contentError
          ? t('cook.instructionsLoadError', 'Could not load cooking instructions.')
          : t(
              'cook.instructionsUnavailable',
              'Cooking instructions are not available for this recipe.'
            )}
      </p>
      <p className="text-sm text-ink-muted">
        {t(
          'cook.instructionsRecovery',
          'You can open recipe details to view the original, or mark this recipe as cooked.'
        )}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button data-testid="cooks-mode-content-retry" onClick={onRetry}>
          {t('common.retry', 'Retry')}
        </Button>
        {canReimport && (
          <Button variant="secondary" onClick={onReportSteps}>
            {t('cook.reportSteps', 'Report steps')}
          </Button>
        )}
        <Button variant="secondary" onClick={onOpenDetails}>
          {t('cook.recipeDetails', 'Recipe details')}
        </Button>
      </div>
    </div>
  );
}

export interface CooksModeIngredientsPrepProps {
  ingredients: CookingIngredientItem[];
  fallbackIngredients?: CookingIngredientItem[];
  gathered: Record<string, boolean>;
  hasIngredientContext?: boolean;
  displayedServings?: number | null;
  showOriginalAmounts?: boolean;
  amountsPill?: ReactNode;
  projectionLoading?: boolean;
  projectionError?: boolean;
  onRetryProjection?: () => void;
  onOpenDetails?: () => void;
  onToggleIngredient: (key: string) => void;
  onReportIngredients?: () => void;
  spreadColumn?: boolean;
  hideHeader?: boolean;
}

export function CooksModeIngredientsPrep({
  ingredients,
  fallbackIngredients = [],
  gathered,
  hasIngredientContext = false,
  displayedServings = null,
  showOriginalAmounts = false,
  amountsPill,
  projectionLoading = false,
  projectionError = false,
  onRetryProjection,
  onOpenDetails,
  onToggleIngredient,
  onReportIngredients,
  spreadColumn = false,
  hideHeader = false,
}: CooksModeIngredientsPrepProps) {
  const [showOriginalFallback, setShowOriginalFallback] = useState(false);

  const activeIngredients =
    ingredients.length > 0
      ? ingredients
      : projectionError && showOriginalFallback && fallbackIngredients.length > 0
        ? fallbackIngredients
        : [];
  const usingOriginalFallback = ingredients.length === 0 && activeIngredients.length > 0;

  return (
    <div className="space-y-5">
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 font-heading text-2xl font-bold leading-tight text-ink-body md:text-3xl">
            <span>{t('cook.ingredients', 'Ingredients')}</span>
            {displayedServings != null ? (
              <span
                data-testid="cooking-portion-context"
                className={`font-semibold ${showOriginalAmounts ? 'text-hearth-ink' : 'text-ink-muted'}`}
              >
                ·{' '}
                {tWithVars('recipes.portionCount', '{{count}} portions', {
                  count: displayedServings,
                })}
              </span>
            ) : hasIngredientContext ? (
              <span data-testid="cooking-portion-context" className="sr-only" />
            ) : null}
          </h3>
          {(amountsPill || (spreadColumn && onReportIngredients)) && (
            <div className="flex items-center gap-2">
              {amountsPill}
              {spreadColumn && onReportIngredients && (
                <button
                  type="button"
                  data-testid="cooks-mode-report-ingredients"
                  aria-label="Report issue with ingredients"
                  onClick={onReportIngredients}
                  className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-hearth-ink shadow-sm transition hover:bg-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <Flag size={20} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {activeIngredients.length > 0 ? (
        <div className="space-y-6">
          {usingOriginalFallback && (
            <div
              role="status"
              data-testid="cooks-mode-original-ingredients-notice"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body"
            >
              <p className="min-w-0 flex-1 font-medium text-hearth-ink">
                {t('cook.showingOriginalAmounts', 'Showing original recipe amounts (unscaled).')}
              </p>
              <div className="flex flex-wrap gap-2">
                {onRetryProjection && (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    className="min-h-12"
                    onClick={onRetryProjection}
                  >
                    {t('common.retry', 'Retry')}
                  </Button>
                )}
                {onOpenDetails && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    className="min-h-12"
                    onClick={onOpenDetails}
                  >
                    {t('cook.recipeDetails', 'Recipe details')}
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center gap-2 text-garden-ink">
            <CheckCircle2 size={16} />
            <span className="text-sm font-semibold">
              {tWithVars('cook.ingredientsReady', '{{ready}} of {{total}} ready', {
                ready: activeIngredients.filter(({ key }) => gathered[key]).length,
                total: activeIngredients.length,
              })}
            </span>
          </div>

          <div
            className={`grid grid-cols-1 gap-4 text-left ${spreadColumn ? '' : 'xl:grid-cols-2'}`}
          >
            {activeIngredients.map(({ key: ing, text }, idx) => {
              const isChecked = !!gathered[ing];
              return (
                <motion.button
                  key={idx}
                  role="checkbox"
                  data-testid="ingredient-toggle"
                  aria-checked={isChecked}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: idx * 0.03 }}
                  onClick={() => onToggleIngredient(ing)}
                  className={`group flex items-center p-4 md:p-5 rounded-[1.5rem] w-full text-left border transition-all ${
                    isChecked
                      ? 'bg-sage-50 border-garden-line'
                      : 'bg-white border-chrome-line shadow-sm hover:border-chrome-line'
                  }`}
                >
                  <div
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 mr-4 transition-all ${
                      isChecked
                        ? 'bg-garden-fill border-sage-700 text-white'
                        : 'border-chrome-line group-hover:border-icon-affordance'
                    }`}
                  >
                    {isChecked && <Check size={14} strokeWidth={4} />}
                  </div>
                  <span
                    className={`text-lg font-bold transition-all ${
                      isChecked ? 'text-ink-muted line-through' : 'text-ink-body'
                    }`}
                  >
                    {text}
                  </span>
                </motion.button>
              );
            })}
          </div>
        </div>
      ) : projectionLoading ? (
        <div
          role="status"
          data-testid="cooks-mode-projection-loading"
          className="py-16 px-8 rounded-[2.5rem] bg-cream border border-chrome-line flex flex-col items-center text-center"
        >
          <UtensilsCrossed size={32} className="text-icon-affordance mb-4" aria-hidden="true" />
          <p className="text-ink-body font-semibold max-w-xs">
            {t('cook.loadingScaledAmounts', 'Loading scaled amounts…')}
          </p>
        </div>
      ) : projectionError ? (
        <div
          data-testid="cooks-mode-projection-unavailable"
          className="py-12 px-6 md:px-8 rounded-[2.5rem] bg-terracotta-50 border border-hearth-line flex flex-col items-center text-center gap-4"
        >
          <UtensilsCrossed size={32} className="text-hearth-ink" aria-hidden="true" />
          <div className="space-y-2 max-w-md">
            <p className="text-hearth-ink font-semibold text-base">
              {t('cook.scaledAmountsUnavailable', 'Scaled amounts could not be confirmed yet.')}
            </p>
            <p className="text-sm text-ink-body">
              {t(
                'cook.scaledAmountsRecovery',
                'Retry to load scaled amounts, view the original unscaled ingredients, or open recipe details.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            {onRetryProjection && (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="min-h-12"
                data-testid="cooks-mode-projection-retry"
                onClick={onRetryProjection}
              >
                {t('common.retry', 'Retry')}
              </Button>
            )}
            {fallbackIngredients.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                className="min-h-12"
                data-testid="cooks-mode-show-original-ingredients"
                onClick={() => setShowOriginalFallback(true)}
              >
                {t('cook.showOriginalIngredients', 'Show original ingredients')}
              </Button>
            )}
            {onOpenDetails && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                className="min-h-12"
                data-testid="cooks-mode-projection-details"
                onClick={onOpenDetails}
              >
                {t('cook.recipeDetails', 'Recipe details')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="py-16 px-8 rounded-[2.5rem] bg-charcoal-100 border border-dashed border-chrome-line flex flex-col items-center text-center">
          <UtensilsCrossed size={32} className="text-icon-affordance mb-4" />
          <p className="text-ink-muted font-semibold max-w-xs">
            {t(
              'cook.extractionInProgress',
              "Extraction in progress... we're still identifying the exact quantities."
            )}
          </p>
        </div>
      )}
    </div>
  );
}
