'use client';

import { useId } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import { Button } from '@/components/ui/button';
import { PortionsRecoveryBanner } from './portions/PortionsRecoveryBanner';
import { useUsualPortionsController, validCount } from './portions/useUsualPortionsController';

export function UsualPortionsSection() {
  const { locale } = useLocale();
  const id = useId();
  const {
    saved,
    reading,
    saving,
    reviewRequired,
    message,
    source,
    text,
    automaticCount,
    rosterError,
    loadFamily,
    automaticLabelRef,
    handleToggleAutomatic,
    handleCountChange,
    flushExplicitSave,
    handleBlur,
    retryRead,
    retrySave,
  } = useUsualPortionsController();

  return (
    <section
      data-testid="usual-portions-section"
      aria-labelledby={`${id}-heading`}
      className="min-w-0 rounded-3xl border border-chrome-line bg-white p-6 shadow-sm"
    >
      <h2 id={`${id}-heading`} className="font-heading text-lg font-bold text-ink-body">
        {t('usualPortions.title', 'Usual portions', locale)}
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        {t('usualPortions.description', 'Total to cook, including leftovers.', locale)}
      </p>
      {!saved && reading && (
        <p role="status" className="mt-4 text-ink-body">
          {t('usualPortions.loading', 'Loading portions…', locale)}
        </p>
      )}
      {saved && (
        <div className="mt-4">
          <div
            data-testid="usual-portions-row"
            className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2"
          >
            <div className="flex min-h-12 items-center">
              {source === 'family' ? (
                <p
                  data-testid="usual-portions-display"
                  className="flex min-h-12 items-baseline gap-1.5 text-ink-body"
                >
                  {automaticCount != null ? (
                    <>
                      <span className="font-heading text-xl font-extrabold text-ink-body">
                        {automaticCount}
                      </span>{' '}
                      <span className="text-sm font-semibold text-ink-body">
                        {t('usualPortions.unit', 'portions', locale)}
                      </span>
                    </>
                  ) : (
                    <span className="text-sm text-ink-muted">
                      {t(
                        'usualPortions.unavailable',
                        'Family size is unavailable. You can set usual portions.',
                        locale
                      )}
                    </span>
                  )}
                </p>
              ) : (
                <div className="flex min-h-12 items-center gap-2.5">
                  <input
                    id={`${id}-count`}
                    data-testid="usual-portions-input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={2147483647}
                    step={1}
                    aria-label={t('usualPortions.title', 'Usual portions', locale)}
                    value={text}
                    aria-describedby={!validCount(text) ? `${id}-error` : undefined}
                    aria-invalid={!validCount(text)}
                    className="h-12 min-h-12 w-[72px] rounded-xl border border-chrome-line bg-white px-2 text-center font-heading text-base font-extrabold text-ink-body focus-visible:border-hearth-fill focus-visible:outline-2 focus-visible:outline-hearth-ink"
                    onChange={(event) => handleCountChange(event.currentTarget.value)}
                    onBlur={(event) => handleBlur(event.relatedTarget)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        flushExplicitSave();
                      }
                    }}
                  />
                  <label htmlFor={`${id}-count`} className="text-sm font-semibold text-ink-body">
                    {t('usualPortions.unit', 'portions', locale)}
                  </label>
                </div>
              )}
            </div>

            <label
              ref={automaticLabelRef}
              className="flex min-h-12 shrink-0 cursor-pointer items-center gap-2.5 text-sm font-medium text-ink-body"
            >
              <input
                data-testid="usual-portions-automatic"
                type="checkbox"
                checked={source === 'family'}
                disabled={reading && !saved}
                className="h-6 w-6 accent-hearth-fill"
                onChange={(event) => handleToggleAutomatic(event.currentTarget.checked)}
              />
              <span>{t('usualPortions.useFamilySize', 'Use family size', locale)}</span>
            </label>
          </div>

          {source === 'explicit' && !validCount(text) && (
            <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-hearth-ink">
              {t('usualPortions.invalid', 'Enter a whole number from 1 to 2147483647.', locale)}
            </p>
          )}
        </div>
      )}
      {rosterError && (
        <p className="mt-4 text-sm text-ink-muted">
          {t(
            'usualPortions.rosterError',
            'The family list could not be loaded. Retry to view its members.',
            locale
          )}{' '}
          <Button type="button" variant="secondary" size="md" onClick={() => void loadFamily()}>
            {t('usualPortions.retryFamily', 'Retry family list', locale)}
          </Button>
        </p>
      )}
      <PortionsRecoveryBanner
        message={message}
        saved={saved}
        reviewRequired={reviewRequired}
        reading={reading}
        saving={saving}
        onRetry={retryRead}
        onRetrySave={retrySave}
      />
    </section>
  );
}
