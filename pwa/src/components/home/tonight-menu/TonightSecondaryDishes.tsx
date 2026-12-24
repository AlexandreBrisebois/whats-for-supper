'use client';

import { ChevronDown, Utensils } from 'lucide-react';
import { useId, useState } from 'react';
import { FlatIngredientChecklist } from '@/components/cooking/IngredientChecklistRow';
import type { IngredientContext } from '@/lib/api/recipes';
import { getImageUrl } from '@/lib/imageUtils';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { useDishChecklist } from './useDishChecklist';
import { useDishIngredientProjection } from './useDishIngredientProjection';

function DishRowThumbnail({ image }: { image?: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = image ? getImageUrl(image) : null;
  const showImage = Boolean(src) && failedSrc !== src;
  return (
    <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-cream text-garden-ink flex items-center justify-center">
      {showImage && src ? (
        <img
          src={src}
          alt=""
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <Utensils size={16} aria-hidden="true" />
      )}
    </div>
  );
}

function SecondaryDishIngredients({
  dishId,
  recipeId,
  ingredientContext,
}: {
  dishId: string;
  recipeId: string;
  ingredientContext?: IngredientContext | null;
}) {
  const { locale } = useLocale();
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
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
  });

  return (
    <div className="px-1 pb-1">
      <button
        type="button"
        data-testid={`tonight-dish-ingredients-toggle-${dishId}`}
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => {
          if (!expanded) resetProjection();
          setExpanded((prev) => !prev);
        }}
        className="flex min-h-12 min-w-12 max-w-full flex-wrap items-center justify-start gap-x-1.5 gap-y-0.5 rounded-xl px-1 py-1.5 text-left text-sm font-medium text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
      >
        <span className="min-w-0 break-words">
          {expanded
            ? t('home.hideIngredients', 'Hide ingredients', locale)
            : t('home.viewIngredients', 'View ingredients', locale)}
        </span>
        {readyLabel && (
          <span
            data-testid={`tonight-dish-ingredients-ready-count-${dishId}`}
            className="text-xs font-semibold text-garden-ink"
          >
            · {readyLabel}
          </span>
        )}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={expanded ? 'shrink-0 rotate-180' : 'shrink-0'}
        />
      </button>
      <div id={detailsId} hidden={!expanded}>
        {expanded && (
          <div data-testid={`tonight-dish-ingredients-list-${dishId}`} className="mt-2 pb-2">
            {projection?.targetServings != null && (
              <p className="mb-2 text-xs font-semibold text-ink-muted">
                {tWithVars(
                  'recipes.portionCount',
                  '{{count}} portions',
                  {
                    count: projection.targetServings,
                  },
                  locale
                )}
              </p>
            )}
            {datedReading && !projection && !projectionError && (
              <p role="status" className="mb-2 text-xs text-ink-muted">
                {t('recipes.projectionLoading', 'Loading ingredients for this date…', locale)}
              </p>
            )}
            {projectionError && (
              <div
                role="alert"
                className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs text-ink-body"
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
                    data-testid={`tonight-dish-ingredients-retry-${dishId}`}
                    className="min-h-12 min-w-12 rounded-xl bg-hearth-fill px-3 py-2 text-xs font-semibold text-cream-100 hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    onClick={() => reloadProjection.current()}
                  >
                    {t('common.retry', 'Retry', locale)}
                  </button>
                )}
              </div>
            )}
            {(projection?.status === 'partial' || projection?.status === 'unresolved') && (
              <p className="mb-2 text-xs text-ink-muted">
                {t(
                  'recipes.projectionReview',
                  'Some amounts need review. Consult the original recipe.',
                  locale
                )}
              </p>
            )}
            {items.length > 0 && (
              <FlatIngredientChecklist items={items} gathered={gathered} onToggle={onToggle} />
            )}
            {items.length === 0 && (!datedReading || projection) && (
              <span className="text-xs text-ink-muted italic">
                {t('home.noIngredients', 'No ingredients listed', locale)}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

interface TonightSecondaryDishesProps {
  dishes: SupperDish[];
  ingredientContext?: IngredientContext | null;
  onCookMode?: (id: string) => void;
}

export function TonightSecondaryDishes({
  dishes,
  ingredientContext,
  onCookMode,
}: TonightSecondaryDishesProps) {
  const { locale } = useLocale();
  if (dishes.length === 0) return null;

  return (
    <ul
      data-testid="tonight-other-dishes"
      className="mt-4 flex flex-col divide-y divide-chrome-line border-t border-chrome-line pt-2"
    >
      {dishes.map((dish, idx) => {
        const dishId = dish.recipe.id ?? `dish-${idx}`;
        const dishName = dish.recipe.name || t('recipes.unknownRecipe', 'Unknown Recipe', locale);
        const prepDate = dish.preparation?.preparedOn?.toString() ?? '';
        return (
          <li key={dishId} data-testid={`tonight-dish-row-${dishId}`} className="py-1">
            <div className="flex min-h-12 w-full items-center gap-3 px-1 py-1.5">
              <DishRowThumbnail image={dish.recipe.image} />
              <div className="min-w-0 flex-1">
                <p className="font-heading text-base font-bold text-ink-body leading-snug break-words">
                  {dishName}
                </p>
                {prepDate && (
                  <p className="text-xs font-semibold text-garden-ink">
                    {tWithVars(
                      'cook.preparedOn',
                      'Prepared {{date}}',
                      {
                        date: formatSupperPlanDate(prepDate, locale),
                      },
                      locale
                    )}
                  </p>
                )}
              </div>
              {dish.recipe.id && (
                <button
                  type="button"
                  data-testid={`tonight-dish-cook-${dishId}`}
                  onClick={() => onCookMode?.(dish.recipe.id!)}
                  aria-label={`${t('home.cook', 'Cook', locale)} ${dishName}`}
                  className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-2xl border border-hearth-line bg-white px-3.5 py-2 text-sm font-semibold text-hearth-ink transition-colors hover:bg-terracotta-50 active:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                >
                  {t('home.cook', 'Cook', locale)}
                </button>
              )}
            </div>
            {dish.recipe.id && ingredientContext !== undefined && (
              <SecondaryDishIngredients
                dishId={dishId}
                recipeId={dish.recipe.id}
                ingredientContext={ingredientContext}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
