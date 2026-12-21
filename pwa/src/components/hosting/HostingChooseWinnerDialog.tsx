'use client';

import { useEffect, useId, useState } from 'react';
import { Check, PartyPopper } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import {
  chooseHostingWinner,
  displayHostingTitle,
  formatHostingShortDate,
  getHostingConflictDetails,
  type HostingOverviewDto,
} from '@/lib/api/hosting';
import { civilDate } from '@/lib/deployment-calendar';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t, tWithVars, type Locale } from '@/locales';

export interface HostingChooseWinnerDialogProps {
  isOpen: boolean;
  overview: HostingOverviewDto;
  dish: { recipeId: string; title: string; heroUrl?: string | null } | null;
  onClose: () => void;
  onSuccess: (overview: HostingOverviewDto) => void;
  onConflictRefresh?: () => Promise<void> | void;
}

function formatHostingWeekday(dateValue: unknown, locale: Locale): string {
  const iso = civilDate(dateValue);
  if (!iso) return '';
  const dt = new Date(`${iso}T12:00:00Z`);
  const localeTag = locale === 'fr' ? 'fr-CA' : 'en-CA';
  return new Intl.DateTimeFormat(localeTag, { weekday: 'long', timeZone: 'UTC' }).format(dt);
}

export function HostingChooseWinnerDialog({
  isOpen,
  overview,
  dish,
  onClose,
  onSuccess,
  onConflictRefresh,
}: HostingChooseWinnerDialogProps) {
  const { locale } = useLocale();
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosenOverview, setChosenOverview] = useState<HostingOverviewDto | null>(null);
  const { panelRef, onKeyDown } = useDialogFocus(() => {
    if (submitting) return;
    if (chosenOverview) {
      onSuccess(chosenOverview);
    } else {
      onClose();
    }
  });

  useEffect(() => {
    if (!isOpen) return;
    const onDocKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.stopPropagation();
        if (chosenOverview) {
          onSuccess(chosenOverview);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onDocKeyDown);
    return () => document.removeEventListener('keydown', onDocKeyDown);
  }, [isOpen, submitting, chosenOverview, onClose, onSuccess]);

  if (!isOpen || !dish) return null;

  const occasionId = String(overview.id ?? '');
  const occasionTitle = displayHostingTitle(overview.title, locale);
  const includedParticipants = (overview.participants ?? []).filter((p) => p.included !== false);
  const notVotedCount = includedParticipants.filter((p) => p.status !== 'voted').length;

  const handleConfirm = async () => {
    if (submitting || !occasionId) return;
    setSubmitting(true);
    setError(null);
    try {
      const updated = await chooseHostingWinner(occasionId, {
        recipeId: dish.recipeId,
        expectedStatus: 'open',
      });
      await syncHostingWeek([overview.supperDate, updated.supperDate], occasionId);
      setChosenOverview(updated);
    } catch (err) {
      const conflict = getHostingConflictDetails(err);
      if (conflict.statusCode === 409) {
        await onConflictRefresh?.();
        const title = conflict.occasionTitle ?? occasionTitle;
        if (conflict.currentStatus === 'cancelled') {
          setError(
            tWithVars(
              'hostingHost.chooseConflictCancelled',
              '{{title}} was already cancelled.',
              {
                title,
              },
              locale
            )
          );
        } else if (conflict.currentStatus === 'chosen') {
          setError(
            tWithVars(
              'hostingHost.chooseConflictChosen',
              'A menu was already chosen for {{title}}.',
              {
                title,
              },
              locale
            )
          );
        } else {
          setError(
            t(
              'hostingHost.chooseConflictGeneric',
              'This occasion changed. Review the latest details.',
              locale
            )
          );
        }
      } else {
        setError(t('hostingHost.chooseWinnerError', 'Could not set the menu. Try again.', locale));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const activeOverview = chosenOverview ?? overview;
  const portions = activeOverview.portions ?? activeOverview.headcount ?? 1;
  const formattedDate = formatHostingShortDate(
    activeOverview.supperDate ?? overview.supperDate,
    locale
  );
  const weekday = formatHostingWeekday(activeOverview.supperDate ?? overview.supperDate, locale);

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      data-testid="hosting-choose-backdrop"
      onClick={() => {
        if (submitting) return;
        if (chosenOverview) {
          onSuccess(chosenOverview);
        } else {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef as React.RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        data-testid="hosting-choose-dialog"
        className="w-full max-w-md rounded-3xl border border-chrome-line bg-cream p-6 shadow-modal"
      >
        {chosenOverview ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-garden-ink">
              <PartyPopper size={20} aria-hidden="true" />
              <p className="text-xs font-extrabold uppercase tracking-wider">
                {t('discovery.menuIsIn', "Menu's in!", locale)}
              </p>
            </div>

            <h3 id={titleId} className="font-heading text-xl font-extrabold text-ink-body">
              {occasionTitle}
            </h3>

            <div className="flex items-center gap-3 rounded-2xl border border-garden-line bg-white p-3.5">
              <RecipeThumb image={dish.heroUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="break-words font-heading text-base font-extrabold text-ink-body">
                  {dish.title}
                </p>
                <p className="mt-0.5 text-xs font-medium text-ink-muted">
                  {formattedDate} ·{' '}
                  {portions === 1
                    ? t('hostingHost.portionsOne', '1 portion', locale)
                    : tWithVars(
                        'hostingHost.portionsMany',
                        '{{count}} portions',
                        {
                          count: portions,
                        },
                        locale
                      )}
                </p>
              </div>
            </div>

            <p className="text-xs font-medium leading-relaxed text-ink-muted">
              {tWithVars(
                'hostingHost.menuIsInHint',
                'Adding sides or dessert? Plan any recipe for {{day}} from Recipes.',
                { day: weekday },
                locale
              )}
            </p>

            <button
              type="button"
              onClick={() => onSuccess(chosenOverview)}
              data-testid="hosting-choose-done"
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-garden-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-garden-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <Check size={16} aria-hidden="true" />
              <span>{t('hostingHost.done', 'Done', locale)}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-xs font-bold text-ink-muted">
              {occasionTitle} · {formattedDate}
            </p>
            <h3 id={titleId} className="font-heading text-xl font-extrabold text-ink-body">
              {t('hostingHost.setMenuHeading', 'Set the menu?', locale)}
            </h3>

            <div className="flex items-center gap-3 rounded-2xl border border-chrome-line bg-white p-3.5">
              <RecipeThumb image={dish.heroUrl} size="sm" />
              <p className="min-w-0 flex-1 break-words font-heading text-base font-extrabold text-ink-body">
                {dish.title}
              </p>
            </div>

            {notVotedCount > 0 && (
              <p className="text-xs font-semibold text-sunlight-ink">
                {notVotedCount === 1
                  ? t('hostingHost.chooseNotVotedOne', "1 hasn't voted yet", locale)
                  : tWithVars(
                      'hostingHost.chooseNotVotedMany',
                      "{{count}} haven't voted yet",
                      {
                        count: notVotedCount,
                      },
                      locale
                    )}
              </p>
            )}

            <p className="text-xs font-medium text-ink-muted">
              {t(
                'hostingHost.votingClosesGuestsSee',
                'Voting closes; guests will see the menu.',
                locale
              )}
            </p>

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
              >
                {error}
              </p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirm()}
                data-testid="hosting-choose-confirm"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-garden-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-garden-fill-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {t('hostingHost.setMenuAction', 'Set the menu', locale)}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                data-testid="hosting-choose-cancel"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl border border-chrome-line bg-white px-4 py-3 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {t('hostingHost.notYet', 'Not yet', locale)}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
