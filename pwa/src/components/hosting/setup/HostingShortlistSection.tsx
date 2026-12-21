import { Plus, Trash2 } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import { t, tWithVars } from '@/locales';

export function HostingShortlistSection({
  occasionId,
  existingOverview,
  shortlist,
  isChosen,
  pendingRemoveDishId,
  setPendingRemoveDishId,
  mutating,
  savingAction,
  missingDisplacedChoice,
  dishError,
  onExecuteRemoveDish,
  onAddDish,
}: {
  occasionId?: string | null;
  existingOverview: HostingOverviewDto | null;
  shortlist: NonNullable<HostingOverviewDto['shortlist']>;
  isChosen: boolean;
  pendingRemoveDishId: string | null;
  setPendingRemoveDishId: (id: string | null) => void;
  mutating: boolean;
  savingAction: 'save' | 'addDish' | null;
  missingDisplacedChoice: boolean;
  dishError: string | null;
  onExecuteRemoveDish: (recipeId: string) => Promise<void>;
  onAddDish: () => Promise<void>;
}) {
  const { locale } = useLocale();

  return (
    <div>
      <h3 className="text-xs font-bold text-ink-body">
        {tWithVars(
          'hostingHost.dishesHeading',
          'Menu ideas ({{count}})',
          {
            count: shortlist.length,
          },
          locale
        )}
      </h3>
      <div className="mt-1.5 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
        {shortlist.map((dish) => {
          const dishId = String(dish.recipeId);
          const voteCount = dish.voteCount ?? 0;
          const confirming = pendingRemoveDishId === dishId;
          const chosenRecipeId = existingOverview?.chosenRecipeId
            ? String(existingOverview.chosenRecipeId)
            : null;
          const isActiveChosenDish =
            isChosen && chosenRecipeId !== null && dishId === chosenRecipeId;
          return (
            <div key={dishId} className="px-3 py-2.5">
              <div className="flex items-center gap-3">
                <RecipeThumb image={dish.heroUrl} size="sm" />
                <span className="min-w-0 flex-1 break-words text-sm font-bold text-ink-body">
                  {dish.title}
                </span>
                {occasionId && existingOverview?.status !== 'cancelled' && !isActiveChosenDish && (
                  <button
                    type="button"
                    disabled={mutating || Boolean(savingAction)}
                    onClick={() => {
                      if (voteCount > 0) {
                        setPendingRemoveDishId(dishId);
                      } else {
                        void onExecuteRemoveDish(dishId);
                      }
                    }}
                    aria-label={tWithVars(
                      'hostingHost.removeDishAria',
                      'Remove {{title}}',
                      {
                        title: dish.title ?? '',
                      },
                      locale
                    )}
                    data-testid={`hosting-setup-remove-dish-${dishId}`}
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition-colors hover:bg-charcoal-100 hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-40"
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                )}
              </div>
              {confirming && (
                <div
                  data-testid={`hosting-setup-remove-dish-confirm-${dishId}`}
                  className="mt-2.5 space-y-2.5 rounded-2xl border border-hearth-line bg-terracotta-50 p-3"
                >
                  <div>
                    <p className="font-heading text-sm font-extrabold text-ink-body">
                      {tWithVars(
                        'hostingHost.removeDishConfirmTitle',
                        'Remove {{title}}?',
                        {
                          title: dish.title ?? '',
                        },
                        locale
                      )}
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-ink-muted">
                      {voteCount === 1
                        ? t(
                            'hostingHost.removeDishVotesOne',
                            '1 vote on it will be cleared.',
                            locale
                          )
                        : tWithVars(
                            'hostingHost.removeDishVotesMany',
                            '{{count}} votes on it will be cleared.',
                            { count: voteCount },
                            locale
                          )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => void onExecuteRemoveDish(dishId)}
                      className="inline-flex min-h-12 flex-1 items-center justify-center rounded-2xl bg-hearth-fill px-3.5 text-sm font-bold text-white transition-colors hover:bg-hearth-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                    >
                      {t('hostingHost.removeDishConfirm', 'Remove dish', locale)}
                    </button>
                    <button
                      type="button"
                      disabled={mutating}
                      onClick={() => setPendingRemoveDishId(null)}
                      className="inline-flex min-h-12 items-center justify-center rounded-2xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    >
                      {t('hostingHost.keepDish', 'Keep it', locale)}
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {existingOverview?.status !== 'cancelled' && (
          <button
            type="button"
            onClick={() => void onAddDish()}
            disabled={Boolean(savingAction) || mutating || missingDisplacedChoice}
            data-testid="hosting-setup-add-dish"
            className="flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink-body disabled:opacity-50"
          >
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-hearth-line text-hearth-ink">
              <Plus size={18} aria-hidden="true" />
            </span>
            <span className="text-sm font-bold text-hearth-ink">
              {t('hostingHost.addDish', 'Add a menu idea', locale)}
            </span>
          </button>
        )}
      </div>
      {dishError && (
        <p role="alert" className="mt-1.5 text-xs font-semibold text-hearth-ink">
          {dishError}
        </p>
      )}
    </div>
  );
}
