'use client';

import type { SupperServings } from '@/lib/api/generated/models';
import { useLocale } from '@/components/common/LocaleProvider';
import { t, tWithVars } from '@/locales';
import { Button } from '@/components/ui/button';
import type { PortionsMessage } from './useUsualPortionsController';

type PortionsRecoveryBannerProps = {
  message: PortionsMessage | null;
  saved: SupperServings | null;
  reviewRequired: boolean;
  reading: boolean;
  saving: boolean;
  onRetry: () => void;
  onRetrySave: () => void;
};

export function PortionsRecoveryBanner({
  message,
  saved,
  reviewRequired,
  reading,
  saving,
  onRetry,
  onRetrySave,
}: PortionsRecoveryBannerProps) {
  const { locale } = useLocale();
  if (message !== 'save-failed' && message !== 'changed' && message !== 'load-error') {
    return null;
  }

  return (
    <div
      aria-live="polite"
      data-testid="usual-portions-recovery"
      className="mt-4 flex flex-col gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-sm text-ink-body"
    >
      {message === 'save-failed' && (
        <>
          <p role="alert">
            {t(
              'usualPortions.saveFailed',
              "Couldn't save your portions. Your draft is kept.",
              locale
            )}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            className="self-start"
            disabled={reading || saving}
            onClick={reviewRequired ? onRetry : onRetrySave}
          >
            {t('usualPortions.retrySave', 'Retry', locale)}
          </Button>
        </>
      )}
      {message === 'changed' && (
        <>
          <p role="alert">
            {t(
              'usualPortions.changed',
              'Current portions have changed. Your draft is kept; edit or leave the field to save.',
              locale
            )}
          </p>
          {saved && !reviewRequired && (
            <p className="font-medium text-hearth-ink">
              {tWithVars(
                'usualPortions.currentSaved',
                'Current saved portions: {{count}} ({{source}})',
                {
                  count:
                    saved.defaultServings ??
                    t('usualPortions.unavailableCount', 'Unavailable', locale),
                  source:
                    saved.defaultServingsSource === 'family'
                      ? t('usualPortions.familySource', 'Family size', locale)
                      : t('usualPortions.explicitSource', 'Your chosen total', locale),
                },
                locale
              )}
            </p>
          )}
        </>
      )}
      {message === 'load-error' && (
        <>
          <p role="alert">
            {t(
              'usualPortions.loadError',
              'Unable to load current portions. Your draft is kept.',
              locale
            )}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            className="self-start"
            disabled={reading || saving}
            onClick={onRetry}
          >
            {t('usualPortions.retry', 'Retry portions', locale)}
          </Button>
        </>
      )}
    </div>
  );
}
