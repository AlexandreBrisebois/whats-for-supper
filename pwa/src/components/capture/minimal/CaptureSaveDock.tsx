'use client';

import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { t } from '@/locales';

export interface CaptureSaveDockProps {
  onSave: () => void;
  isPrepareNow: boolean;
  onPrepareNowChange: (checked: boolean) => void;
  isLoading?: boolean;
  disabled?: boolean;
  primaryTestId?: string;
  isFixed?: boolean;
  locale: 'en' | 'fr';
}

export function CaptureSaveDock({
  onSave,
  isPrepareNow,
  onPrepareNowChange,
  isLoading = false,
  disabled = false,
  primaryTestId = 'capture-save-btn',
  isFixed = false,
  locale,
}: CaptureSaveDockProps) {
  const checkboxId = useId();
  const isBusy = isLoading || disabled;
  const saveLabel = t('capture.save', 'Save', locale);

  const content = (
    <div className="mx-auto flex w-full max-w-md flex-col gap-2.5">
      <label
        htmlFor={checkboxId}
        className={`flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2 transition-colors ${
          isPrepareNow
            ? 'border-garden-line bg-sage-50'
            : 'border-chrome-line bg-warm-paper hover:bg-white'
        } ${isBusy ? 'cursor-not-allowed opacity-60' : ''}`}
      >
        <input
          id={checkboxId}
          type="checkbox"
          data-testid="capture-prepare-now-checkbox"
          checked={isPrepareNow}
          disabled={isBusy}
          onChange={(event) => onPrepareNowChange(event.target.checked)}
          className="h-5 w-5 shrink-0 rounded border-icon-affordance accent-garden-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        />
        <span className="min-w-0 flex-1">
          <span
            className={`block text-[13px] leading-snug ${
              isPrepareNow ? 'font-bold text-garden-ink' : 'font-semibold text-ink-body'
            }`}
          >
            {t('capture.prepareNowLabel', 'Need this tonight?', locale)}
          </span>
          <span
            data-testid="capture-prepare-now-hint"
            className="mt-0.5 block text-xs leading-snug text-ink-muted"
          >
            {t(
              'capture.prepareNowHint',
              'Prepares now (~2 min). Otherwise ready overnight.',
              locale
            )}
          </span>
        </span>
      </label>

      <Button
        variant="primary"
        size="lg"
        fullWidth
        data-testid={primaryTestId}
        onClick={onSave}
        disabled={isBusy}
        aria-busy={isLoading || undefined}
        className="min-h-12 min-w-0 rounded-2xl px-4 text-base font-bold"
      >
        {saveLabel}
      </Button>
    </div>
  );

  if (!isFixed) {
    return (
      <div data-testid="capture-save-dock" className="w-full">
        {content}
      </div>
    );
  }

  return (
    <div
      data-testid="capture-save-dock"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-chrome-line bg-cream px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] animate-in slide-in-from-bottom-2 duration-200 motion-reduce:animate-none"
    >
      {content}
    </div>
  );
}
