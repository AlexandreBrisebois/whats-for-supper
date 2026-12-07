'use client';

import { CalendarDays } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import { t, tWithVars } from '@/locales';
import { Button } from '@/components/ui/button';
import { formatHostingDate, resolveOccasionTitle } from './HostingGuestShell';

export interface HostingWelcomeCardProps {
  guestName: string;
  occasionTitle: string;
  supperDate: string;
  dateChanged?: boolean;
  dishCount: number;
  locale: Locale;
  onStartVoting: () => void;
}

export function HostingWelcomeCard({
  guestName,
  occasionTitle,
  supperDate,
  dateChanged = false,
  dishCount,
  locale,
  onStartVoting,
}: HostingWelcomeCardProps) {
  const title = resolveOccasionTitle(occasionTitle, locale);
  const formattedDate = formatHostingDate(supperDate, locale);
  const dishSummary =
    dishCount === 1
      ? t('hostingGuest.welcome.dishCountOne', '1 dish · only you see your picks', locale)
      : tWithVars(
          'hostingGuest.welcome.dishCountOther',
          '{{count}} dishes · only you see your picks',
          { count: dishCount },
          locale
        );

  return (
    <section
      data-testid="hosting-welcome-card"
      className="flex min-h-[420px] w-full flex-col justify-between rounded-[1.75rem] border border-chrome-line bg-white p-6 shadow-card"
    >
      <div className="my-auto py-4">
        <h1 className="font-heading text-2xl font-extrabold text-ink-body break-words">
          {tWithVars('hostingGuest.welcome.greeting', 'Hi {{name}}!', { name: guestName }, locale)}
        </h1>

        <p className="mt-4 text-base font-bold text-ink-body break-words">{title}</p>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays size={16} aria-hidden="true" className="shrink-0" />
            <span>{formattedDate}</span>
          </span>

          {dateChanged && (
            <span
              data-testid="hosting-date-changed-badge"
              className="inline-flex items-center rounded-full border border-sunlight-line bg-ochre-100 px-2.5 py-0.5 text-xs font-bold text-sunlight-ink"
            >
              {t('hostingGuest.dateChanged', 'Date changed', locale)}
            </span>
          )}
        </div>

        <p className="mt-5 text-sm text-ink-muted">{dishSummary}</p>
      </div>

      <Button
        type="button"
        variant="primary"
        fullWidth
        onClick={onStartVoting}
        data-testid="hosting-welcome-start"
      >
        {t('hostingGuest.welcome.startVoting', 'Start voting', locale)}
      </Button>
    </section>
  );
}
