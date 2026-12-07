'use client';

import {
  Utensils,
  UtensilsCrossed,
  ArrowRightLeft,
  Sparkles,
  ChevronDown,
  Clock,
  Users,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { getIngredientProjection, type IngredientContext } from '@/lib/api/recipes';
import type { IngredientProjection } from '@/lib/api/generated/models';
import { ingredientProjectionText } from '@/lib/ingredient-presentation';
import { subscribeIngredientProjectionInvalidation } from '@/lib/ingredient-projection-invalidation';
import { getImageUrl } from '@/lib/imageUtils';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { TonightRecipeImage } from './TonightRecipeImage';
import { t, tWithVars } from '@/locales';
import { formatRecipeTime } from '@/lib/duration';

// ---------------------------------------------------------------------------
// TonightCardBase — shared Solar Earth card shell used by TonightMenuCard and
// TonightPivotCard. Content and controls stay in ordinary document flow.
// ---------------------------------------------------------------------------
interface TonightCardBaseProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  className?: string;
}

export function TonightCardBase({ children, className, ...rest }: TonightCardBaseProps) {
  return (
    <div
      className={cn(
        'rounded-[3rem] bg-white shadow-[0_24px_60px_-24px] shadow-charcoal/20 border border-white',
        className
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------

function DishRowThumbnail({ image }: { image?: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = image ? getImageUrl(image) : null;
  const showImage = Boolean(src) && failedSrc !== src;
  return (
    <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-xl bg-cream text-garden-ink flex items-center justify-center">
      {showImage && src ? (
        /* eslint-disable-next-line @next/next/no-img-element */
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

interface UseDishIngredientProjectionParams {
  recipeId: string;
  expanded: boolean;
  ingredientContext?: IngredientContext | null;
}

function useDishIngredientProjection({
  recipeId,
  expanded,
  ingredientContext,
}: UseDishIngredientProjectionParams) {
  const contextKey = ingredientContext ? JSON.stringify([recipeId, ingredientContext]) : null;
  const [projectionRead, setProjectionRead] = useState<{
    key: string;
    data?: IngredientProjection;
    error?: boolean;
  } | null>(null);
  const reloadProjection = useRef<() => void>(() => {});
  const projection = projectionRead?.key === contextKey ? projectionRead?.data : undefined;
  const projectionError =
    ingredientContext === null || (projectionRead?.key === contextKey && projectionRead?.error);

  useEffect(() => {
    if (!expanded || !contextKey) return;
    let active = true;
    let generation = 0;
    const [id, context] = JSON.parse(contextKey);
    const load = () => {
      // Invalidation revokes the old read synchronously, before React renders.
      const request = ++generation;
      setProjectionRead(null);
      void getIngredientProjection(id, context)
        .then((data) => {
          if (active && request === generation) setProjectionRead({ key: contextKey, data });
        })
        .catch(() => {
          if (active && request === generation) setProjectionRead({ key: contextKey, error: true });
        });
    };
    reloadProjection.current = load;
    load();
    const unsubscribe = subscribeIngredientProjectionInvalidation(context, load);
    return () => {
      active = false;
      generation++;
      reloadProjection.current = () => {};
      unsubscribe();
    };
  }, [expanded, contextKey]);

  return {
    projection,
    projectionError,
    resetProjection: () => setProjectionRead(null),
    reloadProjection,
  };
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
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const { projection, projectionError, resetProjection, reloadProjection } =
    useDishIngredientProjection({
      recipeId,
      expanded,
      ingredientContext,
    });
  const datedReading = ingredientContext !== undefined;
  const displayedIngredients = (projection?.lines ?? []).map(ingredientProjectionText);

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
        className="flex min-h-12 min-w-12 items-center justify-start gap-1.5 rounded-xl px-1 py-1.5 text-sm font-medium text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
      >
        {expanded
          ? t('home.hideIngredients', 'Hide ingredients')
          : t('home.viewIngredients', 'View ingredients')}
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
                {tWithVars('recipes.portionCount', '{{count}} portions', {
                  count: projection.targetServings,
                })}
              </p>
            )}
            {datedReading && !projection && !projectionError && (
              <p role="status" className="mb-2 text-xs text-ink-muted">
                {t('recipes.projectionLoading', 'Loading ingredients for this date…')}
              </p>
            )}
            {projectionError && (
              <p role="alert" className="mb-2 text-xs text-ink-body">
                {t('recipes.projectionFailed', 'Could not confirm ingredients for this supper.')}{' '}
                {ingredientContext && (
                  <button
                    type="button"
                    data-testid={`tonight-dish-ingredients-retry-${dishId}`}
                    className="min-h-12 min-w-12 rounded-xl px-2 font-semibold underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    onClick={() => reloadProjection.current()}
                  >
                    {t('common.retry', 'Retry')}
                  </button>
                )}
              </p>
            )}
            {(projection?.status === 'partial' || projection?.status === 'unresolved') && (
              <p className="mb-2 text-xs text-ink-muted">
                {t(
                  'recipes.projectionReview',
                  'Some amounts need review. Consult the original recipe.'
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {displayedIngredients.map((ing, i) => (
                <span
                  key={i}
                  className="text-xs font-medium bg-charcoal/10 px-2.5 py-1 rounded-xl text-ink-body"
                >
                  {ing}
                </span>
              ))}
              {displayedIngredients.length === 0 && (!datedReading || projection) && (
                <span className="text-xs text-ink-muted italic">
                  {t('home.noIngredients', 'No ingredients listed')}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

interface TonightMenuCardProps {
  recipeId: string;
  recipeName: string;
  description?: string;
  imageUrl?: string;
  totalTime?: string;
  ingredients?: string[];
  dishes?: SupperDish[];
  hostingTitle?: string | null;
  ingredientContext?: IngredientContext | null;
  onCookMode?: (id: string) => void;
  onSkip?: (id: string) => void;
}

export function TonightMenuCard({
  recipeId,
  recipeName,
  description,
  imageUrl,
  totalTime,
  ingredients = [],
  dishes,
  hostingTitle,
  ingredientContext,
  onCookMode,
  onSkip,
}: TonightMenuCardProps) {
  const otherDishes = dishes && dishes.length > 1 ? dishes.slice(1) : [];
  const headlinePrepDate = dishes?.[0]?.preparation?.preparedOn?.toString() ?? '';
  const firstUnpreparedRecipeId = dishes?.find((d) => !d.preparation)?.recipe.id ?? recipeId;
  const detailsId = useId();
  const [disclosure, setDisclosure] = useState({ recipeId, expanded: false });
  // Reset before rendering another identity, while retaining same-recipe hydration.
  if (disclosure.recipeId !== recipeId) {
    setDisclosure({ recipeId, expanded: false });
  }
  const expanded = disclosure.recipeId === recipeId && disclosure.expanded;
  const formattedTime = formatRecipeTime(totalTime);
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
    <div className="w-full min-w-0 [overflow-wrap:anywhere]" data-testid="tonight-menu-card">
      <TonightCardBase className="flex flex-col p-6 [container-type:inline-size]">
        <div className="flex flex-wrap justify-between items-center gap-2 mb-3 px-1">
          <h2 className="font-heading text-base font-medium text-ink-muted">
            {t('home.tonightsMenu', "Tonight's menu")}
          </h2>
          {formattedTime && (
            <span className="inline-flex max-w-full items-center gap-2 text-sm font-semibold text-hearth-ink bg-terracotta-50 px-3 py-2 rounded-full uppercase tracking-wide">
              <Clock size={14} aria-hidden="true" className="shrink-0" />
              {tWithVars('common.readyIn', 'READY IN {{time}}', {
                time: formattedTime,
              })}
            </span>
          )}
        </div>

        {/* Keep food visible under text growth; page flow absorbs further space pressure. */}
        <TonightRecipeImage
          key={`${recipeId}:${imageUrl}`}
          imageUrl={imageUrl}
          alt={recipeName}
          className="aspect-[5/4] mb-4"
          fallback={<Utensils size={28} />}
        />

        <div className="flex flex-col gap-2 px-1">
          {hostingTitle && (
            <p
              data-testid="tonight-hosting-badge"
              className="inline-flex w-fit max-w-full items-center gap-1.5 rounded-full border border-sunlight-line bg-ochre-50 px-3 py-1 text-xs font-bold text-sunlight-ink"
            >
              <Users size={14} aria-hidden="true" className="shrink-0" />
              <span className="truncate">
                {tWithVars('hostingHost.tonightHostingBadge', 'Hosting · {{title}}', {
                  title: hostingTitle,
                })}
              </span>
            </p>
          )}
          <h3 className="font-heading text-[2rem] font-black text-ink-body leading-tight tracking-tight">
            {recipeName || (
              <span className="text-ink-muted italic text-xl">
                {t('home.preparingRecipe', 'Preparing recipe…')}
              </span>
            )}
          </h3>
          {headlinePrepDate && (
            <p
              data-testid="tonight-headline-prepared"
              className="text-sm font-semibold text-garden-ink"
            >
              {tWithVars('cook.preparedOn', 'Prepared {{date}}', {
                date: formatSupperPlanDate(headlinePrepDate),
              })}
            </p>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            onClick={() => onCookMode?.(firstUnpreparedRecipeId)}
            className="flex min-w-[min(100%,6.5em)] max-w-full flex-[1_1_6em] items-center justify-center gap-1.5 min-h-14 px-2 py-3 rounded-[1.5rem] bg-hearth-fill text-cream-100 hover:bg-hearth-fill-hover active:bg-hearth-fill-active transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
            data-testid="cook-mode-btn"
          >
            <UtensilsCrossed size={16} aria-hidden="true" className="shrink-0" />
            <span className="text-base font-semibold leading-normal [overflow-wrap:normal]">
              {t('home.cook', 'Cook')}
            </span>
          </button>
          <button
            onClick={() => onSkip?.(recipeId)}
            className="flex min-w-[min(100%,7.5em)] max-w-full flex-[1.4_1_7.5em] items-center justify-center gap-1.5 min-h-14 px-2 py-3 rounded-[1.5rem] border border-hearth-line bg-white text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
            data-testid="skip-tonight-btn"
          >
            <ArrowRightLeft size={16} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 text-base font-semibold leading-normal [overflow-wrap:normal]">
              {t('home.changePlan', 'Change plan')}
            </span>
          </button>
        </div>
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
        {otherDishes.length > 0 && (
          <ul
            data-testid="tonight-other-dishes"
            className="mt-4 flex flex-col divide-y divide-chrome-line border-t border-chrome-line pt-2"
          >
            {otherDishes.map((dish, idx) => {
              const dishId = dish.recipe.id ?? `dish-${idx}`;
              const dishName = dish.recipe.name || t('recipes.unknownRecipe', 'Unknown Recipe');
              const prepDate = dish.preparation?.preparedOn?.toString() ?? '';
              return (
                <li key={dishId}>
                  <button
                    type="button"
                    data-testid={`tonight-dish-row-${dishId}`}
                    onClick={() => {
                      if (dish.recipe.id) onCookMode?.(dish.recipe.id);
                    }}
                    className="flex min-h-12 w-full items-center gap-3 rounded-xl px-1 py-2 text-left transition-colors hover:bg-cream active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                  >
                    <DishRowThumbnail image={dish.recipe.image} />
                    <div className="min-w-0 flex-1">
                      <p className="font-heading text-base font-bold text-ink-body leading-snug break-words">
                        {dishName}
                      </p>
                      {prepDate && (
                        <p className="text-xs font-semibold text-garden-ink">
                          {tWithVars('cook.preparedOn', 'Prepared {{date}}', {
                            date: formatSupperPlanDate(prepDate),
                          })}
                        </p>
                      )}
                    </div>
                  </button>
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
        )}
      </TonightCardBase>
    </div>
  );
}
