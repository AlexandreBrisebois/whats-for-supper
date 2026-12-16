import { useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeftRight, Check, Flag, UtensilsCrossed } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CookingStep } from '@/lib/cooking/stepParser';
import { t, tWithVars } from '@/locales';
import {
  CookSectionHeading,
  formatSectionHeading,
  resolveStepSectionHeadings,
  type SectionHeading,
  type StepSectionHeadingEntry,
} from './CookSectionHeading';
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
      className="inline-flex min-h-12 max-w-full items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-60"
    >
      <span
        className={`inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-hearth-line px-3 py-1 text-xs ${
          showOriginalAmounts
            ? 'bg-terracotta-50 font-bold text-hearth-ink'
            : 'bg-white font-semibold text-hearth-ink hover:bg-cream'
        }`}
      >
        <ArrowLeftRight size={14} aria-hidden="true" className="shrink-0" />
        <span className="min-w-0 break-words">
          {showOriginalAmounts
            ? t('cook.amountsOriginal', 'Original')
            : t('cook.amountsPlanned', 'Planned')}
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

interface IngredientStepGroup {
  key: string;
  header: SectionHeading | null;
  isFallback?: boolean;
  items: CookingIngredientItem[];
}

function resolveStepGroupHeader(
  stepNumber: number,
  steps: readonly CookingStep[] | undefined,
  sectionHeadings: readonly StepSectionHeadingEntry[],
  usedSectionKeys: Set<string>
): SectionHeading {
  const matchedIndex = steps?.findIndex((candidate) => candidate.index === stepNumber) ?? -1;
  const matched = matchedIndex >= 0 ? steps?.[matchedIndex] : undefined;
  const rawTitle = matched?.title?.trim() ?? '';
  const isCustomTitle =
    Boolean(rawTitle) &&
    !/^(?:step|étape)\s+\d+$/i.test(rawTitle) &&
    rawTitle !== (matched?.editableInstruction ?? matched?.instruction ?? '').trim();
  if (isCustomTitle) {
    return formatSectionHeading(rawTitle, stepNumber, true);
  }
  const sectionEntry = matchedIndex >= 0 ? sectionHeadings[matchedIndex] : undefined;
  if (sectionEntry?.heading) {
    const sectionKey = `${sectionEntry.heading.number ?? ''}:${sectionEntry.heading.title}`;
    if (!usedSectionKeys.has(sectionKey)) {
      usedSectionKeys.add(sectionKey);
      return sectionEntry.heading;
    }
  }
  return {
    number: null,
    title: tWithVars('cook.stepGroupHeader', 'Step {{number}}', { number: stepNumber }),
  };
}

function buildIngredientGroups(
  items: readonly CookingIngredientItem[],
  steps?: readonly CookingStep[]
): IngredientStepGroup[] {
  const hasStepGroups = items.some((item) => (item.stepNumbers?.length ?? 0) > 0);
  if (!hasStepGroups) {
    return [{ key: 'all', header: null, items: [...items] }];
  }

  const byStep = new Map<number, CookingIngredientItem[]>();
  const unbound: CookingIngredientItem[] = [];

  for (const item of items) {
    const validSteps = (item.stepNumbers ?? []).filter((num) => Number.isInteger(num) && num > 0);
    if (validSteps.length > 0) {
      const firstStep = Math.min(...validSteps);
      const bucket = byStep.get(firstStep) ?? [];
      bucket.push(item);
      byStep.set(firstStep, bucket);
    } else {
      unbound.push(item);
    }
  }

  const compareItems = (left: CookingIngredientItem, right: CookingIngredientItem) => {
    const leftName = (left.sortName ?? left.text).trim();
    const rightName = (right.sortName ?? right.text).trim();
    const diff = leftName.localeCompare(rightName, undefined, {
      sensitivity: 'base',
      numeric: true,
    });
    return diff !== 0 ? diff : left.key.localeCompare(right.key);
  };

  const sectionHeadings = steps ? resolveStepSectionHeadings(steps) : [];
  const usedSectionKeys = new Set<string>();

  const groups: IngredientStepGroup[] = [...byStep.entries()]
    .sort(([a], [b]) => a - b)
    .map(([stepNumber, groupItems]) => ({
      key: `step-${stepNumber}`,
      header: resolveStepGroupHeader(stepNumber, steps, sectionHeadings, usedSectionKeys),
      items: [...groupItems].sort(compareItems),
    }));

  if (unbound.length > 0) {
    groups.push({
      key: 'other',
      header: { number: null, title: t('cook.otherIngredients', 'Other') },
      isFallback: true,
      items: [...unbound].sort(compareItems),
    });
  }

  return groups;
}

export interface CooksModeIngredientsPrepProps {
  ingredients: CookingIngredientItem[];
  fallbackIngredients?: CookingIngredientItem[];
  steps?: CookingStep[];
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
  steps,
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
  const groups = buildIngredientGroups(activeIngredients, steps);

  return (
    <div className="min-w-0 space-y-3">
      {!hideHeader && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 font-heading text-xl font-bold leading-tight text-ink-body md:text-2xl">
            <span className="break-words">{t('cook.ingredients', 'Ingredients')}</span>
            {displayedServings != null ? (
              <span
                data-testid="cooking-portion-context"
                className={`break-words font-semibold ${showOriginalAmounts ? 'text-hearth-ink' : 'text-ink-muted'}`}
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
            <div className="flex max-w-full flex-wrap items-center gap-2">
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
        <div className="min-w-0 space-y-1.5">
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

          <div className="min-w-0 text-left">
            {groups.map((group, groupIndex) => (
              <div key={group.key} className="min-w-0">
                {group.header ? (
                  group.isFallback ? (
                    <p
                      data-testid="ingredient-step-group-header"
                      className={`pb-0.5 text-xs font-bold leading-tight text-ink-muted break-words ${
                        groupIndex === 0 ? 'pt-0.5' : 'pt-2'
                      }`}
                    >
                      {group.header.title}
                    </p>
                  ) : (
                    <CookSectionHeading
                      as="p"
                      size="xs"
                      data-testid="ingredient-step-group-header"
                      number={group.header.number}
                      title={group.header.title}
                      className={groupIndex === 0 ? 'pb-0.5 pt-0.5' : 'pb-0.5 pt-2'}
                    />
                  )
                ) : null}
                <div className="min-w-0 divide-y divide-chrome-line border-b border-chrome-line last:border-b-0">
                  {group.items.map(({ key: ing, text }) => {
                    const isChecked = Boolean(gathered[ing]);
                    return (
                      <button
                        key={ing}
                        type="button"
                        role="checkbox"
                        data-testid="ingredient-toggle"
                        aria-checked={isChecked}
                        onClick={() => onToggleIngredient(ing)}
                        className="group flex min-h-12 w-full min-w-0 items-center gap-3 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                      >
                        <div
                          aria-hidden="true"
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                            isChecked
                              ? 'border border-garden-fill bg-garden-fill text-white'
                              : 'border-[1.5px] border-chrome-line bg-white group-hover:border-icon-affordance'
                          }`}
                        >
                          {isChecked ? <Check size={12} strokeWidth={3.5} /> : null}
                        </div>
                        <span className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-ink-body">
                          {text}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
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
