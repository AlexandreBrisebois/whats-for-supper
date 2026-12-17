'use client';

import { useRef, useState } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { CaptureActivityItem } from '@/lib/api/captures';
import { getImageUrl } from '@/lib/imageUtils';
import { t, tWithVars } from '@/locales';
import { useCaptureStore } from '@/store/captureStore';

interface QueuedBatchCapturesGroupProps {
  items: CaptureActivityItem[];
}

export function QueuedBatchCapturesGroup({ items }: QueuedBatchCapturesGroupProps) {
  const { locale } = useLocale();
  const processQueuedCapture = useCaptureStore((s) => s.processQueuedCapture);
  const flushQueuedBatch = useCaptureStore((s) => s.flushQueuedBatch);

  const [promotingIds, setPromotingIds] = useState<Set<string>>(new Set());
  const [processErrorIds, setProcessErrorIds] = useState<Set<string>>(new Set());
  const [flushing, setFlushing] = useState(false);
  const [flushError, setFlushError] = useState<string | null>(null);

  const promotingRef = useRef<Set<string>>(new Set());
  const flushingRef = useRef(false);

  if (items.length === 0) return null;

  const hasCollecting = items.some((item) => item.batchSubstate === 'collecting');
  const headingText = tWithVars(
    'home.captureActivity.sectionQueuedOvernight',
    'Queued overnight ({{count}})',
    { count: items.length },
    locale
  );

  async function handleFlush() {
    if (flushingRef.current) return;
    flushingRef.current = true;
    setFlushing(true);
    setFlushError(null);
    try {
      await flushQueuedBatch();
    } catch {
      setFlushError(
        t(
          'home.captureActivity.startOvernightRunError',
          'Could not start the overnight run. Try again.',
          locale
        )
      );
    } finally {
      flushingRef.current = false;
      setFlushing(false);
    }
  }

  async function handleProcessNow(actionId: string) {
    if (promotingRef.current.has(actionId)) return;
    promotingRef.current.add(actionId);
    setPromotingIds((prev) => new Set(prev).add(actionId));
    setProcessErrorIds((prev) => {
      if (!prev.has(actionId)) return prev;
      const next = new Set(prev);
      next.delete(actionId);
      return next;
    });
    try {
      await processQueuedCapture(actionId);
    } catch {
      setProcessErrorIds((prev) => new Set(prev).add(actionId));
    } finally {
      promotingRef.current.delete(actionId);
      setPromotingIds((prev) => {
        if (!prev.has(actionId)) return prev;
        const next = new Set(prev);
        next.delete(actionId);
        return next;
      });
    }
  }

  return (
    <section
      data-testid="queued-batch-group"
      className="flex flex-col gap-3"
      aria-label={headingText}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 text-xs font-semibold text-garden-ink">{headingText}</h3>
        {hasCollecting && (
          <button
            type="button"
            disabled={flushing}
            data-testid="action-start-overnight-run"
            onClick={() => void handleFlush()}
            className="min-h-12 min-w-12 rounded-xl border border-hearth-line bg-white px-3.5 py-2 text-xs font-semibold text-hearth-ink transition-colors hover:border-hearth-ink hover:bg-terracotta-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            {flushing
              ? t('home.captureActivity.startingOvernightRun', 'Starting overnight run…', locale)
              : t(
                  'home.captureActivity.startOvernightRun',
                  'Start overnight run (up to 24h)',
                  locale
                )}
          </button>
        )}
      </div>

      {flushError && (
        <p
          data-testid="flush-batch-error"
          role="alert"
          className="text-xs font-semibold text-hearth-ink"
        >
          {flushError}
        </p>
      )}

      <ul className="flex flex-col gap-3">
        {items.map((item) => {
          const actionId = item.workflowInstanceId ?? item.id;
          const promoting = promotingIds.has(actionId);
          const title =
            item.title?.trim() ||
            t('home.captureActivity.untitledCapture', 'Untitled recipe', locale);
          const thumbUrl =
            item.imageCount > 0 && item.recipeId
              ? getImageUrl(`/api/recipes/${item.recipeId}/original/0`)
              : '';

          return (
            <li
              key={item.id}
              data-testid={`queued-batch-row-${actionId}`}
              className="flex min-w-0 flex-col gap-3 rounded-2xl border border-chrome-line bg-white p-4 shadow-sm"
            >
              <div className="flex min-w-0 items-center gap-3">
                {thumbUrl && (
                  <img
                    src={thumbUrl}
                    alt=""
                    width={48}
                    height={48}
                    data-testid={`queued-batch-thumb-${item.recipeId}`}
                    className="h-12 w-12 shrink-0 rounded-xl border border-chrome-line object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="break-words [overflow-wrap:anywhere] font-heading text-sm font-bold text-ink-body">
                    {title}
                  </p>
                  {item.batchSubstate === 'collecting' && (
                    <p
                      data-testid={`queued-batch-substate-${actionId}`}
                      className="mt-0.5 break-words [overflow-wrap:anywhere] text-xs font-medium text-ink-muted"
                    >
                      {t(
                        'home.captureActivity.batchSubstateCollecting',
                        'Waiting for next batch',
                        locale
                      )}
                    </p>
                  )}
                  {item.batchSubstate === 'submitted' && (
                    <p
                      data-testid={`queued-batch-substate-${actionId}`}
                      className="mt-0.5 break-words [overflow-wrap:anywhere] text-xs font-semibold text-garden-ink"
                    >
                      {t(
                        'home.captureActivity.batchSubstateSubmitted',
                        'Sent for background processing · Up to 24h',
                        locale
                      )}
                    </p>
                  )}
                </div>
              </div>

              {item.canProcessNow && (
                <button
                  type="button"
                  disabled={promoting}
                  data-testid={`action-process-now-${actionId}`}
                  onClick={() => void handleProcessNow(actionId)}
                  className="flex min-h-12 w-full items-center justify-center rounded-xl border border-hearth-line bg-white px-4 text-xs font-semibold text-hearth-ink transition-colors hover:border-hearth-ink hover:bg-terracotta-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  {promoting
                    ? t('home.captureActivity.processingNow', 'Starting now…', locale)
                    : t('home.captureActivity.processNow', 'Process now (~2 min)', locale)}
                </button>
              )}

              {processErrorIds.has(actionId) && (
                <p
                  data-testid={`process-now-error-${actionId}`}
                  role="alert"
                  className="text-xs font-semibold text-hearth-ink"
                >
                  {t(
                    'home.captureActivity.processNowError',
                    'Could not start preparing now. Try again.',
                    locale
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
