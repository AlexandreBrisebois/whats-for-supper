'use client';

import { ChevronDown, Sparkles } from 'lucide-react';
import { useId, useState } from 'react';
import { FlatIngredientChecklist } from '@/components/cooking/IngredientChecklistRow';
import type { IngredientContext } from '@/lib/api/recipes';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { useDishChecklist } from './useDishChecklist';
import { useDishIngredientProjection } from './useDishIngredientProjection';

interface TonightMenuIngredientsSectionProps {
  recipeId: string;
  recipeName?: string;
  description?: string;
  ingredients: string[];
  ingredientContext?: IngredientContext | null;
  isMultiDish?: boolean;
  alwaysExpanded?: boolean;
}

export function TonightMenuIngredientsSection({
  recipeId,
  recipeName,
  description,
  ingredients,
  ingredientContext,
  isMultiDish = false,
  alwaysExpanded = false,
}: TonightMenuIngredientsSectionProps) {
  const { locale } = useLocale();
  const detailsId = useId();
  const currentKey = `${recipeId}:${JSON.stringify(ingredientContext ?? null)}`;
  const [retriedKey, setRetriedKey] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState({ recipeId, expanded: false });
  if (disclosure.recipeId !== recipeId) {
    setDisclosure({ recipeId, expanded: false });
  }
  const expanded = alwaysExpanded || (disclosure.recipeId === recipeId && disclosure.expanded);
  const { projection, projectionError, resetProjection, reloadProjection } =
    useDishIngredientProjection({
      recipeId,
      expanded,
      ingredientContext,
    });
  const datedReading = ingredientContext !== undefined;
  const { items, gathered, readyLabel, onToggle } = useDishChecklist({
    recipeId,
    ingredientContext,
    projection,
    undatedIngredients: ingredients,
  });
  const errorRole = alwaysExpanded && retriedKey !== currentKey ? 'status' : 'alert';

  return (
    <>
      {!alwaysExpanded && (
        <button
          type="button"
          data-testid="tonight-ingredients-toggle"
          aria-expanded={expanded}
          aria-controls={detailsId}
          onClick={() => {
            if (!expanded) resetProjection();
            setDisclosure({ recipeId, expanded: !expanded });
          }}
          className="mt-1 flex min-h-12 min-w-12 max-w-full flex-wrap items-center justify-start gap-x-2 gap-y-0.5 self-start rounded-xl px-2 py-3 text-left text-base font-medium leading-normal text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        >
          <span className="min-w-0 break-words">
            {expanded
              ? t('home.hideIngredients', 'Hide ingredients', locale)
              : t('home.viewIngredients', 'View ingredients', locale)}
          </span>
          {readyLabel && (
            <span
              data-testid="tonight-ingredients-ready-count"
              className="text-sm font-semibold text-garden-ink"
            >
              · {readyLabel}
            </span>
          )}
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={expanded ? 'shrink-0 rotate-180' : 'shrink-0'}
          />
        </button>
      )}
      <div id={detailsId} hidden={!expanded}>
        {expanded && (
          <section
            className={alwaysExpanded ? '' : 'mt-6 border-t border-chrome-line pt-6'}
            aria-labelledby={`${detailsId}-title`}
          >
            <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                {alwaysExpanded && isMultiDish && recipeName && (
                  <p
                    data-testid="tonight-prep-headline-name"
                    className="font-heading text-lg font-bold leading-snug text-ink-body break-words"
                  >
                    {recipeName}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h4
                    id={`${detailsId}-title`}
                    className={
                      alwaysExpanded && isMultiDish && recipeName
                        ? 'text-sm font-medium text-ink-muted'
                        : 'text-base font-semibold text-ink-body'
                    }
                    data-testid="ingredients-info-title"
                  >
                    {t('home.ingredientsAndInfo', 'Ingredients & info', locale)}
                    {projection?.targetServings != null &&
                      ` · ${tWithVars('recipes.portionCount', '{{count}} portions', { count: projection.targetServings }, locale)}`}
                  </h4>
                  {alwaysExpanded && readyLabel && (
                    <span
                      data-testid="tonight-ingredients-ready-count"
                      className="text-sm font-semibold text-garden-ink"
                    >
                      · {readyLabel}
                    </span>
                  )}
                </div>
              </div>
              <Sparkles size={16} className="shrink-0 text-sunlight-ink" aria-hidden="true" />
            </div>
            {description && (
              <p className="text-sm text-ink-muted leading-relaxed mb-5 font-medium italic">
                {description}
              </p>
            )}

            {datedReading && !projection && !projectionError && (
              <p role="status" className="mb-4 text-sm text-ink-muted">
                {t('recipes.projectionLoading', 'Loading ingredients for this date…', locale)}
              </p>
            )}
            {projectionError && (
              <div
                role={errorRole}
                data-testid="tonight-ingredients-error"
                className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body"
              >
                <p className="min-w-0 flex-1 font-semibold">
                  {t(
                    'recipes.projectionFailed',
                    'Could not confirm ingredients for this supper.',
                    locale
                  )}
                </p>
                {ingredientContext && (
                  <button
                    type="button"
                    data-testid="tonight-ingredients-retry"
                    className="min-h-12 min-w-12 rounded-xl bg-hearth-fill px-4 py-2 text-sm font-semibold text-cream-100 hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                    onClick={() => {
                      setRetriedKey(currentKey);
                      reloadProjection.current();
                    }}
                  >
                    {t('common.retry', 'Retry', locale)}
                  </button>
                )}
              </div>
            )}
            {(projection?.status === 'partial' || projection?.status === 'unresolved') && (
              <p className="mb-4 text-sm text-ink-muted">
                {t(
                  'recipes.projectionReview',
                  'Some amounts need review. Consult the original recipe.',
                  locale
                )}
              </p>
            )}
            <div className={alwaysExpanded ? 'mb-2' : 'mb-6'}>
              {items.length > 0 && (
                <FlatIngredientChecklist items={items} gathered={gathered} onToggle={onToggle} />
              )}
              {items.length === 0 && (!datedReading || projection) && (
                <span className="text-sm text-ink-muted italic">
                  {t('home.noIngredients', 'No ingredients listed', locale)}
                </span>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
