'use client';

import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { t, tWithVars } from '@/locales';
import { formatWeekdayForSupper, type AddOrReplacePrimary } from './addOrReplace';

export interface AddOrReplaceSheetProps {
  date: string;
  recipeName: string;
  mealSummary: string;
  primary: AddOrReplacePrimary;
  alreadyInMeal?: boolean;
  submitting?: boolean;
  error?: string | null;
  onAdd: () => void;
  onReplace: () => void;
  onOpenDay: () => void;
  onClose: () => void;
}

export function AddOrReplaceSheet({
  date,
  recipeName,
  mealSummary,
  primary,
  alreadyInMeal = false,
  submitting = false,
  error = null,
  onAdd,
  onReplace,
  onOpenDay,
  onClose,
}: AddOrReplaceSheetProps) {
  const { panelRef, onKeyDown } = useDialogFocus(onClose);
  const weekday = formatWeekdayForSupper(date);
  const fullDate = formatSupperPlanDate(date);
  const displayName = recipeName.trim() || t('recipes.unknownRecipe', 'Unknown Recipe');

  const addLabel = tWithVars('recipes.addToDaySupper', "Add to {{day}}'s supper", {
    day: weekday,
  });
  const replaceLabel = tWithVars('recipes.replaceDaySupper', "Replace {{day}}'s supper", {
    day: weekday,
  });
  const openDayLabel = tWithVars('recipes.openWeekdayInPlanner', 'Open {{day}} in Planner', {
    day: weekday,
  });

  const actionButtonClass =
    'min-h-[48px] h-auto w-full justify-center whitespace-normal break-words px-4 py-3 text-center leading-snug';

  const addButton = (
    <Button
      key="add"
      type="button"
      variant={primary === 'add' ? 'primary' : 'secondary'}
      size="md"
      disabled={submitting}
      isLoading={submitting}
      loadingText={addLabel}
      data-testid="add-or-replace-add"
      data-emphasis={primary === 'add' ? 'primary' : 'secondary'}
      onClick={onAdd}
      className={actionButtonClass}
    >
      {addLabel}
    </Button>
  );

  const replaceButton = (
    <Button
      key="replace"
      type="button"
      variant={primary === 'replace' ? 'primary' : 'secondary'}
      size="md"
      disabled={submitting}
      isLoading={submitting}
      loadingText={replaceLabel}
      data-testid="add-or-replace-replace"
      data-emphasis={primary === 'replace' ? 'primary' : 'secondary'}
      onClick={onReplace}
      className={actionButtonClass}
    >
      {replaceLabel}
    </Button>
  );

  const orderedButtons =
    primary === 'add' ? [addButton, replaceButton] : [replaceButton, addButton];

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
          <div className="min-w-0 flex-1">
            <h2
              id="add-or-replace-title"
              className="min-w-0 break-words font-heading text-xl font-bold text-ink-body"
            >
              {tWithVars('recipes.addOrReplaceTitle', 'Plan {{recipe}}', { recipe: displayName })}
            </h2>
            <p className="mt-1 break-words text-sm font-medium text-ink-muted">{fullDate}</p>
          </div>
          <button
            type="button"
            data-testid="add-or-replace-close"
            aria-label={t('common.close', 'Close')}
            onClick={onClose}
            className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {mealSummary && (
          <p className="mt-3 break-words rounded-2xl border border-chrome-line bg-white px-3.5 py-2.5 text-sm text-ink-body">
            {mealSummary}
          </p>
        )}

        {alreadyInMeal && (
          <p className="mt-3 break-words text-sm text-ink-body">
            {tWithVars('recipes.alreadyInDaySupper', "{{recipe}} is already in {{day}}'s supper.", {
              recipe: displayName,
              day: weekday,
            })}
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
            {t('common.saving', 'Saving')}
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
        </div>
      </section>
    </div>
  );
}
