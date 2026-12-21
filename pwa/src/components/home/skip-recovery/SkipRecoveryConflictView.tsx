'use client';

import { useEffect, useRef } from 'react';
import { Check, CircleHelp, LoaderCircle, Utensils } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { describeOriginalDisposition } from '@/lib/planner/replacementCopy';
import type { ReplacementFeedback } from '@/lib/planner/replacementSession';

interface SkipRecoveryConflictViewProps {
  pending: boolean;
  replacement: ReplacementFeedback;
  shortSourceDate: string;
  confirmAbandon?: boolean;
  onRetryReplacement?: () => void;
  onReviewPlan?: () => void;
  onChooseAnotherDay?: () => void;
  onCancelAbandon?: () => void;
  onAbandon?: () => void;
}

export function SkipRecoveryConflictView({
  pending,
  replacement,
  shortSourceDate,
  confirmAbandon,
  onRetryReplacement,
  onReviewPlan,
  onChooseAnotherDay,
  onCancelAbandon,
  onAbandon,
}: SkipRecoveryConflictViewProps) {
  const { locale } = useLocale();
  const feedbackRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (!pending && !confirmAbandon) feedbackRef.current?.focus();
  }, [replacement, pending, confirmAbandon]);

  const isPreCommitConflict = replacement.phase === 'conflict' && !replacement.original;
  const isUnsavedRecovery = ['conflict', 'retry', 'unknown', 'disposition_unknown'].includes(
    replacement.phase
  );

  const replacementTitle = confirmAbandon
    ? t('planning.replacement.leaveTitle', 'Leave this replacement?', locale)
    : {
        moving: t('planning.replacement.movingTitle', 'Updating your plan', locale),
        saving: t('planning.replacement.savingTitle', 'Saving your new meal', locale),
        retry: t('planning.replacement.retryTitle', 'Let’s finish saving', locale),
        unknown: t('planning.replacement.unknownTitle', 'Check your plan', locale),
        conflict: t('planning.replacement.conflictTitle', 'Your plan changed', locale),
        disposition_unknown: t(
          'planning.replacement.dispositionTitle',
          'Check your original meal',
          locale
        ),
        refresh: t('planning.replacement.refreshTitle', 'Your meal is saved', locale),
      }[replacement.phase];

  const FeedbackIcon = pending
    ? LoaderCircle
    : replacement.phase === 'refresh'
      ? Check
      : CircleHelp;

  return (
    <div className="flex flex-col gap-4" data-testid="replacement-recovery">
      <div className="flex items-center gap-3">
        <span
          className={cn(
            'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl',
            replacement.phase === 'refresh' && !confirmAbandon
              ? 'bg-sage/15 text-ink-body'
              : 'bg-terracotta/10 text-hearth-ink'
          )}
        >
          <FeedbackIcon
            size={22}
            aria-hidden="true"
            className={pending ? 'animate-spin motion-reduce:animate-none' : undefined}
          />
        </span>
        <h3 className="font-heading text-xl font-extrabold leading-tight tracking-tight text-ink-body">
          {replacementTitle}
        </h3>
      </div>
      <p
        ref={feedbackRef}
        tabIndex={-1}
        role={pending ? 'status' : 'alert'}
        className="rounded-lg text-sm leading-relaxed text-ink-muted focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        data-testid="replacement-feedback"
      >
        {confirmAbandon
          ? replacement.phase === 'unknown' || replacement.phase === 'disposition_unknown'
            ? t(
                'planning.replacement.leaveUnknown',
                'Some changes are unconfirmed. Leaving will not undo completed changes. Review your plan before trying again.',
                locale
              )
            : t(
                'planning.replacement.leaveUnsaved',
                'Your new meal is not saved. Completed changes to your original meal will remain.',
                locale
              )
          : isPreCommitConflict
            ? shortSourceDate
              ? tWithVars(
                  'planning.replacement.conflictWithDate',
                  'Your plan on {{date}} changed before anything was saved.',
                  { date: shortSourceDate },
                  locale
                )
              : t(
                  'planning.replacement.conflictNoDate',
                  'Nothing was saved yet. Choose another day or open Planner to see what changed.',
                  locale
                )
            : replacement.message}
      </p>
      {replacement.original && (
        <div className="flex items-stretch gap-3">
          <span aria-hidden="true" className="w-[3.5px] shrink-0 rounded-full bg-hearth-fill" />
          <p className="text-xs font-medium leading-relaxed text-ink-muted">
            {describeOriginalDisposition(replacement.original, locale)}
          </p>
        </div>
      )}
      {replacement.recipeName && (
        <div className="flex items-center gap-3 rounded-2xl border border-chrome-line bg-white px-4 py-3">
          <Utensils size={18} className="shrink-0 text-hearth-ink" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-ink-muted">
              {isUnsavedRecovery
                ? t('planning.replacement.notSavedYet', 'Not saved yet', locale)
                : t('planning.replacement.newMeal', 'Your new meal', locale)}
            </p>
            <p className="mt-0.5 break-words font-heading text-base font-semibold text-ink-body">
              {replacement.recipeName}
            </p>
          </div>
        </div>
      )}
      {confirmAbandon ? (
        <div className="flex flex-col gap-2.5 pt-1">
          <Button
            key="keep-editing"
            autoFocus
            onClick={onCancelAbandon}
            data-testid="recovery-keep-editing"
          >
            {t('planning.replacement.keepEditing', 'Keep editing', locale)}
          </Button>
          <Button variant="secondary" onClick={onAbandon} data-testid="recovery-abandon">
            {t('planning.replacement.leave', 'Leave replacement', locale)}
          </Button>
        </div>
      ) : (
        !pending && (
          <div className="flex flex-col gap-2.5 pt-1">
            {['retry', 'unknown', 'refresh', 'disposition_unknown'].includes(replacement.phase) && (
              <Button
                onClick={onRetryReplacement}
                data-testid={
                  replacement.phase === 'retry' ? 'recovery-retry-save' : 'recovery-retry-check'
                }
              >
                {replacement.phase === 'retry'
                  ? t('planning.replacement.retrySave', 'Retry save', locale)
                  : replacement.phase === 'refresh'
                    ? t('planning.replacement.refreshPlan', 'Refresh plan', locale)
                    : t('planning.replacement.retryCheck', 'Retry check', locale)}
              </Button>
            )}
            {isPreCommitConflict && onChooseAnotherDay && (
              <Button
                className="max-w-full whitespace-normal break-words text-center"
                onClick={onChooseAnotherDay}
                data-testid="recovery-choose-another-day"
              >
                {t('planning.replacement.chooseAnotherDay', 'Choose a day for this meal', locale)}
              </Button>
            )}
            {['conflict', 'disposition_unknown'].includes(replacement.phase) && (
              <Button
                variant={isPreCommitConflict && onChooseAnotherDay ? 'secondary' : 'primary'}
                className="max-w-full whitespace-normal break-words text-center"
                onClick={onReviewPlan}
                data-testid="recovery-review-plan"
              >
                {replacement.phase === 'conflict' && shortSourceDate
                  ? tWithVars(
                      'planning.replacement.openDayInPlanner',
                      'Open {{date}} in Planner',
                      {
                        date: shortSourceDate,
                      },
                      locale
                    )
                  : t('planning.replacement.review', 'Review plan', locale)}
              </Button>
            )}
          </div>
        )
      )}
    </div>
  );
}
