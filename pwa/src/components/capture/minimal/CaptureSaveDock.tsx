'use client';

import { useId } from 'react';
import { Button } from '@/components/ui/button';
import { t } from '@/locales';

export type CaptureDockAction = 'save' | 'addAnother';

export interface CaptureSaveDockProps {
  onSave: () => void;
  onAddAnother: () => void;
  isNoRush: boolean;
  showPrepareNowHint: boolean;
  onNoRushChange: (checked: boolean) => void;
  isLoading?: boolean;
  loadingAction?: CaptureDockAction | null;
  loadingText?: string;
  disabled?: boolean;
  primaryTestId?: string;
  isFixed?: boolean;
  hideSpinner?: boolean;
  locale: 'en' | 'fr';
}

export function CaptureSaveDock({
  onSave,
  onAddAnother,
  isNoRush,
  showPrepareNowHint,
  onNoRushChange,
  isLoading = false,
  loadingAction = null,
  loadingText,
  disabled = false,
  primaryTestId = 'capture-save-btn',
  isFixed = false,
  hideSpinner = false,
  locale,
}: CaptureSaveDockProps) {
  const checkboxId = useId();
  const isBusy = isLoading || disabled;
  const saveLabel = t('capture.save', 'Save', locale);
  const addLabel = t('capture.addAnother', '+ Add', locale);

  const content = (
    <div className="mx-auto flex w-full max-w-md flex-col gap-2.5">
      <div className="flex items-stretch gap-2.5">
        <Button
          variant="primary"
          size="lg"
          data-testid={primaryTestId}
          isLoading={isLoading && loadingAction !== 'addAnother'}
          loadingText={loadingText}
          hideSpinner={hideSpinner}
          onClick={onSave}
          disabled={isBusy}
          className="min-h-12 min-w-0 flex-[1.5] rounded-2xl px-4 text-base font-bold"
        >
          {saveLabel}
        </Button>

        <Button
          variant="secondary"
          size="lg"
          data-testid="capture-add-another-btn"
          isLoading={isLoading && loadingAction === 'addAnother'}
          loadingText={loadingText}
          hideSpinner={hideSpinner}
          onClick={onAddAnother}
          disabled={isBusy}
          className="min-h-12 min-w-0 flex-1 rounded-2xl border border-hearth-line bg-white px-3 text-base font-bold text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100"
        >
          {addLabel}
        </Button>
      </div>

      <label
        htmlFor={checkboxId}
        className={`flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2 transition-colors ${
          isNoRush
            ? 'border-hearth-line bg-terracotta-50'
            : 'border-chrome-line bg-warm-paper hover:bg-white'
        } ${isBusy ? 'cursor-not-allowed opacity-60' : ''}`}
      >
        <input
          id={checkboxId}
          type="checkbox"
          data-testid="capture-no-rush-checkbox"
          checked={isNoRush}
          disabled={isBusy}
          onChange={(event) => onNoRushChange(event.target.checked)}
          className="h-5 w-5 shrink-0 rounded border-icon-affordance accent-hearth-fill focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        />
        <span className="min-w-0 flex-1">
          <span
            className={`block text-[13px] leading-snug ${
              isNoRush ? 'font-bold text-hearth-ink' : 'font-semibold text-ink-body'
            }`}
          >
            {t('capture.noRushLabel', 'No rush (ready overnight)', locale)}
          </span>
          {showPrepareNowHint && (
            <span
              data-testid="capture-no-rush-hint"
              className="mt-0.5 block text-xs leading-snug text-ink-muted"
            >
              {t('capture.noRushUncheckHint', 'Uncheck to prepare now (~2 min)', locale)}
            </span>
          )}
        </span>
      </label>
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
