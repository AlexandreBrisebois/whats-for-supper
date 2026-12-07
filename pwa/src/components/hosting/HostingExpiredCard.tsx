'use client';

import { CalendarX, Clock, Link2Off } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type { HostingGuestExpiredReason } from '@/lib/api/hosting-guest';
import { t, tWithVars } from '@/locales';
import { formatHostingDate, resolveOccasionTitle } from './HostingGuestShell';

export interface HostingExpiredCardProps {
  reason: HostingGuestExpiredReason;
  occasionTitle?: string | null;
  supperDate: string;
  locale: Locale;
}

export function HostingExpiredCard({
  reason,
  occasionTitle,
  supperDate,
  locale,
}: HostingExpiredCardProps) {
  const title = resolveOccasionTitle(occasionTitle, locale);
  const formattedDate = formatHostingDate(supperDate, locale);

  if (reason === 'supperPassed') {
    return (
      <section
        data-testid="hosting-guest-expired"
        data-expired-reason="supperPassed"
        className="w-full min-w-0 rounded-[1.5rem] border border-chrome-line bg-white p-6 shadow-card"
      >
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-sage-50 text-garden-ink">
          <Clock size={20} aria-hidden="true" />
        </div>
        <h1 className="font-heading text-xl font-extrabold text-ink-body break-words">
          {t('hostingGuest.expired.supperPassedTitle', 'This supper invite has ended', locale)}
        </h1>
        <p className="mt-2 text-sm text-ink-muted break-words">
          {tWithVars(
            'hostingGuest.expired.supperPassedBody',
            '{{title}} on {{date}} has passed.',
            { title, date: formattedDate },
            locale
          )}
        </p>
      </section>
    );
  }

  if (reason === 'cancelled') {
    return (
      <section
        data-testid="hosting-guest-expired"
        data-expired-reason="cancelled"
        className="w-full min-w-0 rounded-[1.5rem] border border-hearth-line bg-terracotta-50 p-6 shadow-card"
      >
        <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-white text-hearth-ink">
          <CalendarX size={20} aria-hidden="true" />
        </div>
        <h1 className="font-heading text-xl font-extrabold text-ink-body break-words">
          {t('hostingGuest.expired.cancelledTitle', 'Plans changed for this evening', locale)}
        </h1>
        <p className="mt-2 text-sm text-ink-muted break-words">
          {t('hostingGuest.expired.cancelledBody', 'The host cancelled this supper vote.', locale)}
        </p>
      </section>
    );
  }

  return (
    <section
      data-testid="hosting-guest-expired"
      data-expired-reason="notActive"
      className="w-full min-w-0 rounded-[1.5rem] border border-chrome-line bg-white p-6 shadow-card"
    >
      <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-sage-50 text-garden-ink">
        <Link2Off size={20} aria-hidden="true" />
      </div>
      <h1 className="font-heading text-xl font-extrabold text-ink-body break-words">
        {t('hostingGuest.expired.notActiveTitle', "This invite link isn't active", locale)}
      </h1>
      <p className="mt-2 text-sm text-ink-muted break-words">
        {t(
          'hostingGuest.expired.notActiveBody',
          'Ask the host for a fresh invite link if you think this is a mistake.',
          locale
        )}
      </p>
    </section>
  );
}
