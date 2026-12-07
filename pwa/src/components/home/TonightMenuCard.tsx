'use client';

import { Utensils, UtensilsCrossed, ArrowRightLeft, Clock, Users } from 'lucide-react';
import type { IngredientContext } from '@/lib/api/recipes';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { TonightRecipeImage } from './TonightRecipeImage';
import { TonightMenuIngredientsSection } from './tonight-menu/TonightMenuIngredientsSection';
import { TonightSecondaryDishes } from './tonight-menu/TonightSecondaryDishes';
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
  const formattedTime = formatRecipeTime(totalTime);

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
        <TonightMenuIngredientsSection
          recipeId={recipeId}
          description={description}
          ingredients={ingredients}
          ingredientContext={ingredientContext}
        />
        <TonightSecondaryDishes
          dishes={otherDishes}
          ingredientContext={ingredientContext}
          onCookMode={onCookMode}
        />
      </TonightCardBase>
    </div>
  );
}
