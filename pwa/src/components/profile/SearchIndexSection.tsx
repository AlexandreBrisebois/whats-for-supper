'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import {
  getSearchIndexStatus,
  triggerSearchBackfill,
  type SearchIndexStatus,
} from '@/lib/api/management';
import { t, tWithVars } from '@/locales';
import { readSettingsStatusCache, writeSettingsStatusCache } from '@/lib/settingsStatusCache';

const SEARCH_INDEX_CACHE_KEY = 'search-index-status';

export function SearchIndexSection() {
  const { locale } = useLocale();
  const id = useId();
  const { isAiActive } = useAiCapability();
  const [initialCache] = useState(() =>
    readSettingsStatusCache<SearchIndexStatus>(SEARCH_INDEX_CACHE_KEY)
  );
  const [status, setStatus] = useState<SearchIndexStatus | null>(initialCache);
  const [loading, setLoading] = useState(!initialCache);
  const [loadError, setLoadError] = useState(false);
  const [submitting, setSubmitting] = useState<'missing' | 'full' | null>(null);
  const [queuedNotice, setQueuedNotice] = useState(false);
  const [actionError, setActionError] = useState(false);

  const isIndexing = (status?.activeIndexingJobs ?? 0) > 0;
  const isBusy = submitting !== null || isIndexing;

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const next = await getSearchIndexStatus();
      writeSettingsStatusCache(SEARCH_INDEX_CACHE_KEY, next);
      setStatus(next);
      if (next.activeIndexingJobs === 0) {
        setQueuedNotice(false);
      }
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getSearchIndexStatus()
      .then((next) => {
        writeSettingsStatusCache(SEARCH_INDEX_CACHE_KEY, next);
        if (active) {
          setStatus(next);
          if (next.activeIndexingJobs === 0) {
            setQueuedNotice(false);
          }
        }
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isIndexing) return;
    let active = true;
    const interval = setInterval(() => {
      getSearchIndexStatus()
        .then((next) => {
          writeSettingsStatusCache(SEARCH_INDEX_CACHE_KEY, next);
          if (active) {
            setStatus(next);
            if (next.activeIndexingJobs === 0) {
              setQueuedNotice(false);
            }
          }
        })
        .catch(() => {});
    }, 5000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [isIndexing]);

  const handleTriggerBackfill = async (force: boolean) => {
    if (isBusy) return;
    setSubmitting(force ? 'full' : 'missing');
    setActionError(false);
    setQueuedNotice(false);
    try {
      await triggerSearchBackfill(force);
      setQueuedNotice(true);
      await refreshStatus();
    } catch {
      setActionError(true);
    } finally {
      setSubmitting(null);
    }
  };

  const total = status?.totalReadyRecipes ?? 0;
  const searchable = status?.searchableRecipes ?? 0;
  const enriched = status?.enrichedRecipes ?? 0;
  const keywordOnly = Math.max(0, searchable - enriched);
  const notIndexed = Math.max(0, total - searchable);
  const missingCount = Math.max(0, total - enriched);
  const actionableCount = isAiActive && !status?.demoMode ? missingCount : notIndexed;
  const searchablePct = total > 0 ? Math.min(100, Math.round((searchable / total) * 100)) : 0;
  const enrichedPct = total > 0 ? Math.min(100, Math.round((enriched / total) * 100)) : 0;

  return (
    <section
      data-testid="search-index-section"
      aria-labelledby={`${id}-heading`}
      className="min-w-0 rounded-3xl border border-chrome-line bg-white p-6 shadow-sm"
    >
      <p className="text-xs font-bold text-garden-ink">
        {t('searchIndex.eyebrow', 'Search index', locale)}
      </p>

      {!status && loading && (
        <p role="status" className="mt-2 text-sm text-ink-muted">
          {t('searchIndex.loading', 'Checking search index…', locale)}
        </p>
      )}

      {loadError && !status && (
        <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-sm text-hearth-ink">
          <p role="alert">
            {t('searchIndex.loadError', 'Unable to check search index health.', locale)}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            className="self-start"
            onClick={() => void refreshStatus()}
          >
            {t('searchIndex.retry', 'Retry search status', locale)}
          </Button>
        </div>
      )}

      {status && (
        <>
          <h2 id={`${id}-heading`} className="mt-1 font-heading text-lg font-bold text-ink-body">
            {tWithVars(
              'searchIndex.heading',
              '{{searchable}} of {{total}} searchable',
              {
                searchable,
                total,
              },
              locale
            )}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            {missingCount > 0
              ? tWithVars(
                  'searchIndex.sublineMissing',
                  '{{enriched}} smart-search enriched · {{missing}} missing or paused',
                  { enriched, missing: missingCount },
                  locale
                )
              : tWithVars(
                  'searchIndex.sublineComplete',
                  '{{enriched}} of {{total}} smart-search enriched',
                  { enriched, total },
                  locale
                )}
          </p>

          <div
            aria-hidden="true"
            className="relative mt-3 h-2.5 w-full overflow-hidden rounded-full bg-cream-100"
          >
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-garden-line"
              style={{ width: `${searchablePct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-garden-fill"
              style={{ width: `${enrichedPct}%` }}
            />
          </div>

          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            {missingCount > 0
              ? tWithVars(
                  'searchIndex.breakdown',
                  '{{enriched}} smart-search · {{keywordOnly}} keyword-only · {{notIndexed}} not indexed',
                  { enriched, keywordOnly, notIndexed },
                  locale
                )
              : t('searchIndex.allIndexed', 'Everything indexed and enriched', locale)}
          </p>

          {status.demoMode && (
            <p
              data-testid="search-index-demo-note"
              className="mt-3 rounded-2xl border border-sunlight-line bg-ochre-50 px-3.5 py-2.5 text-xs font-medium text-sunlight-ink"
            >
              {t(
                'searchIndex.demoModeNote',
                'Demo Mode keeps keyword indexing active without external AI embeddings.',
                locale
              )}
            </p>
          )}

          {actionableCount > 0 && (
            <>
              <div className="mt-4 flex flex-col gap-3">
                <Button
                  type="button"
                  variant={isBusy ? 'secondary' : 'primary'}
                  size="md"
                  data-testid="search-index-missing-btn"
                  disabled={isBusy}
                  aria-busy={isBusy}
                  className="w-full gap-2 px-4 text-sm"
                  onClick={() => void handleTriggerBackfill(false)}
                >
                  <RefreshCw
                    size={16}
                    aria-hidden="true"
                    className={isBusy ? 'animate-spin shrink-0' : 'shrink-0'}
                  />
                  <span>
                    {isBusy
                      ? t('searchIndex.refreshingInBackground', 'Refreshing in background…', locale)
                      : tWithVars(
                          'searchIndex.indexMissingCount',
                          'Index missing recipes ({{count}})',
                          {
                            count: actionableCount,
                          },
                          locale
                        )}
                  </span>
                </Button>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-ink-muted">
                {t(
                  'searchIndex.backgroundHint',
                  'Existing keyword search keeps working while missing or full reindex runs in the background.',
                  locale
                )}
              </p>
            </>
          )}

          {(isIndexing || queuedNotice) && (
            <p
              role="status"
              data-testid="search-index-queued"
              className="mt-3 rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-xs font-bold text-garden-ink"
            >
              {t(
                'searchIndex.queued',
                'Refreshing search in background — no need to start it again.',
                locale
              )}
            </p>
          )}

          {actionError && (
            <p
              role="alert"
              data-testid="search-index-error"
              className="mt-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-xs font-medium text-hearth-ink"
            >
              {t(
                'searchIndex.triggerError',
                'Could not start search reindex. Existing keyword search still works; try again.',
                locale
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
