import { Check, Pencil, X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { StepInstructionBlocks, StepMarginalia } from '@/components/cooking/StepCues';
import { Button } from '@/components/ui/button';
import type { CookingStep } from '@/lib/cooking/stepParser';
import { sliceStepBlocksWithSpans } from '@/lib/cooking/stepSpans';
import { t } from '@/locales';
import { CookSectionHeading, type SectionHeading } from './CookSectionHeading';

export function StepEditErrorAlert({
  editPending,
  onRetry,
}: {
  editPending: boolean;
  onRetry: () => void;
}) {
  const { locale } = useLocale();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body shadow-sm"
    >
      <p className="min-w-0 flex-1 font-semibold text-hearth-ink">
        {t('cook.saveStepFailed', "Couldn't save this step.", locale)}
      </p>
      <Button type="button" variant="primary" size="md" disabled={editPending} onClick={onRetry}>
        {t('errors.tryAgain', 'Try again', locale)}
      </Button>
    </div>
  );
}

export function FocusedEditStepButton({ onStartEdit }: { onStartEdit: () => void }) {
  const { locale } = useLocale();
  return (
    <button
      type="button"
      data-testid="cooks-mode-edit-step"
      aria-label={t('cook.editStepGenericAria', 'Edit step', locale)}
      onClick={onStartEdit}
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-hearth-ink focus-visible:ring-2 focus-visible:ring-terracotta"
    >
      <Pencil size={20} aria-hidden="true" />
    </button>
  );
}

export interface CooksModeStepByStepViewProps {
  currentStepData: CookingStep;
  sectionHeading?: SectionHeading | null;
  isEditing: boolean;
  editingValue: string;
  editPending: boolean;
  editError: boolean;
  onChangeEditingValue: (value: string) => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
}

export function CooksModeStepByStepView({
  currentStepData,
  sectionHeading,
  isEditing,
  editingValue,
  editPending,
  editError,
  onChangeEditingValue,
  onSaveEdit,
  onCancelEdit,
}: CooksModeStepByStepViewProps) {
  const { locale } = useLocale();
  const trimmedTitle = currentStepData.title.trim();
  const hasTitle = Boolean(trimmedTitle);
  const hasHeader = Boolean(sectionHeading || hasTitle);

  return (
    <>
      {hasHeader && (
        <div
          className={`border-b border-charcoal/5 ${
            isEditing
              ? 'mb-4 pb-3 md:mb-8 md:pb-6'
              : hasTitle
                ? 'mb-8 pb-6'
                : 'mb-5 pb-4 md:mb-8 md:pb-6'
          }`}
        >
          {sectionHeading && (
            <CookSectionHeading
              as={hasTitle ? 'p' : 'h3'}
              size="md"
              number={sectionHeading.number}
              title={sectionHeading.title}
              className={hasTitle ? 'mb-2' : undefined}
            />
          )}
          {hasTitle && (
            <h3 className="min-w-0 break-words text-[1.75rem] md:text-4xl lg:text-5xl font-heading font-black text-ink-body leading-tight">
              {trimmedTitle}
            </h3>
          )}
        </div>
      )}

      {isEditing ? (
        <div className="w-full space-y-4">
          <textarea
            autoFocus
            aria-label={t('cook.editStepInstructionsGenericAria', 'Edit step instructions', locale)}
            title={t('cook.editStepInstructionsGenericAria', 'Edit step instructions', locale)}
            className="field-sizing-content min-h-40 w-full rounded-2xl border-2 border-chrome-line bg-white p-4 text-lg leading-relaxed text-ink-body outline-none focus:border-hearth-line md:p-6 md:text-2xl"
            rows={8}
            value={editingValue}
            onChange={(event) => onChangeEditingValue(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-4">
            <Button
              type="button"
              variant="primary"
              size="lg"
              data-testid="cooks-mode-save-edit"
              disabled={editPending}
              onClick={onSaveEdit}
              className="gap-3 rounded-full px-8 shadow-xl shadow-terracotta/20"
            >
              <Check size={20} strokeWidth={3} />
              <span>
                {editPending
                  ? `${t('common.saving', 'Saving', locale)}…`
                  : t('common.save', 'Save', locale)}
              </span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              data-testid="cooks-mode-cancel-edit"
              disabled={editPending}
              onClick={onCancelEdit}
              className="gap-3 rounded-full px-8"
            >
              <X size={20} />
              <span>{t('common.cancel', 'Cancel', locale)}</span>
            </Button>
          </div>
          {editError && <StepEditErrorAlert editPending={editPending} onRetry={onSaveEdit} />}
        </div>
      ) : (
        <div
          data-testid="cooks-mode-step-text"
          className="min-w-0 break-words space-y-4 text-2xl md:text-3xl lg:text-4xl font-normal text-ink-body leading-[1.4] md:leading-[1.5]"
        >
          <StepInstructionBlocks
            blocks={sliceStepBlocksWithSpans(
              currentStepData.instruction,
              currentStepData.activeSpans
            )}
          />
          {currentStepData.marginalia ? (
            <StepMarginalia marginalia={currentStepData.marginalia} />
          ) : null}
        </div>
      )}
    </>
  );
}
