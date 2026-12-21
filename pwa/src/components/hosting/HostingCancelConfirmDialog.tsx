'use client';

import { useEffect, useId, useState } from 'react';
import { X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import {
  cancelHostingOccasion,
  displayHostingTitle,
  getHostingConflictDetails,
  type CancelHostingOccasionDto_dishDisposition,
  type HostingOverviewDto,
} from '@/lib/api/hosting';
import { civilDate } from '@/lib/deployment-calendar';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { planDishes, type SupperDish, emptyPlan } from '@/lib/planner/supperPlan';
import { t, tWithVars } from '@/locales';
import { useWeekStore } from '@/store/weekStore';

export interface HostingCancelConfirmDialogProps {
  isOpen: boolean;
  overview: HostingOverviewDto;
  dishes?: SupperDish[];
  onClose: () => void;
  onCancelled: () => Promise<void> | void;
  onConflictRefresh?: () => Promise<void> | void;
}

export function HostingCancelConfirmDialog({
  isOpen,
  overview,
  dishes,
  onClose,
  onCancelled,
  onConflictRefresh,
}: HostingCancelConfirmDialogProps) {
  const { locale } = useLocale();
  const titleId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastDisposition, setLastDisposition] = useState<
    CancelHostingOccasionDto_dishDisposition | undefined
  >(undefined);
  const { panelRef, onKeyDown } = useDialogFocus(() => {
    if (!submitting) onClose();
  });

  useEffect(() => {
    if (!isOpen) return;
    const onDocKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onDocKeyDown);
    return () => document.removeEventListener('keydown', onDocKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const occasionId = String(overview.id ?? '');
  const isChosen = overview.status === 'chosen';
  const occasionTitle = displayHostingTitle(overview.title, locale);
  const chosenDish = isChosen
    ? ((overview.shortlist ?? []).find(
        (item) => String(item.recipeId) === String(overview.chosenRecipeId)
      ) ??
      (overview.shortlist ?? [])[0] ??
      null)
    : null;
  const targetDate = civilDate(overview.supperDate);
  const effectiveDishes = (() => {
    if (dishes) return dishes;
    if (!isChosen || !targetDate) return undefined;
    const state = useWeekStore.getState();
    const candidates = [...(state.schedule ?? []), ...(state.pinnedCurrentWeek?.days ?? [])];
    const matchingDay = candidates.find((day) => civilDate(day.date) === targetDate);
    return matchingDay ? planDishes(matchingDay.plan ?? emptyPlan()) : undefined;
  })();
  const totalDishes = effectiveDishes?.length ?? (chosenDish ? 1 : 0);
  const extraDishes = Math.max(0, totalDishes - 1);
  const previewHeadlineTitle = chosenDish?.title ?? effectiveDishes?.[0]?.recipe?.name ?? null;
  const previewHeadlineImage = chosenDish?.heroUrl ?? effectiveDishes?.[0]?.recipe?.image ?? null;
  const previewSummaryTitle =
    previewHeadlineTitle && extraDishes > 0
      ? tWithVars(
          extraDishes === 1 ? 'planner.mealWithOneDish' : 'planner.mealWithOtherDishes',
          extraDishes === 1 ? '{{name}} + 1 dish' : '{{name}} + {{count}} dishes',
          { name: previewHeadlineTitle, count: extraDishes },
          locale
        )
      : previewHeadlineTitle;
  const keepLabel =
    totalDishes > 1
      ? tWithVars(
          'hostingHost.cancelKeepMeal',
          'Cancel hosting, keep meal ({{count}} dishes)',
          {
            count: totalDishes,
          },
          locale
        )
      : t('hostingHost.cancelKeepDish', 'Cancel hosting, keep dish', locale);

  const submitCancel = async (disposition?: CancelHostingOccasionDto_dishDisposition) => {
    if (submitting || !occasionId) return;
    setLastDisposition(disposition);
    setSubmitting(true);
    setError(null);
    try {
      await cancelHostingOccasion(occasionId, {
        expectedStatus: isChosen ? 'chosen' : 'open',
        ...(disposition ? { dishDisposition: disposition } : {}),
      });
      await syncHostingWeek([overview.supperDate], occasionId);
      await onCancelled();
    } catch (err) {
      const conflict = getHostingConflictDetails(err);
      if (conflict.statusCode === 409) {
        await onConflictRefresh?.();
        setError(
          t(
            'hostingHost.cancelConflict',
            'This occasion already changed. Refreshing your view.',
            locale
          )
        );
      } else {
        setError(t('hostingHost.cancelError', 'Could not cancel hosting. Try again.', locale));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
      data-testid="hosting-cancel-backdrop"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        ref={panelRef as React.RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        data-testid="hosting-cancel-dialog"
        className="w-full max-w-md rounded-3xl border border-chrome-line bg-cream p-6 shadow-modal"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            {isChosen && (
              <p className="text-xs font-extrabold uppercase tracking-wider text-garden-ink">
                {t('discovery.menuIsIn', "Menu's in!", locale)}
              </p>
            )}
            <h3
              id={titleId}
              className="mt-1 break-words font-heading text-xl font-extrabold text-ink-body"
            >
              {tWithVars(
                'hostingHost.cancelConfirmTitle',
                'Cancel {{title}}?',
                {
                  title: occasionTitle,
                },
                locale
              )}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            data-testid="hosting-cancel-close"
            aria-label={t('hostingHost.closeDialog', 'Close', locale)}
            className="flex h-12 w-12 min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full text-icon-affordance transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {isChosen && previewSummaryTitle ? (
            <div className="flex items-center gap-3 rounded-2xl border border-chrome-line bg-white p-3.5">
              <RecipeThumb image={previewHeadlineImage} size="sm" />
              <p className="min-w-0 flex-1 break-words font-heading text-sm font-extrabold text-ink-body">
                {previewSummaryTitle}
              </p>
            </div>
          ) : (
            <p className="text-sm font-medium text-ink-muted">
              {t(
                'hostingHost.cancelOpenBody',
                'Your household recipes and weekly votes stay safe.',
                locale
              )}
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="space-y-2 rounded-2xl border border-hearth-line bg-terracotta-50 p-3"
            >
              <p className="text-xs font-semibold text-hearth-ink">{error}</p>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitCancel(lastDisposition)}
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-hearth-fill px-3.5 text-xs font-bold text-white"
              >
                {t('hostingHost.tryAgain', 'Try again', locale)}
              </button>
            </div>
          )}

          {isChosen ? (
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitCancel('keep')}
                data-testid="hosting-cancel-keep-dish"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl border border-chrome-line bg-white px-4 py-3 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {keepLabel}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitCancel('clear')}
                data-testid="hosting-cancel-clear-day"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {t('hostingHost.cancelClearDay', 'Cancel & clear day', locale)}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitCancel()}
              data-testid="hosting-cancel-confirm"
              className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              {t('hostingHost.cancelHosting', 'Cancel hosting', locale)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
