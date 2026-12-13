import { Check, Pencil, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CookingStep } from '@/lib/cooking/stepParser';
import { sliceStepParagraphsWithSpans } from '@/lib/cooking/stepSpans';
import { t } from '@/locales';

export function StepEditErrorAlert({
  editPending,
  onRetry,
}: {
  editPending: boolean;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-ink-body shadow-sm"
    >
      <p className="min-w-0 flex-1 font-semibold text-hearth-ink">Couldn&apos;t save this step.</p>
      <Button type="button" variant="primary" size="md" disabled={editPending} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function FocusedEditStepButton({ onStartEdit }: { onStartEdit: () => void }) {
  return (
    <button
      type="button"
      data-testid="cooks-mode-edit-step"
      aria-label="Edit step"
      onClick={onStartEdit}
      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-hearth-ink focus-visible:ring-2 focus-visible:ring-terracotta"
    >
      <Pencil size={20} aria-hidden="true" />
    </button>
  );
}

export interface CooksModeStepByStepViewProps {
  currentStepData: CookingStep;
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
  isEditing,
  editingValue,
  editPending,
  editError,
  onChangeEditingValue,
  onSaveEdit,
  onCancelEdit,
}: CooksModeStepByStepViewProps) {
  return (
    <>
      <div
        className={`border-b border-charcoal/5 ${isEditing ? 'mb-4 pb-3 md:mb-8 md:pb-6' : 'mb-8 pb-6'}`}
      >
        <h3 className="text-2xl md:text-4xl lg:text-5xl font-heading font-black text-ink-body leading-tight">
          {currentStepData.title}
        </h3>
      </div>

      {isEditing ? (
        <div className="w-full space-y-4">
          <textarea
            autoFocus
            aria-label="Edit step instructions"
            title="Edit step instructions"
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
              <span>{editPending ? 'Saving…' : t('common.save', 'Save')}</span>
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
              <span>{t('common.cancel', 'Cancel')}</span>
            </Button>
          </div>
          {editError && <StepEditErrorAlert editPending={editPending} onRetry={onSaveEdit} />}
        </div>
      ) : (
        <div
          data-testid="cooks-mode-step-text"
          className="space-y-4 text-2xl md:text-3xl lg:text-4xl font-bold text-ink-muted leading-[1.4] md:leading-[1.5]"
        >
          {sliceStepParagraphsWithSpans(
            currentStepData.instruction,
            currentStepData.activeSpans
          ).map((paragraph, paragraphIndex) => (
            <p key={paragraphIndex}>
              {paragraph.segments.map((segment, segIndex) =>
                segment.kind === 'scaled' ? (
                  <span
                    key={segIndex}
                    data-span-kind="scaled"
                    className="font-semibold text-hearth-ink underline decoration-hearth-line decoration-2 underline-offset-4"
                  >
                    {segment.text}
                  </span>
                ) : segment.kind === 'unscaled' ? (
                  <span
                    key={segIndex}
                    data-span-kind="unscaled"
                    className="font-semibold text-ink-body"
                  >
                    {segment.text}
                  </span>
                ) : (
                  <span key={segIndex}>{segment.text}</span>
                )
              )}
            </p>
          ))}
        </div>
      )}
    </>
  );
}
