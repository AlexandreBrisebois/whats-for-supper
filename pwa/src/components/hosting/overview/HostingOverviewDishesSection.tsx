'use client';

import { Plus, UtensilsCrossed } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { cn } from '@/lib/utils';
import { t } from '@/locales';
import { formatVoteCounts, type ChooseTargetDish, type OrderedHostingDish } from './types';

interface HostingOverviewDishesSectionProps {
  status: string | null | undefined;
  orderedDishes: OrderedHostingDish[];
  isChosen: boolean;
  chosenRecipeId: string | null;
  canShare: boolean;
  changingDish: boolean;
  changingDishId: string | null;
  changeDishError: string | null;
  onSelectChooseTarget: (target: ChooseTargetDish) => void;
  onInlineChangeDish: (recipeId: string) => void;
  onOpenAddDish: () => void;
  onToggleChangeDish: () => void;
}

export function HostingOverviewDishesSection({
  status,
  orderedDishes,
  isChosen,
  chosenRecipeId,
  canShare,
  changingDish,
  changingDishId,
  changeDishError,
  onSelectChooseTarget,
  onInlineChangeDish,
  onOpenAddDish,
  onToggleChangeDish,
}: HostingOverviewDishesSectionProps) {
  const { locale } = useLocale();

  return (
    <div>
      <h4 className="font-heading text-sm font-extrabold text-ink-body">
        {t('hostingHost.dishesSection', 'Menu ideas', locale)}
      </h4>
      <div className="mt-2 space-y-2">
        {orderedDishes.map((dish) => {
          const isWinner = isChosen && chosenRecipeId === dish.recipeId;

          return (
            <div
              key={dish.recipeId}
              data-testid={`hosting-tally-row-${dish.recipeId}`}
              className={cn(
                'flex items-center gap-3 rounded-2xl border bg-white px-3.5 py-2.5',
                isWinner ? 'border-garden-line bg-sage-50/40' : 'border-chrome-line'
              )}
            >
              <RecipeThumb image={dish.heroUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="break-words font-heading text-sm font-extrabold text-ink-body">
                    {dish.title}
                  </p>
                  {isWinner && (
                    <span className="inline-flex items-center rounded-full border border-garden-line bg-sage-50 px-2 py-0.5 text-xs font-bold text-garden-ink">
                      {t('hostingHost.winnerChosenBadge', 'Chosen', locale)}
                    </span>
                  )}
                </div>
                <p className="text-xs font-medium text-ink-muted">
                  {formatVoteCounts(dish.likes, dish.passes, locale)}
                </p>
              </div>

              {(status === 'open' || (isChosen && changingDish && !isWinner)) && (
                <button
                  type="button"
                  disabled={changingDishId !== null}
                  onClick={() => {
                    if (isChosen && changingDish) {
                      onInlineChangeDish(dish.recipeId);
                    } else {
                      onSelectChooseTarget({
                        recipeId: dish.recipeId,
                        title: dish.title,
                        heroUrl: dish.heroUrl,
                      });
                    }
                  }}
                  data-testid={
                    isChosen && changingDish
                      ? `hosting-overview-change-dish-option-${dish.recipeId}`
                      : `hosting-choose-${dish.recipeId}`
                  }
                  className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-2xl border border-garden-line bg-sage-50 px-3.5 text-xs font-bold text-garden-ink transition-colors hover:bg-sage-100 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  {t('hostingHost.chooseDish', 'Choose', locale)}
                </button>
              )}
            </div>
          );
        })}

        {status === 'open' && !canShare && (
          <p
            data-testid="hosting-share-gate-hint"
            className="text-xs font-semibold text-hearth-ink"
          >
            {t(
              'hostingHost.needTwoDishesHint',
              'Add at least 2 menu ideas to share invites',
              locale
            )}
          </p>
        )}

        {status !== 'cancelled' && (
          <button
            type="button"
            onClick={onOpenAddDish}
            data-testid="hosting-overview-add-dish"
            className={cn(
              'flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
              canShare || isChosen
                ? 'border border-hearth-line bg-white text-hearth-ink hover:bg-terracotta-50'
                : 'bg-hearth-fill text-white shadow-sm hover:bg-hearth-fill-hover'
            )}
          >
            <Plus size={16} aria-hidden="true" />
            <span>{t('hostingHost.addDish', 'Add a menu idea', locale)}</span>
          </button>
        )}

        {isChosen &&
          changingDish &&
          orderedDishes.filter((d) => d.recipeId !== chosenRecipeId).length === 0 && (
            <p className="text-xs font-medium text-ink-muted">
              {t(
                'hostingHost.changeDishNoAlternatives',
                'No other dishes in this occasion',
                locale
              )}
            </p>
          )}

        {isChosen && changeDishError && (
          <p
            role="alert"
            className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
          >
            {changeDishError}
          </p>
        )}

        {isChosen && (
          <button
            type="button"
            onClick={onToggleChangeDish}
            data-testid="hosting-overview-change-dish"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <UtensilsCrossed size={16} aria-hidden="true" />
            <span>
              {changingDish
                ? t('hostingHost.cancel', 'Cancel', locale)
                : t('hostingHost.changeDish', 'Change dish', locale)}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
