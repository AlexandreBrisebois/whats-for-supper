'use client';

import { ChevronDown, Sparkles } from 'lucide-react';
import { useId, useState } from 'react';
import type { IngredientContext } from '@/lib/api/recipes';
import { ingredientProjectionText } from '@/lib/ingredient-presentation';
import { t, tWithVars } from '@/locales';
import { useDishIngredientProjection } from './useDishIngredientProjection';

interface TonightMenuIngredientsSectionProps {
  recipeId: string;
  description?: string;
  ingredients: string[];
  ingredientContext?: IngredientContext | null;
}

export function TonightMenuIngredientsSection({
  recipeId,
  description,
  ingredients,
  ingredientContext,
}: TonightMenuIngredientsSectionProps) {
  const detailsId = useId();
  const [disclosure, setDisclosure] = useState({ recipeId, expanded: false });
  // Reset before rendering another identity, while retaining same-recipe hydration.
  if (disclosure.recipeId !== recipeId) {
    setDisclosure({ recipeId, expanded: false });
  }
  const expanded = disclosure.recipeId === recipeId && disclosure.expanded;
  const { projection, projectionError, resetProjection, reloadProjection } =
    useDishIngredientProjection({
      recipeId,
      expanded,
      ingredientContext,
    });
  const datedReading = ingredientContext !== undefined;
  const displayedIngredients = datedReading
    ? (projection?.lines ?? []).map(ingredientProjectionText)
    : ingredients;

  return (
    <>
      <button
        type="button"
        data-testid="tonight-ingredients-toggle"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => {
          if (!expanded) resetProjection();
          setDisclosure({ recipeId, expanded: !expanded });
        }}
        className="mt-1 flex min-h-12 min-w-12 items-center justify-start gap-2 self-start rounded-xl px-2 py-3 text-base font-medium leading-normal text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
      >
        {expanded
          ? t('home.hideIngredients', 'Hide ingredients')
          : t('home.viewIngredients', 'View ingredients')}
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={expanded ? 'shrink-0 rotate-180' : 'shrink-0'}
        />
      </button>
      <div id={detailsId} hidden={!expanded}>
        {expanded && (
          <section
            className="mt-6 border-t border-chrome-line pt-6"
            aria-labelledby={`${detailsId}-title`}
          >
            <div className="mb-6 flex items-center justify-between gap-3">
              <h4
                id={`${detailsId}-title`}
                className="text-base font-semibold text-ink-body"
                data-testid="ingredients-info-title"
              >
                {t('home.ingredientsAndInfo', 'Ingredients & info')}
                {projection?.targetServings != null &&
                  ` · ${tWithVars('recipes.portionCount', '{{count}} portions', { count: projection.targetServings })}`}
              </h4>
              <Sparkles size={16} className="shrink-0 text-sunlight-ink" aria-hidden="true" />
            </div>
            {description && (
              <p className="text-sm text-ink-muted leading-relaxed mb-8 font-medium italic">
                {description}
              </p>
            )}

            {datedReading && !projection && !projectionError && (
              <p role="status" className="mb-4 text-sm text-ink-muted">
                {t('recipes.projectionLoading', 'Loading ingredients for this date…')}
              </p>
            )}
            {projectionError && (
              <p role="alert" className="mb-4 text-sm text-ink-body">
                {t('recipes.projectionFailed', 'Could not confirm ingredients for this supper.')}{' '}
                {ingredientContext && (
                  <button
                    type="button"
                    data-testid="tonight-ingredients-retry"
                    className="min-h-12 min-w-12 rounded-xl px-3 font-semibold underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    onClick={() => reloadProjection.current()}
                  >
                    {t('common.retry', 'Retry')}
                  </button>
                )}
              </p>
            )}
            {(projection?.status === 'partial' || projection?.status === 'unresolved') && (
              <p className="mb-4 text-sm text-ink-muted">
                {t(
                  'recipes.projectionReview',
                  'Some amounts need review. Consult the original recipe.'
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-2 mb-8">
              {displayedIngredients.map((ing, i) => (
                <span
                  key={i}
                  className="text-sm font-medium bg-charcoal/10 px-3 py-1.5 rounded-xl text-ink-body"
                >
                  {ing}
                </span>
              ))}
              {displayedIngredients.length === 0 && (!datedReading || projection) && (
                <span className="text-sm text-ink-muted italic">
                  {t('home.noIngredients', 'No ingredients listed')}
                </span>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}
