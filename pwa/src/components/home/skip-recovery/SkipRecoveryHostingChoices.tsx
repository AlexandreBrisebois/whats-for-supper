'use client';

import { CalendarDays, ChevronRight, Plus, Trash2, Users, UtensilsCrossed } from 'lucide-react';
import { SheetMealContext } from '@/components/ui/PivotSheetShell';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export interface SkipRecoveryHostingSummary {
  occasionId: string;
  status?: 'open' | 'chosen';
  title: string;
  headlineDishName?: string | null;
  dishCount?: number;
}

export type SkipRecoveryHostingAction =
  | 'hosting_add_dish'
  | 'hosting_manage'
  | 'hosting_cook_else'
  | 'hosting_find_date'
  | 'hosting_cancel';

interface SkipRecoveryHostingChoicesProps {
  pending: boolean;
  hosting: SkipRecoveryHostingSummary;
  onAction: (action: SkipRecoveryHostingAction) => void;
}

export function SkipRecoveryHostingChoices({
  pending,
  hosting,
  onAction,
}: SkipRecoveryHostingChoicesProps) {
  const { locale } = useLocale();
  const eyebrow = (() => {
    if (hosting.status === 'open') {
      return t('hostingHost.wereHosting', "We're hosting", locale);
    }
    const extraDishes = Math.max(0, (hosting.dishCount ?? 1) - 1);
    const dishSummary = hosting.headlineDishName
      ? extraDishes > 0
        ? tWithVars(
            extraDishes === 1 ? 'planner.mealWithOneDish' : 'planner.mealWithOtherDishes',
            extraDishes === 1 ? '{{name}} + 1 dish' : '{{name}} + {{count}} dishes',
            { name: hosting.headlineDishName, count: extraDishes },
            locale
          )
        : hosting.headlineDishName
      : null;
    return dishSummary
      ? `${t('hostingHost.wereHosting', "We're hosting", locale)} · ${dishSummary}`
      : t('hostingHost.wereHosting', "We're hosting", locale);
  })();

  return (
    <div className="flex flex-col gap-2" data-testid="hosting-recovery-choices">
      <SheetMealContext
        testId="recovery-meal-context"
        eyebrow={eyebrow}
        title={hosting.title}
        subtitle={t('home.backupPlanSubtitle', 'Plans changed. What are we doing instead?', locale)}
      />

      {hosting.status !== 'open' && (
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('hosting_add_dish')}
          data-testid="recovery-action-hosting-add-dish"
          className="flex min-h-[60px] w-full items-center gap-3 rounded-[1.125rem] border border-hearth-line bg-white px-3.5 py-2.5 text-left transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-terracotta-50 text-hearth-ink">
            <Plus size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {t('planner.addDish', 'Add a dish', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t('planner.addDishSubtitle', 'Add a side, salad, dessert, or another dish', locale)}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
        </button>
      )}

      <button
        type="button"
        disabled={pending}
        onClick={() => onAction('hosting_manage')}
        data-testid="recovery-action-hosting-manage"
        className="flex min-h-[60px] w-full items-center gap-3 rounded-[1.125rem] border border-chrome-line bg-white px-3.5 py-2.5 text-left transition-colors hover:border-sunlight-line hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
      >
        <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-ochre-100 text-sunlight-ink">
          <Users size={20} aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
          <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
            {t('hostingHost.pivotManageTitle', 'Manage guests & votes', locale)}
          </span>{' '}
          <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
            {t(
              'hostingHost.pivotManageSubtitle',
              'Share links, view votes, or choose the menu',
              locale
            )}
          </span>
        </span>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
      </button>

      {hosting.status !== 'open' && (
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('hosting_cook_else')}
          data-testid="recovery-action-hosting-cook-else"
          className="flex min-h-[60px] w-full items-center gap-3 rounded-[1.125rem] border border-chrome-line bg-white px-3.5 py-2.5 text-left transition-colors hover:border-garden-line hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-sage-50 text-garden-ink">
            <UtensilsCrossed size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {t('hostingHost.homeRecoveryCookElseTitle', 'Cook something else', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t(
                'hostingHost.homeRecoveryCookElseSubtitle',
                'Pick a different main dish for tonight',
                locale
              )}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
        </button>
      )}

      <button
        type="button"
        disabled={pending}
        onClick={() => onAction('hosting_find_date')}
        data-testid="recovery-action-hosting-find-date"
        className="flex min-h-[60px] w-full items-center gap-3 rounded-[1.125rem] border border-chrome-line bg-white px-3.5 py-2.5 text-left transition-colors hover:border-hearth-line hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
      >
        <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-terracotta-50 text-hearth-ink">
          <CalendarDays size={20} aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
          <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
            {t('hostingHost.findNewDate', 'Find a new date', locale)}
          </span>{' '}
          <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
            {t(
              'hostingHost.homeRecoveryFindDateSubtitle',
              'Move this hosting evening and its menu',
              locale
            )}
          </span>
        </span>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
      </button>

      <button
        type="button"
        disabled={pending}
        onClick={() => onAction('hosting_cancel')}
        data-testid="recovery-action-hosting-cancel"
        className="flex min-h-[60px] w-full items-center gap-3 rounded-[1.125rem] border border-hearth-line bg-white px-3.5 py-2.5 text-left transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
      >
        <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-terracotta-50 text-hearth-ink">
          <Trash2 size={20} aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
          <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-hearth-ink">
            {t('hostingHost.pivotCancelTitle', 'Cancel hosting', locale)}
          </span>{' '}
          <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
            {t('hostingHost.pivotCancelSubtitle', 'Return this day to your household plan', locale)}
          </span>
        </span>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
      </button>
    </div>
  );
}
