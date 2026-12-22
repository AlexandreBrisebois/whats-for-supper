'use client';

import { useState, useEffect, useCallback } from 'react';
import { AlertCircle, RefreshCcw } from 'lucide-react';
import {
  clearCaptureFailure,
  getCaptureFailures,
  retryCaptureFailure,
  type CaptureFailure,
} from '@/lib/api/captures';
import { FailedCaptureRow } from '@/components/captures/FailedCaptureRow';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import { readSettingsStatusCache, writeSettingsStatusCache } from '@/lib/settingsStatusCache';

const CAPTURE_FAILURES_CACHE_KEY = 'capture-failures';

export function FailedCapturesSection() {
  const { locale } = useLocale();
  const [failures, setFailures] = useState<CaptureFailure[]>(
    () => readSettingsStatusCache<CaptureFailure[]>(CAPTURE_FAILURES_CACHE_KEY) ?? []
  );
  const [retryingIds, setRetryingIds] = useState<Set<string>>(new Set());
  const [clearingIds, setClearingIds] = useState<Set<string>>(new Set());
  const [confirmingClearId, setConfirmingClearId] = useState<string | null>(null);
  const [errorIds, setErrorIds] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadFailures = useCallback(async (options?: { isManual?: boolean }) => {
    setIsRefreshing(true);
    try {
      const next = await getCaptureFailures();
      writeSettingsStatusCache(CAPTURE_FAILURES_CACHE_KEY, next);
      setFailures(next);
      setLoadError(false);
      if (options?.isManual) {
        setRetryingIds(new Set());
      }
    } catch {
      setLoadError(true);
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    getCaptureFailures()
      .then((next) => {
        if (cancelled) return;
        writeSettingsStatusCache(CAPTURE_FAILURES_CACHE_KEY, next);
        setFailures(next);
        setLoadError(false);
      })
      .catch(() => {
        if (cancelled) return;
        setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (failures.length === 0 && !loadError) return null;

  async function handleRetry(id: string) {
    if (retryingIds.has(id)) return;
    try {
      await retryCaptureFailure(id);
      setRetryingIds((prev) => new Set(prev).add(id));
      setErrorIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } catch {
      setErrorIds((prev) => new Set(prev).add(id));
    }
  }

  async function handleConfirmClear(id: string) {
    if (clearingIds.has(id)) return;

    setClearingIds((prev) => new Set(prev).add(id));
    try {
      await clearCaptureFailure(id);
      setFailures((prev) => {
        const next = prev.filter((failure) => failure.id !== id);
        writeSettingsStatusCache(CAPTURE_FAILURES_CACHE_KEY, next);
        return next;
      });
      setConfirmingClearId((prev) => (prev === id ? null : prev));
      setErrorIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    } catch {
      setConfirmingClearId((prev) => (prev === id ? null : prev));
      setErrorIds((prev) => new Set(prev).add(id));
    } finally {
      setClearingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  return (
    <div
      data-testid="failed-captures-section"
      className="w-full rounded-3xl border border-chrome-line bg-white p-6 shadow-card sm:p-8"
    >
      <div className="mb-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <AlertCircle className="h-4 w-4 text-hearth-ink" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-hearth-ink">
            {t('settings.failedCaptures', 'Failed imports', locale)}
          </h3>
        </div>
        <button
          type="button"
          data-testid="failed-captures-refresh"
          disabled={isRefreshing}
          onClick={() => void loadFailures({ isManual: true })}
          aria-label={t('settings.refresh', 'Refresh', locale)}
          className="flex min-h-12 items-center gap-1.5 rounded-full border border-chrome-line bg-white px-3 text-xs font-semibold text-ink-body transition-colors hover:bg-cream-100 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          <RefreshCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('settings.refresh', 'Refresh', locale)}</span>
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          data-testid="failed-captures-load-error"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3"
        >
          <p className="text-xs font-medium text-hearth-ink">
            {t(
              'settings.failedCapturesLoadError',
              "Couldn't load failed imports. Check your connection and try again.",
              locale
            )}
          </p>
          <button
            type="button"
            data-testid="failed-captures-retry"
            disabled={isRefreshing}
            onClick={() => void loadFailures({ isManual: true })}
            className="min-h-12 rounded-full bg-hearth-fill px-4 text-xs font-semibold text-cream-100 shadow-sm transition-colors hover:bg-hearth-fill-hover disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            {t('settings.retry', 'Retry', locale)}
          </button>
        </div>
      )}

      {failures.length > 0 && (
        <ul className="flex flex-col gap-4">
          {failures.map((failure) => (
            <FailedCaptureRow
              key={failure.id}
              id={failure.id}
              recipeId={failure.recipeId}
              friendlyReason={failure.friendlyReason}
              previewText={failure.previewText}
              isReady={failure.isReady}
              retrying={retryingIds.has(failure.id)}
              clearing={clearingIds.has(failure.id)}
              confirmingClear={confirmingClearId === failure.id}
              errorMessage={
                errorIds.has(failure.id)
                  ? t('settings.retryError', 'Retry failed. Please try again.', locale)
                  : null
              }
              onRetry={(id) => void handleRetry(id)}
              onRequestClear={(id) => setConfirmingClearId(id)}
              onCancelClear={() => setConfirmingClearId(null)}
              onConfirmClear={(id) => void handleConfirmClear(id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
