'use client';

import { Check } from 'lucide-react';
import { NonCookingVignette } from '@/components/home/NonCookingVignette';
import { TonightCardBase } from '@/components/home/TonightMenuCard';
import { nonCookingLabel, nonCookingNote } from '@/lib/planner/nonCooking';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

interface SavedNonCookingPlanCardProps {
  plan: SupperPlan | null | undefined;
  onEditPlan: () => void;
}

export function SavedNonCookingPlanCard({ plan, onEditPlan }: SavedNonCookingPlanCardProps) {
  const { locale } = useLocale();
  const label = nonCookingLabel(plan, locale);
  const note = nonCookingNote(plan);
  const contentKind =
    plan?.kind === 'notCooking'
      ? plan.notCooking.kind
      : plan?.kind === 'mystery'
        ? ('mystery' as const)
        : null;

  return (
    <TonightCardBase
      data-testid="today-non-cooking-plan"
      className="flex min-w-0 flex-col gap-5 p-6 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <h2 className="font-heading text-base font-medium text-ink-muted">
          {t('home.tonight', 'Tonight', locale)}
        </h2>
        <span
          data-testid="non-cooking-status-pill"
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-garden-line bg-sage-50 px-3 py-1 text-xs font-semibold text-garden-ink"
        >
          <Check size={14} strokeWidth={2.5} aria-hidden="true" className="shrink-0" />
          {contentKind === 'custom'
            ? t('planner.otherPlans', 'We made plans', locale)
            : t('home.planSet', 'Plan set', locale)}
        </span>
      </div>
      <NonCookingVignette kind={contentKind} testId="saved-plan-illustration" />
      <div className="space-y-3 px-1">
        <h3
          data-testid="today-non-cooking-label"
          className="whitespace-pre-wrap break-words font-heading text-3xl font-black leading-snug text-ink-body"
        >
          {label}
        </h3>
        <div className="space-y-0.5 border-l-4 border-garden-line pl-3.5">
          {note ? (
            <>
              <p
                data-testid="today-non-cooking-note"
                className="whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-ink-body"
              >
                {note}
              </p>
              <p className="text-xs leading-normal text-ink-muted">
                {contentKind === 'eating_out'
                  ? t('home.noCookingTonight', 'No cooking tonight', locale)
                  : t('home.takeoutNoCooking', 'Takeout or delivery · no cooking', locale)}
              </p>
            </>
          ) : (
            <p className="text-sm leading-relaxed text-ink-muted">
              {contentKind === 'custom'
                ? t('home.noCookingPlanSaved', 'No cooking tonight · plan saved', locale)
                : contentKind === 'eating_out'
                  ? t('home.noCookingTonight', 'No cooking tonight', locale)
                  : t('home.takeoutNoCooking', 'Takeout or delivery · no cooking', locale)}
            </p>
          )}
        </div>
      </div>
      <button
        aria-label={`${t('home.tonight', 'Tonight', locale)} ${[label, note].filter(Boolean).join(' ')} ${t('planner.editSupperPlan', 'Edit supper plan', locale)}`}
        onClick={onEditPlan}
        className="flex min-h-14 items-center justify-center rounded-[1.5rem] border border-hearth-line px-4 py-3 text-base font-semibold text-hearth-ink transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
      >
        {t('planner.editSupperPlan', 'Edit supper plan', locale)}
      </button>
    </TonightCardBase>
  );
}
