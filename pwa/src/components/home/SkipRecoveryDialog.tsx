'use client';

import { useState } from 'react';
import { PivotSheetShell, usePrefersReducedMotion } from '@/components/ui/PivotSheetShell';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { formatShortSupperPlanDate, formatSupperPlanDate } from '@/lib/planner/nonCooking';
import type { ReplacementFeedback } from '@/lib/planner/replacementSession';
import { SkipRecoveryConflictView } from './skip-recovery/SkipRecoveryConflictView';
import {
  SkipRecoveryHostingChoices,
  type SkipRecoveryHostingAction,
  type SkipRecoveryHostingSummary,
} from './skip-recovery/SkipRecoveryHostingChoices';
import {
  SkipRecoveryStepOne,
  type SkipRecoveryStepOneAction,
} from './skip-recovery/SkipRecoveryStepOne';
import {
  SkipRecoveryStepTwo,
  type SkipRecoveryBackupIntent,
  type SkipRecoveryStepTwoAction,
} from './skip-recovery/SkipRecoveryStepTwo';

export type { ReplacementFeedback } from '@/lib/planner/replacementSession';
export type { SkipRecoveryBackupIntent } from './skip-recovery/SkipRecoveryStepTwo';

interface SkipRecoveryDialogProps {
  isOpen: boolean;
  pending?: boolean;
  source?: PlannerSlot;
  replacement?: ReplacementFeedback | null;
  onRetryReplacement?: () => void;
  onReviewPlan?: () => void;
  onChooseAnotherDay?: () => void;
  confirmAbandon?: boolean;
  onCancelAbandon?: () => void;
  onAbandon?: () => void;
  step: 1 | 2;
  canGoBack?: boolean;
  backupIntent?: SkipRecoveryBackupIntent | null;
  searchError?: string | null;
  onRetrySearch?: () => void;
  onClose: () => void;
  onBack: () => void;
  onCustomPlan?: (customLabel: string) => void;
  hosting?: SkipRecoveryHostingSummary | null;
  onAction: (
    action: SkipRecoveryStepOneAction | SkipRecoveryStepTwoAction | SkipRecoveryHostingAction
  ) => void;
}

export function SkipRecoveryDialog(props: SkipRecoveryDialogProps) {
  if (!props.isOpen) return null;
  return <SkipRecoveryDialogContent {...props} />;
}

function SkipRecoveryDialogContent({
  pending = false,
  source,
  replacement,
  onRetryReplacement,
  onReviewPlan,
  onChooseAnotherDay,
  confirmAbandon,
  onCancelAbandon,
  onAbandon,
  step,
  canGoBack = true,
  backupIntent = null,
  searchError,
  onRetrySearch,
  onClose,
  onBack,
  onCustomPlan,
  hosting = null,
  onAction,
}: SkipRecoveryDialogProps) {
  const { locale } = useLocale();
  const reducedMotion = usePrefersReducedMotion();
  const [madePlansOpen, setMadePlansOpen] = useState(false);
  const [customPlanDraft, setCustomPlanDraft] = useState('');
  const [customPlanError, setCustomPlanError] = useState<string | null>(null);
  const sourceDate = source?.date ? formatSupperPlanDate(source.date, locale) : '';
  const shortSourceDate = source?.date ? formatShortSupperPlanDate(source.date, locale) : '';
  const showMultiStepChrome = !replacement && !hosting && (step === 1 || canGoBack);
  const headerSubtitle = showMultiStepChrome
    ? tWithVars('home.stepOf', 'Step {{current}} of {{total}}', { current: step, total: 2 }, locale)
    : undefined;

  return (
    <PivotSheetShell
      eyebrow={
        hosting
          ? t('hostingHost.optionsEyebrow', 'Hosting options', locale)
          : t('home.recoveryFlow', 'Plan B', locale)
      }
      subtitle={headerSubtitle}
      stepProgress={showMultiStepChrome ? { current: step, total: 2 } : undefined}
      onBack={!replacement && step === 2 && canGoBack ? onBack : undefined}
      backLabel={t('common.back', 'Back', locale)}
      backTestId="recovery-go-back"
      onClose={onClose}
      closeTestId="recovery-close"
      titleTestId="recovery-dialog-title"
      panelTestId="recovery-dialog-panel"
      pending={pending}
      consistentMinHeight={showMultiStepChrome}
      zIndexClass="z-[100]"
    >
      <div className="relative" aria-busy={pending}>
        {pending && !replacement && (
          <p role="status" className="mb-2 text-xs font-medium text-ink-body">
            {t('planning.replacement.movingTitle', 'Updating your plan', locale)}
          </p>
        )}
        {replacement ? (
          <SkipRecoveryConflictView
            pending={pending}
            replacement={replacement}
            shortSourceDate={shortSourceDate}
            confirmAbandon={confirmAbandon}
            onRetryReplacement={onRetryReplacement}
            onReviewPlan={onReviewPlan}
            onChooseAnotherDay={onChooseAnotherDay}
            onCancelAbandon={onCancelAbandon}
            onAbandon={onAbandon}
          />
        ) : hosting ? (
          <SkipRecoveryHostingChoices pending={pending} hosting={hosting} onAction={onAction} />
        ) : step === 1 ? (
          <SkipRecoveryStepOne
            pending={pending}
            reducedMotion={reducedMotion}
            madePlansOpen={madePlansOpen}
            setMadePlansOpen={setMadePlansOpen}
            customPlanDraft={customPlanDraft}
            setCustomPlanDraft={setCustomPlanDraft}
            customPlanError={customPlanError}
            setCustomPlanError={setCustomPlanError}
            searchError={searchError}
            onRetrySearch={onRetrySearch}
            onCustomPlan={onCustomPlan}
            onAction={onAction}
          />
        ) : (
          <SkipRecoveryStepTwo
            pending={pending}
            reducedMotion={reducedMotion}
            source={source}
            sourceDate={sourceDate}
            shortSourceDate={shortSourceDate}
            backupIntent={backupIntent}
            onAction={onAction}
          />
        )}
      </div>
    </PivotSheetShell>
  );
}
