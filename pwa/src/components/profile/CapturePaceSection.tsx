'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { useLocale } from '@/components/common/LocaleProvider';
import { useDemoMode } from '@/components/demo/DemoModeProvider';
import { Button } from '@/components/ui/button';
import { readCapturePace, saveCapturePace, type CapturePace } from '@/lib/api/settings';
import { t } from '@/locales';

export function CapturePaceSection() {
  const headingId = useId();
  const subtitleId = useId();
  const { locale } = useLocale();
  const { mode: demoMode } = useDemoMode();
  const { aiStatus } = useAiCapability();
  const isUnconfigured = aiStatus === 'unconfigured';

  const [pace, setPace] = useState<CapturePace | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [failedPace, setFailedPace] = useState<CapturePace | null>(null);

  const lastSavedPaceRef = useRef<CapturePace>('economy');
  const requestSeqRef = useRef(0);
  const lastConfirmedSeqRef = useRef(0);

  useEffect(() => {
    if (isUnconfigured) return;
    let active = true;
    void readCapturePace()
      .then((loaded) => {
        if (!active) return;
        lastSavedPaceRef.current = loaded;
        setPace(loaded);
      })
      .catch(() => {
        if (!active) return;
        setLoadError(true);
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isUnconfigured, loadAttempt]);

  const retryLoad = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const submitPace = useCallback(async (next: CapturePace) => {
    const seq = ++requestSeqRef.current;
    setPace(next);
    setFailedPace(null);

    try {
      const confirmed = await saveCapturePace(next);
      if (seq < lastConfirmedSeqRef.current) return;
      lastConfirmedSeqRef.current = seq;
      lastSavedPaceRef.current = confirmed;
      if (seq === requestSeqRef.current) {
        setPace(confirmed);
      }
    } catch {
      if (seq !== requestSeqRef.current) return;
      setPace(lastSavedPaceRef.current);
      setFailedPace(next);
    }
  }, []);

  const isOvernight = pace === 'economy';

  if (isUnconfigured) return null;

  return (
    <section
      data-testid="capture-pace-section"
      aria-labelledby={headingId}
      className="min-w-0 rounded-3xl border border-chrome-line bg-white p-6 shadow-sm"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h2 id={headingId} className="font-heading text-lg font-bold text-ink-body">
            {t('capturePace.title', 'Prepare recipes overnight', locale)}
          </h2>
          <p id={subtitleId} className="mt-1 text-sm text-ink-muted">
            {t(
              'capturePace.subtitle',
              'Save on AI cost by queuing new recipes for overnight.',
              locale
            )}
          </p>
        </div>

        {pace !== null && (
          <button
            type="button"
            role="switch"
            aria-checked={isOvernight}
            aria-labelledby={headingId}
            aria-describedby={subtitleId}
            data-testid="capture-pace-switch"
            onClick={() => void submitPace(isOvernight ? 'fast' : 'economy')}
            className="inline-flex min-h-12 min-w-14 shrink-0 items-center justify-end rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <span
              aria-hidden="true"
              className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors motion-reduce:transition-none ${
                isOvernight ? 'bg-garden-fill' : 'bg-charcoal-200'
              }`}
            >
              <span
                className={`inline-block h-6 w-6 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none ${
                  isOvernight ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </span>
          </button>
        )}
      </div>

      {loading && pace === null && (
        <p role="status" className="mt-4 text-sm text-ink-body">
          {t('capturePace.loading', 'Loading capture speed…', locale)}
        </p>
      )}

      {loadError && pace === null && (
        <div
          role="alert"
          data-testid="capture-pace-load-error"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-hearth-ink"
        >
          <p className="min-w-0 font-semibold">
            {t('capturePace.loadError', "Couldn't load capture speed. Try again.", locale)}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            data-testid="capture-pace-load-retry"
            onClick={retryLoad}
          >
            {t('common.retry', 'Retry', locale)}
          </Button>
        </div>
      )}

      {pace !== null && (
        <div className="mt-4 space-y-3">
          <p className="text-xs leading-relaxed text-ink-muted">
            {isOvernight
              ? t(
                  'capturePace.economyHelper',
                  'On: new recipes are ready overnight (lower AI cost). Check “Need this tonight?” when adding a recipe to prepare it right away.',
                  locale
                )
              : t(
                  'capturePace.fastHelper',
                  'Off: new recipes are prepared right away (~2 min). Uncheck “Need this tonight?” when adding a recipe to save it for overnight.',
                  locale
                )}
          </p>

          <p className="text-xs leading-relaxed text-ink-muted">
            {t(
              'capturePace.regenNote',
              'Regenerating a recipe photo always runs overnight.',
              locale
            )}
          </p>

          {failedPace !== null && (
            <div
              role="alert"
              data-testid="capture-pace-save-error"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-hearth-ink"
            >
              <p className="min-w-0 font-semibold">
                {t('capturePace.saveError', "Couldn't save capture speed. Try again.", locale)}
              </p>
              <Button
                type="button"
                variant="secondary"
                size="md"
                data-testid="capture-pace-save-retry"
                onClick={() => void submitPace(failedPace)}
              >
                {t('common.retry', 'Retry', locale)}
              </Button>
            </div>
          )}

          {demoMode === true && (
            <div
              data-testid="capture-pace-demo-note"
              className="rounded-2xl border border-chrome-line bg-cream px-4 py-3 text-xs leading-relaxed text-ink-muted"
            >
              <p className="font-semibold text-ink-body">
                {t('capturePace.demoTitle', 'Demo mode active', locale)}
              </p>
              <p className="mt-0.5">
                {t(
                  'capturePace.demoBody',
                  'AI preparation is off in Demo mode. Your choice is saved for when live mode is active.',
                  locale
                )}
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
