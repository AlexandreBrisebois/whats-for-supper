'use client';

import { Button } from '@/components/ui/button';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { classifyPlanningDay } from './classifyPlanningDay';
import { RecipeThumb } from './RecipeThumb';
import { usePlanningWeek } from './usePlanningWeek';

export function PlanningDayChooser({
  reference,
  weekOffset,
  selectedRecipeId,
  onSelect,
  onClose,
}: {
  reference: string;
  weekOffset: number;
  selectedRecipeId?: string | null;
  onSelect: (slot: PlannerSlot) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const { week, setWeek, retry, current, weekRange } = usePlanningWeek(reference, weekOffset);
  const { panelRef, onKeyDown } = useDialogFocus(onClose);
  useOverlayBackDismiss({ onDismiss: onClose });
  const stepper =
    'inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body';

  return (
    <div
      className="fixed inset-0 z-[150] flex items-center justify-center bg-charcoal/45 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <section
        ref={panelRef as React.RefObject<HTMLElement>}
        onKeyDown={onKeyDown}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="planning-day-title"
        data-testid="planning-day-chooser"
        className="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-3xl border border-chrome-line bg-cream p-5 text-ink-body shadow-xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id="planning-day-title"
            className="min-w-0 font-heading text-xl font-bold text-ink-body"
          >
            {t('recipes.changeDay', 'Change day', locale)}
          </h2>
          <button
            type="button"
            data-testid="planning-day-close"
            aria-label={t('common.close', 'Close', locale)}
            onClick={onClose}
            className={stepper}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="my-3 flex min-w-0 items-center justify-between gap-[8px]">
          <button
            type="button"
            data-testid="planning-week-previous"
            aria-label={t('planner.previousWeek', 'Previous week', locale)}
            onClick={() => setWeek(week - 1)}
            className={stepper}
          >
            <ChevronLeft size={22} aria-hidden="true" />
          </button>
          <span
            data-testid="planning-week-range"
            aria-live="polite"
            className="min-w-0 flex-1 text-center text-sm font-semibold text-ink-body"
          >
            {weekRange}
          </span>
          <button
            type="button"
            data-testid="planning-week-next"
            aria-label={t('planner.nextWeek', 'Next week', locale)}
            onClick={() => setWeek(week + 1)}
            className={stepper}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </div>
        {!current && (
          <p role="status" className="text-ink-muted">
            {t('common.loading', 'Loading…', locale)}
          </p>
        )}
        {current?.error && (
          <div
            role="alert"
            className="mb-3 flex flex-col items-start gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-ink-body"
          >
            <p>
              {t(
                'recipes.weekReadFailed',
                'Could not read this week. Retry before choosing a day.',
                locale
              )}
            </p>
            <Button type="button" variant="primary" size="md" onClick={retry}>
              {t('common.retry', 'Retry', locale)}
            </Button>
          </div>
        )}
        <div className="space-y-2">
          {current?.days?.map((day, index) => {
            const c = classifyPlanningDay(day, current.today, selectedRecipeId, locale);

            return (
              <button
                key={day.date}
                type="button"
                disabled={c.isPastEmpty}
                data-testid={`planning-day-${index}`}
                onClick={() => {
                  if (c.isPastEmpty) return;
                  onSelect({
                    referenceWeekStartDate: reference,
                    weekOffset: week,
                    dayIndex: index,
                    date: day.date!,
                    plan: c.plan,
                    occurrenceId: day.occurrenceId ? String(day.occurrenceId) : null,
                    recipe: c.dish?.recipe ?? null,
                    status: day.status ?? undefined,
                    isPast: c.isPast,
                    preparation: day.preparation ?? null,
                    removalToken: day.removalToken,
                  });
                }}
                className={`flex min-h-16 w-full flex-col gap-1.5 rounded-2xl border p-3 text-left text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-default ${
                  c.isReadOnly
                    ? 'border-chrome-line bg-cream shadow-none'
                    : c.canAddOrReplace && !c.alreadyInMeal
                      ? 'border-hearth-line bg-white shadow-sm'
                      : 'border-chrome-line bg-white shadow-sm'
                }`}
              >
                <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span
                    className={`min-w-0 font-bold ${c.isReadOnly ? 'text-ink-muted' : 'text-ink-body'}`}
                  >
                    {formatSupperPlanDate(day.date!, locale)}
                  </span>
                  {c.cue && (
                    <span
                      data-testid="planning-day-cue"
                      className={`inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold ${
                        c.cue.tone === 'hearth' ? 'text-hearth-ink' : 'text-ink-muted'
                      }`}
                    >
                      {c.cue.label}
                      {c.cue.showChevron && (
                        <ChevronRight size={14} aria-hidden="true" className="shrink-0" />
                      )}
                    </span>
                  )}
                </span>

                {c.isVoting ? (
                  <span className="text-sm font-semibold text-sunlight-ink">
                    {t('recipes.householdVotingCue', 'Household is voting', locale)}
                  </span>
                ) : c.isHostingOpen ? (
                  <span className="text-sm font-semibold text-sunlight-ink">{c.daySummary}</span>
                ) : c.plan.kind === 'meal' || c.isHostingChosen ? (
                  <span className="flex w-full items-center gap-2.5">
                    <RecipeThumb image={c.dish?.recipe.image} size="sm" />
                    <span className="min-w-0 flex-1 text-sm text-ink-muted line-clamp-2">
                      {c.daySummary}
                    </span>
                  </span>
                ) : (
                  <span
                    className={`text-sm ${
                      c.isEditableNonCooking ? 'font-semibold text-garden-ink' : 'text-ink-muted'
                    }`}
                  >
                    {c.daySummary}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
