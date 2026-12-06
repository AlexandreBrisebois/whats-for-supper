'use client';

import React from 'react';
import { Check, RefreshCcw, Utensils, WifiOff } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type { HostingGuestExpiredReason } from '@/lib/api/hosting-guest';
import { t, tWithVars } from '@/locales';
import { Button } from '@/components/ui/button';
import { HostingExpiredCard } from './HostingExpiredCard';

export const HOSTING_LOCALE_KEY = 'hosting-locale';

export function resolveInitialGuestLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = localStorage.getItem(HOSTING_LOCALE_KEY);
    if (saved === 'en' || saved === 'fr') {
      return saved;
    }
  } catch {
    /* Storage denial falls back to browser language. */
  }

  if (typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('fr')) {
    return 'fr';
  }

  return 'en';
}

export function setGuestLocale(locale: Locale): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(HOSTING_LOCALE_KEY, locale);
  } catch {
    /* Keep selected locale in React state if storage is unavailable. */
  }
}

export function formatHostingDate(supperDate: string, locale: Locale): string {
  if (!supperDate) return '';
  const parsed = new Date(`${supperDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return supperDate;
  return parsed.toLocaleDateString(locale === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export function resolveOccasionTitle(title: string | null | undefined, locale: Locale): string {
  const trimmed = title?.trim();
  if (trimmed) return trimmed;
  return t('hostingGuest.defaultOccasionTitle', "We're hosting", locale);
}

export interface HostingGuestShellProps {
  status: 'loading' | 'error' | 'empty' | 'expired' | 'ready';
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  onRetry?: () => void;
  onRefresh?: () => void;
  emptyContext?: {
    guestName: string;
    occasionTitle: string;
  };
  expiredContext?: {
    reason: HostingGuestExpiredReason;
    occasionTitle: string;
    supperDate: string;
  };
  topSlot?: React.ReactNode;
  toastMessage?: string | null;
  fillViewport?: boolean;
  children?: React.ReactNode;
}

export function HostingGuestShell({
  status,
  locale,
  onLocaleChange,
  onRetry,
  onRefresh,
  emptyContext,
  expiredContext,
  topSlot,
  toastMessage,
  fillViewport = false,
  children,
}: HostingGuestShellProps) {
  const handleSelectLocale = (next: Locale) => {
    setGuestLocale(next);
    onLocaleChange(next);
  };

  return (
    <div
      className={
        fillViewport
          ? 'flex h-dvh flex-col overflow-hidden bg-cream text-ink-body'
          : 'flex min-h-dvh flex-col bg-cream text-ink-body'
      }
    >
      <header className="border-b border-chrome-line bg-cream">
        <div className="mx-auto flex w-full max-w-md items-center justify-between gap-2 px-4 py-2.5">
          <span className="min-w-0 truncate font-heading text-base font-extrabold text-hearth-ink">
            {t('hostingGuest.wordmark', "What's For Supper", locale)}
          </span>

          <div
            role="group"
            aria-label={t('hostingGuest.languageSwitcherLabel', 'Language', locale)}
            className="inline-flex shrink-0 items-center rounded-full border border-chrome-line bg-white p-0.5"
          >
            <button
              type="button"
              data-testid="hosting-guest-locale-en"
              aria-pressed={locale === 'en'}
              onClick={() => handleSelectLocale('en')}
              className={`flex h-12 min-w-12 items-center justify-center rounded-full px-3 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
                locale === 'en'
                  ? 'border border-hearth-line bg-terracotta-50 text-hearth-ink'
                  : 'text-ink-muted hover:text-ink-body'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              data-testid="hosting-guest-locale-fr"
              aria-pressed={locale === 'fr'}
              onClick={() => handleSelectLocale('fr')}
              className={`flex h-12 min-w-12 items-center justify-center rounded-full px-3 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
                locale === 'fr'
                  ? 'border border-hearth-line bg-terracotta-50 text-hearth-ink'
                  : 'text-ink-muted hover:text-ink-body'
              }`}
            >
              FR
            </button>
          </div>
        </div>
      </header>

      {status === 'ready' && topSlot}

      <main
        className={
          fillViewport
            ? 'mx-auto flex min-h-0 w-full max-w-md flex-1 flex-col px-3 min-[360px]:px-4 py-3'
            : 'mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pt-5 pb-[max(2.5rem,calc(1.5rem+env(safe-area-inset-bottom)))]'
        }
      >
        {status === 'ready' && toastMessage && (
          <div
            role="status"
            aria-live="polite"
            data-testid="hosting-guest-toast"
            className="mb-4 flex items-center gap-3 rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-sm font-semibold text-garden-ink shadow-sm"
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-garden-fill text-white">
              <Check size={14} aria-hidden="true" />
            </span>
            <span className="min-w-0 break-words">{toastMessage}</span>
          </div>
        )}

        {status === 'loading' && (
          <div
            role="status"
            aria-live="polite"
            data-testid="hosting-guest-loading"
            className="flex flex-col items-center justify-center rounded-[1.5rem] border border-chrome-line bg-white px-6 py-10 text-center shadow-card"
          >
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-sunlight-line bg-ochre-100 text-sunlight-ink">
              <Utensils size={20} aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-ink-muted">
              {t('hostingGuest.loading', 'Setting the table for you…', locale)}
            </p>
          </div>
        )}

        {status === 'error' && (
          <section
            role="alert"
            data-testid="hosting-guest-error"
            className="rounded-[1.5rem] border border-hearth-line bg-terracotta-50 p-6 shadow-card"
          >
            <div className="flex items-center gap-2.5 text-hearth-ink">
              <WifiOff size={20} aria-hidden="true" className="shrink-0" />
              <h1 className="font-heading text-base font-extrabold">
                {t('hostingGuest.loadError', "Couldn't open your invitation right now.", locale)}
              </h1>
            </div>
            {onRetry && (
              <div className="mt-5">
                <Button
                  type="button"
                  variant="primary"
                  onClick={onRetry}
                  data-testid="hosting-guest-retry"
                  className="gap-2"
                >
                  <RefreshCcw size={16} aria-hidden="true" />
                  <span>{t('hostingGuest.tryAgain', 'Try again', locale)}</span>
                </Button>
              </div>
            )}
          </section>
        )}

        {status === 'empty' && (
          <section
            data-testid="hosting-guest-empty"
            className="rounded-[1.5rem] border border-chrome-line bg-white p-6 shadow-card"
          >
            <h1 className="font-heading text-xl font-extrabold text-ink-body break-words">
              {tWithVars(
                'hostingGuest.emptyTitle',
                'Hi {{name}} — {{title}}',
                {
                  name: emptyContext?.guestName ?? '',
                  title: resolveOccasionTitle(emptyContext?.occasionTitle, locale),
                },
                locale
              )}
            </h1>
            <p className="mt-2 text-sm text-ink-muted">
              {t(
                'hostingGuest.emptyBody',
                "The host hasn't added any menu choices yet. Check back soon!",
                locale
              )}
            </p>
            {onRefresh && (
              <div className="mt-5">
                <button
                  type="button"
                  onClick={onRefresh}
                  data-testid="hosting-guest-refresh"
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-garden-line bg-sage-50 px-5 py-3 text-sm font-bold text-garden-ink transition-colors hover:bg-sage-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                >
                  <RefreshCcw size={16} aria-hidden="true" />
                  <span>{t('hostingGuest.refreshDishes', 'Refresh dishes', locale)}</span>
                </button>
              </div>
            )}
          </section>
        )}

        {status === 'expired' && expiredContext && (
          <HostingExpiredCard
            reason={expiredContext.reason}
            occasionTitle={expiredContext.occasionTitle}
            supperDate={expiredContext.supperDate}
            locale={locale}
          />
        )}

        {status === 'ready' && children}
      </main>
    </div>
  );
}
