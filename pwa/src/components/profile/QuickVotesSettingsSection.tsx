'use client';

import { useId } from 'react';
import { Minus, Plus } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import { Button } from '@/components/ui/button';
import { useQuickVotesSettings } from './quick-votes/useQuickVotesSettings';

export function QuickVotesSettingsSection() {
  const { locale } = useLocale();
  const headingId = useId();
  const subtitleId = useId();
  const targetInputId = useId();
  const validationErrorId = useId();

  const {
    enabled,
    targetText,
    reading,
    saving,
    errorMode,
    parsedTarget,
    isTargetInvalid,
    switchRef,
    decreaseRef,
    increaseRef,
    handleToggleSwitch,
    handleStep,
    handleTargetChange,
    handleTargetBlur,
    flushTargetSave,
    handleRetry,
  } = useQuickVotesSettings();

  return (
    <section
      data-testid="quick-votes-settings"
      aria-labelledby={headingId}
      className="w-full min-w-0 rounded-3xl border border-chrome-line bg-white px-4 py-6 shadow-card sm:px-6"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="break-words font-heading text-lg font-bold text-ink-body">
            {t('settings.quickVotes.title', 'Quick Votes', locale)}
          </h2>
          <p id={subtitleId} className="mt-0.5 break-words text-sm font-medium text-ink-muted">
            {t(
              'settings.quickVotes.subtitle',
              'Pause gently after a short batch of likes. Applies to everyone in the family.',
              locale
            )}
          </p>
        </div>

        <button
          ref={switchRef}
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-labelledby={headingId}
          aria-describedby={subtitleId}
          aria-busy={reading || saving}
          disabled={reading || saving}
          data-testid="quick-votes-switch"
          onClick={handleToggleSwitch}
          className="inline-flex min-h-12 min-w-[56px] shrink-0 items-center justify-end rounded-full disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors motion-reduce:transition-none ${
              enabled ? 'bg-garden-fill' : 'bg-charcoal-200'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${
                enabled ? 'translate-x-7' : 'translate-x-1'
              }`}
            />
          </span>
        </button>
      </div>

      {enabled && (
        <div
          data-testid="quick-votes-target-controls"
          className="mt-4 space-y-2 border-t border-chrome-line pt-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label htmlFor={targetInputId} className="min-w-0 text-sm font-semibold text-ink-body">
              {t('settings.quickVotes.likesTargetLabel', 'Likes per turn', locale)}
            </label>

            <div className="flex max-w-full flex-wrap items-center gap-[8px]">
              <button
                ref={decreaseRef}
                type="button"
                data-testid="quick-votes-decrease"
                disabled={saving || (parsedTarget !== null && parsedTarget <= 1)}
                onClick={() => handleStep(-1)}
                aria-label={t(
                  'settings.quickVotes.decreaseTarget',
                  'Decrease likes per turn',
                  locale
                )}
                className="inline-flex min-h-12 min-w-[48px] items-center justify-center rounded-xl border border-chrome-line bg-white text-ink-body transition-colors hover:bg-charcoal-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              >
                <Minus className="h-5 w-5" aria-hidden="true" />
              </button>

              <input
                id={targetInputId}
                data-testid="quick-votes-target-input"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={targetText}
                aria-invalid={isTargetInvalid}
                aria-describedby={isTargetInvalid ? validationErrorId : undefined}
                onChange={(event) => handleTargetChange(event.currentTarget.value)}
                onBlur={(event) => handleTargetBlur(event.relatedTarget)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    flushTargetSave();
                  }
                }}
                className="min-h-12 w-[68px] rounded-xl border border-chrome-line bg-white px-2 text-center font-heading text-base font-extrabold text-ink-body [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              />

              <button
                ref={increaseRef}
                type="button"
                data-testid="quick-votes-increase"
                disabled={saving}
                onClick={() => handleStep(1)}
                aria-label={t(
                  'settings.quickVotes.increaseTarget',
                  'Increase likes per turn',
                  locale
                )}
                className="inline-flex min-h-12 min-w-[48px] items-center justify-center rounded-xl border border-chrome-line bg-white text-ink-body transition-colors hover:bg-charcoal-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              >
                <Plus className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {isTargetInvalid && (
            <p
              id={validationErrorId}
              role="alert"
              data-testid="quick-votes-validation-error"
              className="text-sm font-medium text-hearth-ink"
            >
              {t(
                'settings.quickVotes.invalidTarget',
                'Enter a whole number of at least 1.',
                locale
              )}
            </p>
          )}
        </div>
      )}

      {errorMode && (
        <div
          data-testid="quick-votes-error"
          className="mt-4 flex flex-col gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-sm text-ink-body"
        >
          <p role="alert" className="font-medium text-hearth-ink">
            {errorMode === 'load'
              ? t(
                  'settings.quickVotes.loadError',
                  'Unable to load Quick Votes settings right now.',
                  locale
                )
              : t(
                  'settings.quickVotes.saveError',
                  'Could not save Quick Votes settings. Nothing was changed.',
                  locale
                )}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            data-testid="quick-votes-retry"
            disabled={reading || saving}
            onClick={handleRetry}
            className="self-start"
          >
            {t('settings.quickVotes.retry', 'Retry', locale)}
          </Button>
        </div>
      )}
    </section>
  );
}
