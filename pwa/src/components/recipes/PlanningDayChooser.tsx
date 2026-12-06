'use client';

import { useEffect, useState } from 'react';
import { getSchedule } from '@/lib/api/planner';
import { readCalendar } from '@/lib/deployment-calendar';
import type { ScheduleDayDto } from '@/lib/api/generated/models';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { formatSupperPlanDate, nonCookingLabel, nonCookingNote } from '@/lib/planner/nonCooking';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { headlineDish, resolveDayPlan } from '@/lib/planner/supperPlan';
import {
  formatMealDishLine,
  formatWeekdayForSupper,
  isMealFullyPrepared,
  mealAcceptsAddedDish,
} from './addOrReplace';
import { displayHostingTitle } from '@/lib/api/hosting';
import { Button } from '@/components/ui/button';
import { getLocale, t, tWithVars } from '@/locales';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { RecipeThumb } from './RecipeThumb';

/** Read-only dated choice. The caller retains the recipe and prior destination. */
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
  const [week, setWeek] = useState(weekOffset);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    week: number;
    reference: string;
    today?: string;
    days?: ScheduleDayDto[];
    error?: boolean;
  } | null>(null);
  const { panelRef, onKeyDown } = useDialogFocus(onClose);
  useEffect(() => {
    let active = true;
    void getSchedule(week, reference)
      .then((schedule) => {
        const calendar = readCalendar(schedule?.calendar);
        const days = schedule?.days;
        if (
          calendar?.referenceWeekStartDate !== reference ||
          days?.length !== 7 ||
          days.some(
            (day, index) =>
              day.date !==
              new Date(Date.parse(`${reference}T00:00:00Z`) + (week * 7 + index) * 86400000)
                .toISOString()
                .slice(0, 10)
          )
        )
          throw new Error('Invalid week');
        if (active) setResult({ week, reference, today: calendar.today, days });
      })
      .catch(() => {
        if (active) setResult({ week, reference, error: true });
      });
    return () => {
      active = false;
    };
  }, [week, reference, attempt]);
  const current = result?.week === week && result.reference === reference ? result : null;
  const weekStart = new Date(Date.parse(`${reference}T00:00:00Z`) + week * 7 * 86400000);
  const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
  const weekRange = Number.isFinite(weekStart.getTime())
    ? new Intl.DateTimeFormat(getLocale() === 'fr' ? 'fr-CA' : 'en-CA', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).formatRange(weekStart, weekEnd)
    : '';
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
            {t('recipes.changeDay', 'Change day')}
          </h2>
          <button
            type="button"
            data-testid="planning-day-close"
            aria-label={t('common.close', 'Close')}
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
            aria-label={t('planner.previousWeek', 'Previous week')}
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
            aria-label={t('planner.nextWeek', 'Next week')}
            onClick={() => setWeek(week + 1)}
            className={stepper}
          >
            <ChevronRight size={22} aria-hidden="true" />
          </button>
        </div>
        {!current && (
          <p role="status" className="text-ink-muted">
            {t('common.loading', 'Loading…')}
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
                'Could not read this week. Retry before choosing a day.'
              )}
            </p>
            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={() => setAttempt(attempt + 1)}
            >
              {t('common.retry', 'Retry')}
            </Button>
          </div>
        )}
        <div className="space-y-2">
          {current?.days?.map((day, index) => {
            const plan = resolveDayPlan(day);
            const dish = headlineDish(plan);
            const isPast = Boolean(current.today && day.date && day.date < current.today);
            const isPrepared = isMealFullyPrepared({
              status: day.status ?? undefined,
              preparation: day.preparation ?? null,
              plan,
            });
            const isVoting = day.status === 4;
            const isReadOnly = isPast || isPrepared || isVoting;
            const isHostingOpen = plan.kind === 'hosting' && plan.status === 'open';
            const isHostingChosen = plan.kind === 'hosting' && plan.status === 'chosen';
            const canAddOrReplace = mealAcceptsAddedDish(
              {
                date: day.date ?? undefined,
                status: day.status ?? undefined,
                isPast,
                preparation: day.preparation ?? null,
                plan,
              },
              current.today
            );
            const alreadyInMeal =
              Boolean(selectedRecipeId) &&
              ((plan.kind === 'meal' &&
                plan.dishes.some((entry) => entry.recipe.id === selectedRecipeId)) ||
                (isHostingChosen &&
                  (plan.dishes ?? []).some((entry) => entry.recipe.id === selectedRecipeId)));
            const isEditableNonCooking =
              !isReadOnly && (plan.kind === 'notCooking' || plan.kind === 'mystery');
            const isEditableEmpty = !isReadOnly && plan.kind === 'empty' && !day.removalToken;
            const daySummary = isHostingOpen
              ? tWithVars('hostingHost.chooserVotingOpen', '{{title}} · Voting open', {
                  title: displayHostingTitle(plan.title),
                })
              : plan.kind === 'notCooking' || plan.kind === 'mystery'
                ? [nonCookingLabel(plan), nonCookingNote(plan)].filter(Boolean).join(' · ')
                : formatMealDishLine(plan) ||
                  (day.removalToken || day.status !== 0
                    ? t('recipes.reviewPlan', 'Review plan')
                    : t('recipes.emptySupper', 'No supper planned'));

            return (
              <button
                key={day.date}
                type="button"
                data-testid={`planning-day-${index}`}
                onClick={() =>
                  onSelect({
                    referenceWeekStartDate: reference,
                    weekOffset: week,
                    dayIndex: index,
                    date: day.date!,
                    plan,
                    occurrenceId: day.occurrenceId ? String(day.occurrenceId) : null,
                    recipe: dish?.recipe ?? null,
                    status: day.status ?? undefined,
                    isPast,
                    preparation: day.preparation ?? null,
                    removalToken: day.removalToken,
                  })
                }
                className={`flex min-h-16 w-full flex-col gap-1.5 rounded-2xl border p-3 text-left text-ink-body focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body ${
                  isReadOnly
                    ? 'border-chrome-line bg-cream shadow-none'
                    : canAddOrReplace && !alreadyInMeal
                      ? 'border-hearth-line bg-white shadow-sm'
                      : 'border-chrome-line bg-white shadow-sm'
                }`}
              >
                <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <span className={`font-bold ${isReadOnly ? 'text-ink-muted' : 'text-ink-body'}`}>
                    {formatSupperPlanDate(day.date!)}
                  </span>
                  {isEditableEmpty ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-hearth-ink">
                      {t('recipes.planCue', 'Plan')}
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                  ) : isReadOnly && !isVoting ? (
                    <span className="shrink-0 text-xs font-semibold text-ink-muted">
                      {day.removalToken || day.status !== 0
                        ? t('recipes.reviewPlan', 'Review plan')
                        : t('recipes.pastDay', 'Past')}
                    </span>
                  ) : null}
                </span>

                {isVoting ? (
                  <span className="text-sm font-semibold text-sunlight-ink">
                    {t('recipes.householdVotingCue', 'Household is voting')}
                  </span>
                ) : isHostingOpen ? (
                  <span className="text-sm font-semibold text-sunlight-ink">{daySummary}</span>
                ) : plan.kind === 'meal' || isHostingChosen ? (
                  <span className="flex w-full items-center gap-2.5">
                    <RecipeThumb image={dish?.recipe.image} size="sm" />
                    <span className="min-w-0 flex-1 text-sm text-ink-muted line-clamp-2">
                      {daySummary}
                    </span>
                  </span>
                ) : (
                  <span
                    className={`text-sm ${
                      isEditableNonCooking ? 'font-semibold text-garden-ink' : 'text-ink-muted'
                    }`}
                  >
                    {daySummary}
                  </span>
                )}

                {alreadyInMeal ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-ink-muted">
                    {t('recipes.alreadyInSupperCue', 'Already in this supper · Open in Planner')}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : isVoting ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-ink-muted">
                    {t('recipes.openVoteInPlannerCue', 'Open vote in Planner')}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : isHostingOpen && !isPast && Boolean(selectedRecipeId) ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-hearth-ink">
                    {tWithVars('hostingHost.chooserAddToVote', "Add to {{title}}'s vote", {
                      title: displayHostingTitle(plan.title),
                    })}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : isHostingOpen ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-ink-muted">
                    {t('hostingHost.chooserManageOccasion', 'Manage occasion')}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : isEditableNonCooking ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-hearth-ink">
                    {t('recipes.replacePlanCue', 'Replace plan')}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : canAddOrReplace && isHostingChosen ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-hearth-ink">
                    {tWithVars('hostingHost.chooserAddToSupper', "Add to {{day}}'s supper", {
                      day: formatWeekdayForSupper(day.date!),
                    })}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : canAddOrReplace ? (
                  <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-hearth-ink">
                    {t('recipes.addOrReplaceCue', 'Tap to add as side or replace')}
                    <ChevronRight size={14} aria-hidden="true" />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
