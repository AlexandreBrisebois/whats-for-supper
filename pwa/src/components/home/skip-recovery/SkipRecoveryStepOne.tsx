'use client';

import { useEffect, useId, useRef } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Check, ChevronRight, Search, Sparkles } from 'lucide-react';
import { NonCookingIcon } from '@/components/planner/NonCookingIcon';
import { cn } from '@/lib/utils';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export type SkipRecoveryStepOneAction = 'order_in' | 'eating_out' | 'pick_else' | 'search';

interface SkipRecoveryStepOneProps {
  pending: boolean;
  reducedMotion: boolean;
  madePlansOpen: boolean;
  setMadePlansOpen: (updater: boolean | ((prev: boolean) => boolean)) => void;
  customPlanDraft: string;
  setCustomPlanDraft: (value: string) => void;
  customPlanError: string | null;
  setCustomPlanError: (value: string | null) => void;
  searchError?: string | null;
  onRetrySearch?: () => void;
  onCustomPlan?: (customLabel: string) => void;
  onAction: (action: SkipRecoveryStepOneAction) => void;
}

export function SkipRecoveryStepOne({
  pending,
  reducedMotion,
  madePlansOpen,
  setMadePlansOpen,
  customPlanDraft,
  setCustomPlanDraft,
  customPlanError,
  setCustomPlanError,
  searchError,
  onRetrySearch,
  onCustomPlan,
  onAction,
}: SkipRecoveryStepOneProps) {
  const { locale } = useLocale();
  const customInputRef = useRef<HTMLInputElement>(null);
  const customInputId = useId();
  const customErrorId = useId();

  useEffect(() => {
    if (madePlansOpen) {
      customInputRef.current?.focus();
    }
  }, [madePlansOpen]);

  const submitCustomPlan = () => {
    if (pending) return;
    const trimmed = customPlanDraft.trim();
    if (!trimmed || Array.from(trimmed).length > 80) {
      setCustomPlanError(
        t('planner.nonCookingInvalid', 'Enter a message with 1–80 characters.', locale)
      );
      customInputRef.current?.focus();
      return;
    }
    setCustomPlanError(null);
    onCustomPlan?.(trimmed);
  };

  return (
    <motion.div
      key="step1"
      initial={reducedMotion ? false : { opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.15, ease: 'easeOut' }}
      className="flex flex-col"
    >
      <div>
        <h3 className="font-heading text-xl font-extrabold leading-tight tracking-tight text-ink-body">
          {t('home.backupPlanTitle', 'What’s the backup plan?', locale)}
        </h3>
        {!madePlansOpen && (
          <p className="mt-1 text-xs font-medium text-ink-muted">
            {t('home.backupPlanSubtitle', 'Plans changed. What are we doing instead?', locale)}
          </p>
        )}
      </div>

      <hr className="my-3 border-0 border-t border-chrome-line" />

      <p className="mb-2 text-xs font-semibold text-ink-muted">
        {t('home.notCookingLane', 'Not cooking tonight', locale)}
      </p>

      <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-3">
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('order_in')}
          data-testid="recovery-action-order-in"
          className="flex min-h-[76px] items-center justify-start gap-2.5 rounded-[1.125rem] border border-chrome-line bg-white px-3 py-2.5 text-left transition-colors hover:border-hearth-line hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40 min-[360px]:flex-col min-[360px]:justify-center min-[360px]:gap-1.5 min-[360px]:px-2 min-[360px]:text-center"
        >
          <span className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[0.6875rem] bg-terracotta-50 text-hearth-ink">
            <NonCookingIcon kind="order_in" size={20} />
          </span>
          <span className="min-w-0 break-words [overflow-wrap:anywhere] font-heading text-[13px] font-bold leading-tight text-ink-body">
            {t('home.orderingIn', 'Take Out', locale)}
          </span>
        </button>

        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('eating_out')}
          data-testid="recovery-action-eating-out"
          className="flex min-h-[76px] items-center justify-start gap-2.5 rounded-[1.125rem] border border-chrome-line bg-white px-3 py-2.5 text-left transition-colors hover:border-garden-line hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40 min-[360px]:flex-col min-[360px]:justify-center min-[360px]:gap-1.5 min-[360px]:px-2 min-[360px]:text-center"
        >
          <span className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[0.6875rem] bg-sage-50 text-garden-ink">
            <NonCookingIcon kind="eating_out" size={20} />
          </span>
          <span className="min-w-0 break-words [overflow-wrap:anywhere] font-heading text-[13px] font-bold leading-tight text-ink-body">
            {t('planner.eatingOut', 'Eating out', locale)}
          </span>
        </button>

        <button
          type="button"
          disabled={pending}
          aria-pressed={madePlansOpen}
          onClick={() => {
            setMadePlansOpen((prev) => !prev);
            setCustomPlanError(null);
          }}
          data-testid="recovery-action-made-plans"
          className={cn(
            'relative flex min-h-[76px] items-center justify-start gap-2.5 rounded-[1.125rem] px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40 min-[360px]:flex-col min-[360px]:justify-center min-[360px]:gap-1.5 min-[360px]:px-2 min-[360px]:text-center',
            madePlansOpen
              ? 'border-2 border-garden-ink bg-sage-50'
              : 'border border-chrome-line bg-white hover:border-garden-line hover:bg-sage-50'
          )}
        >
          <span
            className={cn(
              'flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-[0.6875rem] text-garden-ink',
              madePlansOpen ? 'bg-white' : 'bg-sage-50'
            )}
          >
            <NonCookingIcon kind="custom" size={20} />
          </span>
          <span
            className={cn(
              'min-w-0 break-words [overflow-wrap:anywhere] font-heading text-[13px] leading-tight text-ink-body',
              madePlansOpen ? 'font-extrabold' : 'font-bold'
            )}
          >
            {t('home.madePlans', 'Made plans', locale)}
          </span>
          {madePlansOpen && (
            <span
              aria-hidden="true"
              className="absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full bg-garden-fill text-white"
            >
              <Check size={11} strokeWidth={3} />
            </span>
          )}
        </button>
      </div>

      {madePlansOpen && (
        <div className="mt-2.5 rounded-[1.125rem] border border-garden-line bg-white p-3">
          <label htmlFor={customInputId} className="mb-2 block text-xs font-bold text-ink-body">
            {t('planner.nonCookingMessage', 'Tell the family the plan', locale)}
          </label>
          <div className="flex flex-wrap items-stretch gap-2 min-[360px]:flex-nowrap">
            <input
              ref={customInputRef}
              id={customInputId}
              type="text"
              value={customPlanDraft}
              disabled={pending}
              onChange={(event) => {
                setCustomPlanDraft(event.target.value);
                if (customPlanError) setCustomPlanError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  submitCustomPlan();
                }
              }}
              placeholder={t('home.madePlansPlaceholder', 'Supper at Grandma’s', locale)}
              data-testid="recovery-custom-plan-input"
              aria-invalid={!!customPlanError}
              aria-describedby={customPlanError ? customErrorId : undefined}
              className="min-h-12 min-w-0 flex-1 rounded-xl border border-chrome-line bg-cream px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-line focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-40"
            />
            <button
              type="button"
              disabled={pending}
              onClick={submitCustomPlan}
              data-testid="recovery-custom-plan-next"
              className="inline-flex min-h-12 shrink-0 items-center justify-center gap-1 rounded-xl bg-hearth-fill px-3.5 text-sm font-bold text-cream-100 transition-colors motion-reduce:transition-none hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
            >
              <span>{t('buttons.next', 'Next', locale)}</span>
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
          {customPlanError && (
            <p
              id={customErrorId}
              role="alert"
              className="mt-1.5 text-xs font-medium text-hearth-ink"
            >
              {customPlanError}
            </p>
          )}
        </div>
      )}

      <p className="mb-2 mt-3.5 text-xs font-semibold text-ink-muted">
        {t('home.cookSomethingElseLane', 'Cook something else', locale)}
      </p>

      <div className="grid gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('pick_else')}
          data-testid="recovery-action-pick-else"
          className="flex min-h-[64px] w-full items-center gap-3 rounded-[1.25rem] border border-chrome-line bg-white px-3.5 py-2.5 text-left transition-colors hover:border-sunlight-line hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-ochre-100 text-sunlight-ink">
            <Sparkles size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {t('home.pickSomethingElse', 'Suggestions', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t('home.searchRecipes', 'Browse up to 5 recipe suggestions', locale)}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
        </button>

        <button
          type="button"
          disabled={pending}
          onClick={() => onAction('search')}
          data-testid="recovery-action-search"
          className="flex min-h-[64px] w-full items-center gap-3 rounded-[1.25rem] border border-chrome-line bg-white px-3.5 py-2.5 text-left transition-colors hover:border-hearth-line hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-40"
        >
          <span className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl bg-terracotta-50 text-hearth-ink">
            <Search size={20} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col items-start text-left [overflow-wrap:anywhere]">
            <span className="font-heading text-[15px] font-extrabold leading-tight tracking-tight text-ink-body">
              {t('home.searchChoice', 'Search', locale)}
            </span>{' '}
            <span className="mt-0.5 text-xs font-medium leading-snug text-ink-muted">
              {t('home.searchChoiceDescription', 'Find a recipe in your library', locale)}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
        </button>

        {searchError && (
          <div
            role="alert"
            className="rounded-2xl border border-hearth-line bg-terracotta-50 p-3.5 text-xs text-ink-body"
          >
            <p>{searchError}</p>
            <button
              type="button"
              onClick={onRetrySearch}
              className="mt-1.5 min-h-12 font-semibold text-hearth-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
            >
              {t('errors.tryAgain', 'Try again', locale)}
            </button>
          </div>
        )}
      </div>
    </motion.div>
  );
}
