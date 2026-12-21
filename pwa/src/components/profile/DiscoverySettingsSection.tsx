'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/components/common/LocaleProvider';
import { getDiscoveryStatus, type DiscoveryStatus } from '@/lib/api/management';
import { t } from '@/locales';
import { readSettingsStatusCache, writeSettingsStatusCache } from '@/lib/settingsStatusCache';

const DISCOVERY_STATUS_CACHE_KEY = 'discovery-status';

export function DiscoverySettingsSection() {
  const { locale } = useLocale();
  const id = useId();
  const headingId = `${id}-heading`;
  const howItWorksId = `${id}-how-it-works`;

  const [initialCache] = useState(() =>
    readSettingsStatusCache<DiscoveryStatus>(DISCOVERY_STATUS_CACHE_KEY)
  );
  const [status, setStatus] = useState<DiscoveryStatus | null>(initialCache);
  const [loading, setLoading] = useState(!initialCache);
  const [loadError, setLoadError] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);

  const refreshStatus = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const next = await getDiscoveryStatus();
      writeSettingsStatusCache(DISCOVERY_STATUS_CACHE_KEY, next);
      setStatus(next);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    getDiscoveryStatus()
      .then((next) => {
        writeSettingsStatusCache(DISCOVERY_STATUS_CACHE_KEY, next);
        if (active) setStatus(next);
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

  return (
    <section
      data-testid="discovery-settings-section"
      aria-labelledby={headingId}
      className="w-full min-w-0 rounded-3xl border border-chrome-line bg-white p-6 shadow-sm"
    >
      <h2 id={headingId} className="font-heading text-lg font-bold text-ink-body">
        {t('settings.discovery.title', 'Discovery', locale)}
      </h2>

      {!status && loading && (
        <p role="status" className="mt-2 text-sm text-ink-muted">
          {t('settings.discovery.loading', 'Checking discovery status…', locale)}
        </p>
      )}

      {loadError && !status && (
        <div className="mt-3 flex flex-col gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-sm text-hearth-ink">
          <p role="alert">
            {t('settings.discovery.loadError', 'Unable to check discovery status.', locale)}
          </p>
          <Button
            type="button"
            variant="secondary"
            size="md"
            className="self-start"
            onClick={() => void refreshStatus()}
          >
            {t('settings.discovery.retry', 'Retry discovery status', locale)}
          </Button>
        </div>
      )}

      {status && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div
              data-testid="discovery-status-in-discovery"
              className="min-w-0 rounded-2xl border border-garden-line bg-sage-50 p-3.5"
            >
              <p className="font-heading text-xl font-extrabold text-garden-ink">
                {status.inDiscoveryCount}
              </p>
              <p className="mt-0.5 text-xs font-bold text-garden-ink">
                {t('settings.discovery.inDiscoveryLabel', 'In discovery', locale)}
              </p>
              <p className="mt-0.5 text-xs text-ink-body">
                {t('settings.discovery.inDiscoverySubline', 'Ready to vote', locale)}
              </p>
            </div>

            <div
              data-testid="discovery-status-in-cooldown"
              className="min-w-0 rounded-2xl border border-chrome-line bg-charcoal-50 p-3.5"
            >
              <p className="font-heading text-xl font-extrabold text-ink-body">
                {status.inCooldownCount}
              </p>
              <p className="mt-0.5 text-xs font-bold text-ink-body">
                {t('settings.discovery.inCooldownLabel', 'In cooldown', locale)}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                {status.inCooldownCount > 0
                  ? t('settings.discovery.inCooldownSubline', 'Searchable · resting', locale)
                  : t('settings.discovery.inCooldownEmptySubline', 'None resting now', locale)}
              </p>
            </div>
          </div>

          <Link
            href="/recipes?discoverableOnly=true"
            data-testid="discovery-view-recipes-link"
            className="mt-4 flex min-h-12 w-full items-center justify-between gap-2 rounded-2xl bg-garden-fill px-4 py-3 text-sm font-bold text-cream-100 transition-colors hover:bg-garden-fill/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Compass aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span className="break-words">
                {t('settings.discovery.viewRecipes', 'View discovery recipes', locale)}
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0" />
          </Link>

          <div className="mt-4 border-t border-chrome-line pt-2">
            <button
              type="button"
              data-testid="discovery-how-it-works-toggle"
              aria-expanded={howItWorksOpen}
              aria-controls={howItWorksId}
              onClick={() => setHowItWorksOpen((open) => !open)}
              className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-1 py-2 text-left text-sm font-bold text-garden-ink transition-colors hover:bg-sage-50/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <span>
                {howItWorksOpen
                  ? t('settings.discovery.hideDetails', 'Hide details', locale)
                  : t('settings.discovery.howItWorks', 'How it works', locale)}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={`h-5 w-5 shrink-0 text-garden-ink transition-transform motion-reduce:transition-none ${
                  howItWorksOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {howItWorksOpen && (
              <div
                id={howItWorksId}
                data-testid="discovery-how-it-works-body"
                className="mt-2 space-y-2.5 rounded-2xl border border-chrome-line bg-cream p-4"
              >
                <p className="text-sm font-bold text-ink-body">
                  {t(
                    'settings.discovery.howItWorksLead',
                    'Keep voting fresh without hiding recipes.',
                    locale
                  )}
                </p>
                <p className="text-sm leading-relaxed text-ink-muted">
                  {t(
                    'settings.discovery.howItWorksBody',
                    'Supper recipes with Ask the Family on appear in Discovery. Meals planned this week or cooked in the last 4 weeks pause, then return later.',
                    locale
                  )}
                </p>
                <p className="text-xs font-semibold text-garden-ink">
                  {t(
                    'settings.discovery.howItWorksClosing',
                    'Cooldown recipes stay searchable in Recipes anytime.',
                    locale
                  )}
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
