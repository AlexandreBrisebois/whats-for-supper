'use client';

import { motion } from 'framer-motion';
import { ArrowRight, RefreshCw, Trash2 } from 'lucide-react';
import { SheetMealContext } from '@/components/ui/PivotSheetShell';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { formatShortSupperPlanDate, nonCookingLabel } from '@/lib/planner/nonCooking';
import { headlineDish, resolveDayPlan, type NotCookingPlan } from '@/lib/planner/supperPlan';

export type SkipRecoveryBackupIntent =
  { kind: 'non_cooking'; plan: NotCookingPlan } | { kind: 'pick_else' };

export type SkipRecoveryStepTwoAction = 'tomorrow' | 'next_week' | 'drop';

interface SkipRecoveryStepTwoProps {
  pending: boolean;
  reducedMotion: boolean;
  source?: PlannerSlot;
  sourceDate: string;
  shortSourceDate: string;
  backupIntent: SkipRecoveryBackupIntent | null;
  onAction: (action: SkipRecoveryStepTwoAction) => void;
}

export function SkipRecoveryStepTwo({
  pending,
  reducedMotion,
  source,
  sourceDate,
  shortSourceDate,
  backupIntent,
  onAction,
}: SkipRecoveryStepTwoProps) {
  const { locale } = useLocale();
  const followingDateIso = source?.date
    ? new Date(Date.parse(`${source.date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
    : '';
  const shortFollowingDate = followingDateIso
    ? formatShortSupperPlanDate(followingDateIso, locale)
    : '';

  const step2Subtitle = (() => {
    if (backupIntent?.kind === 'non_cooking') {
      const { plan } = backupIntent;
      const planText =
        plan.notCooking.kind === 'custom' && plan.notCooking.customLabel
          ? locale === 'fr'
            ? `« ${plan.notCooking.customLabel} »`
            : `“${plan.notCooking.customLabel}”`
          : nonCookingLabel(plan, locale);
      return tWithVars(
        'planning.replacement.chooseDispositionNonCooking',
        'Keep or move it before saving {{plan}}.',
        { plan: planText },
        locale
      );
    }
    return t(
      'planning.replacement.chooseDisposition',
      'Choose where to keep the original meal before saving your new recipe.',
      locale
    );
  })();

  const mealTitle = (() => {
    const sourcePlan = source ? resolveDayPlan(source) : null;
    const headlineName = sourcePlan ? headlineDish(sourcePlan)?.recipe.name : null;
    if (headlineName && sourcePlan?.kind === 'meal' && sourcePlan.dishes.length > 1) {
      const extraCount = sourcePlan.dishes.length - 1;
      return tWithVars(
        extraCount === 1 ? 'planner.mealWithOneDish' : 'planner.mealWithOtherDishes',
        extraCount === 1 ? '{{name}} + 1 dish' : '{{name}} + {{count}} dishes',
        { name: headlineName, count: extraCount },
        locale
      );
    }
    return headlineName || t('home.tonightRecipeTitle', "What about tonight's recipe?", locale);
  })();

  return (
    <motion.div
      key="step2"
      initial={reducedMotion ? false : { opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.15, ease: 'easeOut' }}
      className="flex flex-col"
    >
      <SheetMealContext
        testId="recovery-meal-context"
        eyebrow={
          sourceDate
            ? `${t('home.originalMeal', 'Original meal', locale)} · ${sourceDate}`
            : t('home.originalMeal', 'Original meal', locale)
        }
        title={mealTitle}
        subtitle={step2Subtitle}
      />

      <div className="grid gap-2.5">
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('tomorrow')}
          data-testid="recovery-action-tomorrow"
          className="flex min-h-[68px] w-full items-center gap-3 rounded-[1.25rem] border-[1.5px] border-hearth-line bg-terracotta-50 px-3.5 py-3 text-left transition-colors hover:bg-terracotta-100/70 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[0.875rem] bg-hearth-fill text-cream-100">
            <ArrowRight size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {source
                ? tWithVars(
                    'planning.replacement.moveDate',
                    'Move to {{date}}',
                    {
                      date: shortFollowingDate,
                    },
                    locale
                  )
                : t('home.moveTomorrow', 'Move to Tomorrow', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t(
                'planning.replacement.tomorrowConsequence',
                'Moves following meals forward as needed',
                locale
              )}
            </span>
          </span>
        </button>

        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('next_week')}
          data-testid="recovery-action-next-week"
          className="flex min-h-[68px] w-full items-center gap-3 rounded-[1.25rem] border border-chrome-line bg-white px-3.5 py-3 text-left transition-colors hover:border-garden-line hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[0.875rem] bg-sage-50 text-garden-ink">
            <RefreshCw size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {t('home.saveForNextWeek', 'Save for Next Week', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t(
                'planning.replacement.nextWeekConsequence',
                'First open day from the following week; later if full',
                locale
              )}
            </span>
          </span>
        </button>

        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('drop')}
          data-testid="recovery-action-drop"
          className="flex min-h-[68px] w-full items-center gap-3 rounded-[1.25rem] border border-chrome-line bg-white px-3.5 py-3 text-left transition-colors hover:bg-charcoal-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[0.875rem] bg-charcoal-100 text-ink-muted">
            <Trash2 size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {source
                ? tWithVars(
                    'planning.replacement.removeDate',
                    'Remove from {{date}}',
                    {
                      date: shortSourceDate,
                    },
                    locale
                  )
                : t('home.dropTonight', 'Just Drop Tonight', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t(
                'planning.replacement.dropConsequence',
                'Keeps the recipe in your library',
                locale
              )}
            </span>
          </span>
        </button>
      </div>
    </motion.div>
  );
}
