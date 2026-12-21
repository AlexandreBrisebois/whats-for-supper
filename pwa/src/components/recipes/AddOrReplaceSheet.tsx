'use client';

import { ArrowLeft, ArrowRightLeft, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { formatWeekdayForSupper, type AddOrReplacePrimary } from './addOrReplace';
import { RecipeThumb } from './RecipeThumb';

export interface AddOrReplaceSheetProps {
  date: string;
  recipeName: string;
  recipeImage?: string | null;
  mealSummary: string;
  mealImage?: string | null;
  primary: AddOrReplacePrimary;
  canReplace?: boolean;
  alreadyInMeal?: boolean;
  submitting?: boolean;
  error?: string | null;
  onAdd: () => void;
  onReplace: () => void;
  onOpenDay: () => void;
  onChooseAnotherDay?: () => void;
  onClose: () => void;
}

export function AddOrReplaceSheet({
  date,
  recipeName,
  recipeImage,
  mealSummary,
  mealImage,
  primary,
  canReplace = true,
  alreadyInMeal = false,
  submitting = false,
  error = null,
  onAdd,
  onReplace,
  onOpenDay,
  onChooseAnotherDay,
  onClose,
}: AddOrReplaceSheetProps) {
  const { locale } = useLocale();
  const { panelRef, onKeyDown } = useDialogFocus(onClose);
  useOverlayBackDismiss({ onDismiss: onClose });
  const weekday = formatWeekdayForSupper(date, locale);
  const fullDate = formatSupperPlanDate(date, locale);
  const displayName = recipeName.trim() || t('recipes.unknownRecipe', 'Unknown Recipe', locale);

  const addLabel = t('recipes.addToDaySupper', 'Add to the meal', locale);
  const replaceLabel = tWithVars(
    'recipes.replaceDaySupper',
    "Replace {{day}}'s supper",
    {
      day: weekday,
    },
    locale
  );
  const openDayLabel = tWithVars(
    'recipes.openWeekdayInPlanner',
    'Open {{day}} in Planner',
    {
      day: weekday,
    },
    locale
  );

  const actionButtonClass =
    'min-h-[48px] h-auto w-full justify-center whitespace-normal break-words px-4 py-3 text-center leading-snug';

  const effectivePrimary: AddOrReplacePrimary = canReplace ? primary : 'add';

  const addButton = (
    <Button
      key="add"
      type="button"
      variant={effectivePrimary === 'add' ? 'primary' : 'secondary'}
      size="md"
      disabled={submitting}
      isLoading={submitting}
      loadingText={addLabel}
      data-testid="add-or-replace-add"
      data-emphasis={effectivePrimary === 'add' ? 'primary' : 'secondary'}
      onClick={onAdd}
      className={actionButtonClass}
    >
      <Plus size={18} className="shrink-0" aria-hidden="true" />
      <span>{addLabel}</span>
    </Button>
  );

  const replaceButton = (
    <Button
      key="replace"
      type="button"
      variant={effectivePrimary === 'replace' ? 'primary' : 'secondary'}
      size="md"
      disabled={submitting}
      isLoading={submitting}
      loadingText={replaceLabel}
      data-testid="add-or-replace-replace"
      data-emphasis={effectivePrimary === 'replace' ? 'primary' : 'secondary'}
      onClick={onReplace}
      className={actionButtonClass}
    >
      <ArrowRightLeft size={16} className="shrink-0" aria-hidden="true" />
      <span>{replaceLabel}</span>
    </Button>
  );

  const orderedButtons = !canReplace
    ? [addButton]
    : effectivePrimary === 'add'
      ? [addButton, replaceButton]
      : [replaceButton, addButton];

  return (
    <div
      className="fixed inset-0 z-[155] flex items-center justify-center bg-charcoal/45 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <section
        ref={panelRef as React.RefObject<HTMLElement>}
        onKeyDown={onKeyDown}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-busy={submitting}
        aria-labelledby="add-or-replace-title"
        data-testid="add-or-replace-sheet"
        className="max-h-[90dvh] w-full max-w-md min-w-0 overflow-y-auto rounded-3xl border border-chrome-line bg-cream p-5 text-ink-body shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <RecipeThumb image={recipeImage} size="md" className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <h2
                id="add-or-replace-title"
                className="min-w-0 break-words font-heading text-xl font-bold text-ink-body"
              >
                {tWithVars(
                  'recipes.addOrReplaceTitle',
                  'Plan {{recipe}}',
                  { recipe: displayName },
                  locale
                )}
              </h2>
              <p className="mt-1 break-words text-sm font-medium text-ink-muted">{fullDate}</p>
            </div>
          </div>
          <button
            type="button"
            data-testid="add-or-replace-close"
            aria-label={t('common.close', 'Close', locale)}
            onClick={onClose}
            className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {mealSummary && (
          <div className="mt-3 rounded-2xl border border-chrome-line bg-white px-3.5 py-2.5">
            <p className="text-xs font-semibold text-ink-muted">
              {t('recipes.currentlyPlanned', 'Currently planned', locale)}
            </p>
            <div className="mt-1.5 flex items-center gap-2.5">
              <RecipeThumb image={mealImage} size="sm" />
              <p className="min-w-0 flex-1 break-words text-sm font-medium text-ink-body">
                {mealSummary}
              </p>
            </div>
          </div>
        )}

        {alreadyInMeal && (
          <p className="mt-3 break-words rounded-2xl border border-chrome-line bg-white px-3.5 py-2.5 text-sm text-ink-body">
            {tWithVars(
              'recipes.alreadyInDaySupper',
              "{{recipe}} is already in {{day}}'s supper. Manage it in Planner, or pick another day.",
              {
                recipe: displayName,
                day: weekday,
              },
              locale
            )}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="mt-3 break-words rounded-2xl border border-hearth-line bg-terracotta-50 px-3.5 py-2.5 text-sm text-ink-body"
          >
            {error}
          </p>
        )}

        {submitting && (
          <p role="status" className="mt-3 text-sm font-medium text-ink-muted">
            {t('common.saving', 'Saving', locale)}
          </p>
        )}

        <div data-testid="add-or-replace-actions" className="mt-4 flex flex-col gap-2.5">
          {alreadyInMeal ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              data-testid="add-or-replace-open-day"
              onClick={onOpenDay}
              className={actionButtonClass}
            >
              {openDayLabel}
            </Button>
          ) : (
            orderedButtons
          )}
          {onChooseAnotherDay && (
            <button
              type="button"
              data-testid="add-or-replace-choose-day"
              onClick={onChooseAnotherDay}
              disabled={submitting}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-2xl px-4 py-2 text-sm font-semibold text-ink-muted hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-60"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span>{t('recipes.chooseAnotherDay', 'Choose another day', locale)}</span>
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
