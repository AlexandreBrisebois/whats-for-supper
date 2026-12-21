'use client';

import { CalendarDays, Pencil } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import { t, tWithVars } from '@/locales';

interface DietaryEntry {
  id: string;
  name: string;
  note: string;
}

interface HostingOverviewFooterProps {
  overview: HostingOverviewDto;
  dietaryEntries: DietaryEntry[];
  onEdit?: (overview: HostingOverviewDto) => void;
  onFindNewDate?: (overview: HostingOverviewDto) => void;
  onOpenFindDate: () => void;
  onOpenCancel: () => void;
}

export function HostingOverviewFooter({
  overview,
  dietaryEntries,
  onEdit,
  onFindNewDate,
  onOpenFindDate,
  onOpenCancel,
}: HostingOverviewFooterProps) {
  const { locale } = useLocale();

  return (
    <>
      <div data-testid="hosting-dietary-section">
        <h4 className="font-heading text-sm font-extrabold text-ink-body">
          {t('hostingHost.dietaryRestrictionsSection', 'Dietary restrictions', locale)}
        </h4>
        {dietaryEntries.length === 0 ? (
          <p className="mt-1.5 text-xs font-medium text-ink-muted">
            {t('hostingHost.noDietaryShared', 'No dietary restrictions shared yet', locale)}
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5 rounded-2xl border border-chrome-line bg-white p-3.5 text-sm text-ink-body">
            {dietaryEntries.map((entry) => (
              <li key={entry.id} className="break-words font-medium">
                {tWithVars(
                  'hostingHost.dietaryRow',
                  '{{name}} — {{note}}',
                  {
                    name: entry.name,
                    note: entry.note,
                  },
                  locale
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 pt-1">
        {onEdit && (
          <button
            type="button"
            onClick={() => onEdit(overview)}
            data-testid="hosting-overview-edit"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <Pencil size={16} aria-hidden="true" />
            <span>{t('hostingHost.edit', 'Edit', locale)}</span>
          </button>
        )}
        {overview.status !== 'cancelled' && (
          <button
            type="button"
            onClick={() => {
              if (onFindNewDate) {
                onFindNewDate(overview);
              } else {
                onOpenFindDate();
              }
            }}
            data-testid="hosting-overview-find-date"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <CalendarDays size={16} aria-hidden="true" />
            <span>{t('hostingHost.findNewDate', 'Find a new date', locale)}</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenCancel}
          data-testid="hosting-overview-cancel"
          className="flex min-h-12 w-full items-center justify-center rounded-2xl border border-hearth-line bg-white px-4 py-2.5 text-sm font-bold text-hearth-ink transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          {t('hostingHost.cancelHosting', 'Cancel hosting', locale)}
        </button>
      </div>
    </>
  );
}
