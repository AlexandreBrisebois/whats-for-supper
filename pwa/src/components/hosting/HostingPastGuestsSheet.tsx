'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Search, UserPlus } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { PivotSheetShell } from '@/components/ui/PivotSheetShell';
import { civilDate } from '@/lib/deployment-calendar';
import {
  displayHostingTitle,
  getHostingErrorMessage,
  getPastHostingGuests,
  type HostingPastOccasionDto,
} from '@/lib/api/hosting';
import { cn } from '@/lib/utils';
import { t, tWithVars, type Locale } from '@/locales';

export interface SelectedPastGuest {
  name: string;
  dietaryRestrictions: string | null;
}

export interface HostingPastGuestsSheetProps {
  isOpen: boolean;
  excludeOccasionId?: string | null;
  existingNames: readonly string[];
  onClose: () => void;
  onConfirm: (guests: SelectedPastGuest[], sourceTitle: string) => Promise<void> | void;
}

function formatPastHostingDate(value: unknown, locale: Locale): string {
  const dateStr = civilDate(value);
  if (!dateStr) return '';
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-CA' : 'en-CA', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${dateStr}T12:00:00Z`));
}

export function HostingPastGuestsSheet(props: HostingPastGuestsSheetProps) {
  if (!props.isOpen) return null;
  return <HostingPastGuestsSheetContent {...props} />;
}

function HostingPastGuestsSheetContent({
  excludeOccasionId,
  existingNames,
  onClose,
  onConfirm,
}: HostingPastGuestsSheetProps) {
  const { locale } = useLocale();
  const [searchQuery, setSearchQuery] = useState('');
  const [reloadSeq, setReloadSeq] = useState(0);
  const [occasions, setOccasions] = useState<HostingPastOccasionDto[]>([]);
  const [settledKey, setSettledKey] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedOccasion, setSelectedOccasion] = useState<HostingPastOccasionDto | null>(null);
  const [untickedNames, setUntickedNames] = useState<Set<string>>(() => new Set());
  const [submitting, setSubmitting] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const requestKey = `${excludeOccasionId ?? ''}:${searchQuery}:${reloadSeq}`;

  useEffect(() => {
    let active = true;
    const key = requestKey;
    void getPastHostingGuests({
      q: searchQuery.trim(),
      excludeOccasionId: excludeOccasionId ?? null,
    })
      .then((result) => {
        if (!active) return;
        setOccasions((result.occasions ?? []).slice(0, 50));
        setLoadError(null);
        setSettledKey(key);
      })
      .catch(() => {
        if (!active) return;
        setLoadError(t('hostingHost.pastGuestsLoadError', 'Could not load past hosting.', locale));
        setSettledKey(key);
      });

    return () => {
      active = false;
    };
  }, [requestKey, excludeOccasionId, searchQuery, locale]);

  const existingNamesLower = useMemo(() => {
    const set = new Set<string>();
    for (const name of existingNames) {
      const normalized = name.trim().toLowerCase();
      if (normalized) set.add(normalized);
    }
    return set;
  }, [existingNames]);

  const candidateGuests = useMemo(() => {
    if (!selectedOccasion) return [];
    const seen = new Set<string>();
    const list: SelectedPastGuest[] = [];
    for (const item of selectedOccasion.guests ?? []) {
      const trimmed = (item.name ?? '').trim();
      const lowered = trimmed.toLowerCase();
      if (!trimmed || existingNamesLower.has(lowered) || seen.has(lowered)) continue;
      seen.add(lowered);
      const dietary = item.dietaryRestrictions?.trim() ? item.dietaryRestrictions.trim() : null;
      list.push({ name: trimmed, dietaryRestrictions: dietary });
    }
    return list;
  }, [selectedOccasion, existingNamesLower]);

  const loading = settledKey !== requestKey;
  const selectedGuests = candidateGuests.filter((g) => !untickedNames.has(g.name.toLowerCase()));

  const handleOpenOccasion = (occasion: HostingPastOccasionDto) => {
    setSelectedOccasion(occasion);
    setUntickedNames(new Set());
    setAddError(null);
  };

  const handleToggleGuest = (guestName: string) => {
    const key = guestName.toLowerCase();
    setUntickedNames((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (!selectedOccasion || selectedGuests.length === 0 || submitting) return;
    setSubmitting(true);
    setAddError(null);
    try {
      await onConfirm(selectedGuests, displayHostingTitle(selectedOccasion.title, locale));
    } catch (error) {
      setAddError(
        getHostingErrorMessage(error) ??
          t('hostingHost.pastGuestsAddError', 'Could not add selected guests. Try again.', locale)
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PivotSheetShell
      eyebrow={
        selectedOccasion
          ? t('hostingHost.pastHostingHeading', 'Past hosting', locale)
          : t('hostingHost.pastHostingEyebrow', 'Bring back guests', locale)
      }
      onBack={
        selectedOccasion
          ? () => {
              setSelectedOccasion(null);
              setAddError(null);
            }
          : undefined
      }
      onClose={onClose}
      pending={submitting}
      trapFocus
      panelTestId="hosting-past-guests-sheet"
      backdropTestId="hosting-past-guests-backdrop"
      closeTestId="hosting-past-guests-close"
      backTestId="hosting-past-guests-back"
      zIndexClass="z-[90]"
    >
      {selectedOccasion ? (
        <div className="space-y-4">
          <div>
            <h3 className="font-heading text-lg font-extrabold leading-tight text-ink-body">
              {t('hostingHost.pastHostingEyebrow', 'Bring back guests', locale)}
            </h3>
            <p className="mt-1 text-xs font-medium text-ink-muted">
              {tWithVars(
                'hostingHost.pastGuestsSelectPrompt',
                "From {{title}} · untick who isn't coming",
                {
                  title: displayHostingTitle(selectedOccasion.title, locale),
                },
                locale
              )}
            </p>
          </div>

          {candidateGuests.length === 0 ? (
            <div className="rounded-2xl border border-chrome-line bg-white p-4 text-sm font-medium text-ink-muted">
              {t(
                'hostingHost.pastGuestsAllPresent',
                'Everyone from this supper is already on the list.',
                locale
              )}
            </div>
          ) : (
            <div className="divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
              {candidateGuests.map((guest) => {
                const isChecked = !untickedNames.has(guest.name.toLowerCase());
                return (
                  <button
                    key={guest.name}
                    type="button"
                    role="checkbox"
                    aria-checked={isChecked}
                    onClick={() => handleToggleGuest(guest.name)}
                    data-testid={`past-guest-checkbox-${guest.name}`}
                    className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink-body"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                        isChecked
                          ? 'border-garden-line bg-garden-fill text-white'
                          : 'border-chrome-line bg-white text-transparent'
                      )}
                    >
                      <Check size={14} strokeWidth={3} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'block break-words text-sm',
                          isChecked ? 'font-bold text-ink-body' : 'font-medium text-ink-muted'
                        )}
                      >
                        {guest.name}
                      </span>
                      {guest.dietaryRestrictions && (
                        <span className="mt-0.5 block break-words text-xs text-ink-muted">
                          {guest.dietaryRestrictions}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {addError && (
            <p
              role="alert"
              className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
            >
              {addError}
            </p>
          )}

          <button
            type="button"
            disabled={selectedGuests.length === 0 || submitting}
            onClick={() => void handleConfirm()}
            data-testid="hosting-past-guests-confirm"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-50"
          >
            <UserPlus size={16} aria-hidden="true" />
            <span>
              {selectedGuests.length === 1
                ? t('hostingHost.addSelectedGuestsOne', 'Add 1 guest', locale)
                : tWithVars(
                    'hostingHost.addSelectedGuestsMany',
                    'Add {{count}} guests',
                    {
                      count: selectedGuests.length,
                    },
                    locale
                  )}
            </span>
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          <h3 className="font-heading text-lg font-extrabold leading-tight text-ink-body">
            {t('hostingHost.pastHostingHeading', 'Past hosting', locale)}
          </h3>

          <div className="relative">
            <Search
              size={16}
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-icon-affordance"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t('hostingHost.searchPastHosting', 'Search past hosting', locale)}
              aria-label={t('hostingHost.searchPastHosting', 'Search past hosting', locale)}
              data-testid="hosting-past-guests-search"
              className="min-h-12 w-full rounded-2xl border border-chrome-line bg-white pl-10 pr-3.5 text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none focus:ring-2 focus:ring-terracotta/30"
            />
          </div>

          {loading ? (
            <div className="py-6 text-center text-sm font-medium text-ink-muted">
              {t('common.loading', 'Loading…', locale)}
            </div>
          ) : loadError ? (
            <div className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4">
              <p role="alert" className="text-sm font-medium text-hearth-ink">
                {loadError}
              </p>
              <button
                type="button"
                onClick={() => setReloadSeq((n) => n + 1)}
                className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white"
              >
                {t('hostingHost.tryAgain', 'Try again', locale)}
              </button>
            </div>
          ) : occasions.length === 0 ? (
            <div
              data-testid="hosting-past-guests-empty"
              className="rounded-2xl border border-chrome-line bg-white p-4 text-sm font-medium text-ink-muted"
            >
              {searchQuery.trim()
                ? t('hostingHost.noMatchingPastHosting', 'No matching past hosting', locale)
                : t('hostingHost.noPastHosting', 'No past hosting yet', locale)}
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {occasions.map((occasion) => {
                  const formattedDate = formatPastHostingDate(occasion.supperDate, locale);
                  const guestCount = occasion.guestCount ?? occasion.guests?.length ?? 0;
                  const metaLine =
                    guestCount === 1
                      ? tWithVars(
                          'hostingHost.pastGuestCountOne',
                          '{{date}} · 1 guest',
                          {
                            date: formattedDate,
                          },
                          locale
                        )
                      : tWithVars(
                          'hostingHost.pastGuestCountMany',
                          '{{date}} · {{count}} guests',
                          {
                            date: formattedDate,
                            count: guestCount,
                          },
                          locale
                        );
                  return (
                    <button
                      key={String(occasion.occasionId)}
                      type="button"
                      onClick={() => handleOpenOccasion(occasion)}
                      data-testid={`past-hosting-row-${occasion.occasionId}`}
                      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-chrome-line bg-white px-3.5 py-3 text-left transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-heading text-sm font-extrabold text-ink-body">
                          {displayHostingTitle(occasion.title, locale)}
                        </p>
                        <p className="mt-0.5 text-xs font-medium text-ink-muted">{metaLine}</p>
                      </div>
                      <ChevronRight
                        size={18}
                        aria-hidden="true"
                        className="shrink-0 text-icon-affordance"
                      />
                    </button>
                  );
                })}
              </div>
              <p className="text-xs font-medium text-ink-muted">
                {t(
                  'hostingHost.pastGuestsTapHint',
                  'Tap a row to open · cancelled included',
                  locale
                )}
              </p>
            </>
          )}
        </div>
      )}
    </PivotSheetShell>
  );
}
