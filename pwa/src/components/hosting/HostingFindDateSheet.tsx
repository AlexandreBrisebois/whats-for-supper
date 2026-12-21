'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { formatMealDishLine } from '@/components/recipes/addOrReplace';
import { HostingFullScreenShell } from './HostingFullScreenShell';
import type { ScheduleDayDto } from '@/lib/api/generated/models';
import {
  displayHostingTitle,
  formatHostingShortDate,
  getHostingConflictDetails,
  getHostingErrorMessage,
  moveHostingDate,
  type HostingDisplacedAction,
  type MoveHostingDateResult,
} from '@/lib/api/hosting';
import { getSchedule } from '@/lib/api/planner';
import { civilDate, readCalendar } from '@/lib/deployment-calendar';
import {
  formatShortSupperPlanDate,
  formatSupperPlanDate,
  nonCookingLabel,
  nonCookingNote,
} from '@/lib/planner/nonCooking';
import { planDishes, resolveDayPlan, type SupperPlan } from '@/lib/planner/supperPlan';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { cn } from '@/lib/utils';
import { t, tWithVars, type Locale } from '@/locales';
import { useWeekStore } from '@/store/weekStore';

export type HostingDisplacedChoice = HostingDisplacedAction;

export interface HostingFindDateSheetProps {
  isOpen: boolean;
  occasionId: string;
  occasionTitle?: string | null;
  currentDate: string;
  weekOffset?: number;
  referenceWeekStartDate?: string | null;
  initialTargetDate?: string | null;
  onClose: () => void;
  onMoved: (result: MoveHostingDateResult) => Promise<void> | void;
}

type DayEntry = {
  date: string;
  plan: SupperPlan;
  status: number;
  removalToken: string | null;
  isCookedOrPrepared: boolean;
  partlyPrepared: boolean;
};

function useIsGridViewport(): boolean {
  const readMatches = () => {
    if (typeof window === 'undefined') return true;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia('(min-width: 375px)').matches;
    }
    return window.innerWidth >= 375;
  };

  const [isGrid, setIsGrid] = useState(readMatches);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = () => setIsGrid(readMatches());
    sync();

    let mql: MediaQueryList | null = null;
    if (typeof window.matchMedia === 'function') {
      mql = window.matchMedia('(min-width: 375px)');
      mql.addEventListener('change', sync);
    }
    window.addEventListener('resize', sync);
    return () => {
      mql?.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  return isGrid;
}

function monthKeyOf(dateStr: string): string {
  return dateStr.slice(0, 7);
}

function shiftMonthKey(monthKey: string, delta: number): string {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthGridCells(monthKey: string): Array<{ date: string; inMonth: boolean }> {
  const [year, month] = monthKey.split('-').map(Number);
  const first = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, 1));
  const leading = (first.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year ?? 2026, month ?? 1, 0)).getUTCDate();
  const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;
  const startMs = first.getTime() - leading * 86400000;
  return Array.from({ length: totalCells }, (_, i) => {
    const dt = new Date(startMs + i * 86400000);
    const iso = dt.toISOString().slice(0, 10);
    return {
      date: iso,
      inMonth: iso.startsWith(monthKey),
    };
  });
}

function formatMonthHeading(monthKey: string, locale: Locale): string {
  const [year, month] = monthKey.split('-').map(Number);
  const dt = new Date(Date.UTC(year ?? 2026, (month ?? 1) - 1, 15));
  const localeTag = locale === 'fr' ? 'fr-CA' : 'en-CA';
  return new Intl.DateTimeFormat(localeTag, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function weekdayHeaders(locale: Locale): string[] {
  const localeTag = locale === 'fr' ? 'fr-CA' : 'en-CA';
  const monday = Date.UTC(2026, 0, 5);
  return Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(localeTag, { weekday: 'narrow', timeZone: 'UTC' }).format(
      new Date(monday + i * 86400000)
    )
  );
}

function weekOffsetForCivilDate(dateStr: string, referenceMonday: string): number {
  const diffMs = Date.parse(`${dateStr}T00:00:00Z`) - Date.parse(`${referenceMonday}T00:00:00Z`);
  return Math.floor(diffMs / (7 * 86400000));
}

function toDayEntry(day: ScheduleDayDto): DayEntry | null {
  const iso = civilDate(day.date);
  if (!iso) return null;
  const plan = resolveDayPlan(day);
  const status = day.status ?? 0;
  const dishes = planDishes(plan);
  const hasPrepared = Boolean(dishes?.some((dish) => dish.preparation != null));
  return {
    date: iso,
    plan,
    status,
    removalToken: day.removalToken ?? null,
    isCookedOrPrepared: status === 2 || hasPrepared,
    partlyPrepared: status !== 2 && hasPrepared,
  };
}

function describeDaySupper(entry: DayEntry, locale: Locale): string {
  const { plan } = entry;
  if (plan.kind === 'hosting') {
    return tWithVars(
      'hostingHost.findNewDateOtherHosting',
      '{{title}} · Another hosting',
      {
        title: displayHostingTitle(plan.title, locale),
      },
      locale
    );
  }
  if (plan.kind === 'notCooking' || plan.kind === 'mystery') {
    return [nonCookingLabel(plan, locale), nonCookingNote(plan)].filter(Boolean).join(' · ');
  }
  if (plan.kind === 'meal') {
    return formatMealDishLine(plan) || t('recipes.emptySupper', 'No supper planned', locale);
  }
  return t('recipes.emptySupper', 'No supper planned', locale);
}

export function HostingFindDateSheet({
  isOpen,
  occasionId,
  occasionTitle,
  currentDate,
  weekOffset = 0,
  referenceWeekStartDate: propReference,
  initialTargetDate = null,
  onClose,
  onMoved,
}: HostingFindDateSheetProps) {
  const { locale } = useLocale();
  const isGrid = useIsGridViewport();
  const storeState = useWeekStore.getState();
  const initialToday = storeState.calendar?.today ?? currentDate;
  const initialRefMonday =
    propReference ?? storeState.calendar?.referenceWeekStartDate ?? initialToday;

  const anchorDate = civilDate(initialTargetDate) ?? civilDate(currentDate) ?? initialToday;
  const [referenceMonday, setReferenceMonday] = useState<string>(initialRefMonday);
  const [today, setToday] = useState<string>(initialToday);
  const [viewMonth, setViewMonth] = useState<string>(() => monthKeyOf(anchorDate));
  const [viewWeekOffset, setViewWeekOffset] = useState<number>(() =>
    initialTargetDate ? weekOffsetForCivilDate(anchorDate, initialRefMonday) : weekOffset
  );

  const [daysByDate, setDaysByDate] = useState<Record<string, DayEntry>>(() => {
    const initial: Record<string, DayEntry> = {};
    for (const day of storeState.schedule ?? []) {
      const entry = toDayEntry(day);
      if (entry) initial[entry.date] = entry;
    }
    return initial;
  });

  const [settledLoadKey, setSettledLoadKey] = useState<string>('');
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [reloadSeq, setReloadSeq] = useState(0);

  const [selectedDate, setSelectedDate] = useState<string | null>(() => {
    const pre = civilDate(initialTargetDate);
    return pre && pre !== currentDate ? pre : null;
  });
  const [displacedAction, setDisplacedAction] = useState<HostingDisplacedChoice | null>(null);
  const [cookedDisposition, setCookedDisposition] = useState<'reset' | 'preserve' | null>(null);
  const [sourceCookedDisposition, setSourceCookedDisposition] = useState<
    'reset' | 'preserve' | null
  >(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const visibleOffsets = useMemo(() => {
    const offsets = new Set<number>();
    const currentIso = civilDate(currentDate);
    if (currentIso) {
      offsets.add(weekOffsetForCivilDate(currentIso, referenceMonday));
    }
    if (!isGrid) {
      offsets.add(viewWeekOffset);
      return [...offsets];
    }
    const cells = monthGridCells(viewMonth);
    for (const cell of cells) {
      offsets.add(weekOffsetForCivilDate(cell.date, referenceMonday));
    }
    return [...offsets];
  }, [currentDate, isGrid, viewMonth, viewWeekOffset, referenceMonday]);

  const expectedLoadKey = isOpen
    ? `${visibleOffsets.join(',')}:${referenceMonday}:${reloadSeq}`
    : '';
  const loadingSchedule = Boolean(isOpen && settledLoadKey !== expectedLoadKey);

  const applyScheduleResults = useCallback(
    (results: Array<Awaited<ReturnType<typeof getSchedule>>>) => {
      const nextEntries: Record<string, DayEntry> = {};
      let resolvedToday: string | null = null;
      let resolvedRef: string | null = null;
      for (const res of results) {
        const cal = readCalendar(res?.calendar);
        if (cal) {
          resolvedToday = cal.today;
          resolvedRef = cal.referenceWeekStartDate;
        }
        for (const day of res?.days ?? []) {
          const entry = toDayEntry(day);
          if (entry) nextEntries[entry.date] = entry;
        }
      }
      if (resolvedToday) setToday(resolvedToday);
      if (resolvedRef && resolvedRef !== referenceMonday) setReferenceMonday(resolvedRef);
      if (Object.keys(nextEntries).length > 0) {
        setDaysByDate((prev) => ({ ...prev, ...nextEntries }));
      }
    },
    [referenceMonday]
  );

  const loadWeeks = useCallback(
    async (offsets: number[]) => {
      setScheduleError(null);
      try {
        const results = await Promise.all(
          offsets.map((offset) => getSchedule(offset, referenceMonday))
        );
        applyScheduleResults(results);
      } catch {
        setScheduleError(
          t(
            'hostingHost.findNewDateScheduleLoadError',
            'Could not load schedule availability.',
            locale
          )
        );
      }
    },
    [applyScheduleResults, referenceMonday, locale]
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const key = expectedLoadKey;
    void Promise.all(visibleOffsets.map((offset) => getSchedule(offset, referenceMonday)))
      .then((results) => {
        if (!active) return;
        applyScheduleResults(results);
        setScheduleError(null);
        setSettledLoadKey(key);
      })
      .catch(() => {
        if (!active) return;
        setScheduleError(
          t(
            'hostingHost.findNewDateScheduleLoadError',
            'Could not load schedule availability.',
            locale
          )
        );
        setSettledLoadKey(key);
      });
    return () => {
      active = false;
    };
  }, [isOpen, visibleOffsets, referenceMonday, expectedLoadKey, applyScheduleResults, locale]);

  if (!isOpen) return null;

  const title = displayHostingTitle(occasionTitle, locale);
  const currentShort = formatHostingShortDate(currentDate, locale);
  const eyebrow = currentShort ? `${title} · ${currentShort}` : title;

  const currentEntry = currentDate ? daysByDate[currentDate] : undefined;
  const needsSourceCookedChoice = Boolean(currentEntry?.isCookedOrPrepared);

  const selectedEntry = selectedDate ? daysByDate[selectedDate] : undefined;
  const selectedPlan = selectedEntry?.plan ?? { kind: 'empty' as const };
  const isOccupiedMeal = selectedPlan.kind === 'meal';
  const isOccupiedNonCooking =
    selectedPlan.kind === 'notCooking' || selectedPlan.kind === 'mystery';
  const needsDisplacedChoice = isOccupiedMeal || isOccupiedNonCooking;
  const effectiveDisplacedAction: HostingDisplacedChoice | null = isOccupiedNonCooking
    ? 'drop'
    : displacedAction;
  const needsCookedChoice =
    isOccupiedMeal &&
    Boolean(selectedEntry?.isCookedOrPrepared) &&
    effectiveDisplacedAction === 'next_week';

  const canConfirm = Boolean(
    selectedDate &&
    selectedDate !== currentDate &&
    selectedDate >= today &&
    selectedPlan.kind !== 'hosting' &&
    (!needsSourceCookedChoice || sourceCookedDisposition !== null) &&
    (!needsDisplacedChoice ||
      (effectiveDisplacedAction !== null && (!needsCookedChoice || cookedDisposition !== null)))
  );

  const handleSelectDate = (date: string, entry?: DayEntry) => {
    if (submitting) return;
    if (date < today || date === currentDate) return;
    if (entry?.plan.kind === 'hosting' && entry.plan.occasionId !== occasionId) return;
    setSelectedDate(date);
    setSubmitError(null);
    setCookedDisposition(null);
    const plan = entry?.plan;
    if (plan?.kind === 'notCooking' || plan?.kind === 'mystery') {
      setDisplacedAction('drop');
    } else {
      setDisplacedAction(null);
    }
  };

  const handleSubmit = async () => {
    if (!selectedDate || !canConfirm || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const displaced =
        needsDisplacedChoice && effectiveDisplacedAction
          ? {
              action: effectiveDisplacedAction,
              ...(selectedEntry?.removalToken
                ? { expectedPlanToken: selectedEntry.removalToken }
                : {}),
              ...(needsCookedChoice && cookedDisposition ? { cookedDisposition } : {}),
            }
          : undefined;
      const result = await moveHostingDate(
        occasionId,
        {
          date: selectedDate,
          ...(needsSourceCookedChoice && sourceCookedDisposition
            ? { cookedDisposition: sourceCookedDisposition }
            : {}),
          ...(displaced ? { displaced } : {}),
        },
        referenceMonday
      );
      await syncHostingWeek(
        [currentDate, selectedDate, result.overview.supperDate, result.displacedDestinationDate],
        occasionId
      );
      await onMoved(result);
    } catch (error) {
      const conflict = getHostingConflictDetails(error);
      if (conflict.statusCode === 409 && conflict.code === 'TARGET_DATE_OCCUPIED') {
        const targetOffset = weekOffsetForCivilDate(selectedDate, referenceMonday);
        await loadWeeks([targetOffset]);
        setDisplacedAction(null);
        setCookedDisposition(null);
        setSubmitError(
          tWithVars(
            'hostingHost.findNewDateConflictOccupied',
            '{{date}} already has a supper plan. Choose what happens to it first.',
            { date: formatHostingShortDate(selectedDate, locale) },
            locale
          )
        );
      } else if (conflict.statusCode === 409 && conflict.code === 'TARGET_DATE_HAS_OCCASION') {
        const targetOffset = weekOffsetForCivilDate(selectedDate, referenceMonday);
        await loadWeeks([targetOffset]);
        setSelectedDate(null);
        setDisplacedAction(null);
        setCookedDisposition(null);
        setSubmitError(
          tWithVars(
            'hostingHost.findNewDateConflictOccasion',
            'There is already a hosting occasion on {{date}}.',
            { date: formatHostingShortDate(selectedDate, locale) },
            locale
          )
        );
      } else {
        setSubmitError(
          getHostingErrorMessage(error) ??
            t('hostingHost.findNewDateError', 'Could not move this occasion. Try again.', locale)
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const gridCells = isGrid ? monthGridCells(viewMonth) : [];
  const todayMonth = monthKeyOf(today);
  const canGoPrevMonth = viewMonth > todayMonth;

  const weekStart = new Date(
    Date.parse(`${referenceMonday}T00:00:00Z`) + viewWeekOffset * 7 * 86400000
  );
  const weekEnd = new Date(weekStart.getTime() + 6 * 86400000);
  const weekRange = Number.isFinite(weekStart.getTime())
    ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-CA' : 'en-CA', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).formatRange(weekStart, weekEnd)
    : '';
  const weekDates = Array.from({ length: 7 }, (_, i) =>
    new Date(weekStart.getTime() + i * 86400000).toISOString().slice(0, 10)
  );

  const stepperClass =
    'inline-flex h-12 w-12 min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body transition-colors hover:bg-ochre-50 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body';

  return (
    <HostingFullScreenShell
      title={eyebrow}
      onClose={onClose}
      pending={submitting}
      panelTestId="hosting-find-date-sheet"
      headerTestId="hosting-find-date-header"
      closeTestId="hosting-find-date-close"
      footerTestId="hosting-find-date-footer"
      zIndexClass="z-[90]"
      footer={
        <div className="space-y-2">
          {selectedDate && (
            <button
              type="button"
              disabled={!canConfirm || submitting}
              onClick={() => void handleSubmit()}
              data-testid="hosting-find-date-confirm"
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <CalendarCheck size={16} aria-hidden="true" />
              <span>
                {submitting
                  ? t('hostingHost.findNewDateMoving', 'Moving…', locale)
                  : tWithVars(
                      'hostingHost.findNewDateMoveTo',
                      'Move to {{date}}',
                      {
                        date: formatHostingShortDate(selectedDate, locale),
                      },
                      locale
                    )}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            data-testid="hosting-find-date-cancel"
            className="flex min-h-12 w-full items-center justify-center rounded-2xl border border-chrome-line bg-white px-4 py-3 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            {currentShort
              ? tWithVars(
                  'hostingHost.findNewDateKeepCurrent',
                  'Keep {{date}}',
                  {
                    date: currentShort,
                  },
                  locale
                )
              : t('hostingHost.cancel', 'Cancel', locale)}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-heading text-xl font-extrabold leading-tight text-ink-body">
            {t('hostingHost.findNewDate', 'Find a new date', locale)}
          </h3>

          {isGrid && (
            <div className="flex items-center gap-1.5">
              <span
                data-testid="hosting-find-date-month-label"
                className="mr-1 text-sm font-bold text-ink-body"
              >
                {formatMonthHeading(viewMonth, locale)}
              </span>
              <button
                type="button"
                disabled={!canGoPrevMonth || submitting}
                onClick={() => setViewMonth((prev) => shiftMonthKey(prev, -1))}
                aria-label={t('hostingHost.findNewDatePrevMonth', 'Previous month', locale)}
                data-testid="hosting-find-date-prev-month"
                className={stepperClass}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setViewMonth((prev) => shiftMonthKey(prev, 1))}
                aria-label={t('hostingHost.findNewDateNextMonth', 'Next month', locale)}
                data-testid="hosting-find-date-next-month"
                className={stepperClass}
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {scheduleError && (
          <div
            role="alert"
            className="space-y-2 rounded-2xl border border-hearth-line bg-terracotta-50 p-3"
          >
            <p className="text-xs font-semibold text-hearth-ink">{scheduleError}</p>
            <button
              type="button"
              onClick={() => setReloadSeq((s) => s + 1)}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-hearth-fill px-3.5 text-xs font-bold text-white"
            >
              {t('hostingHost.tryAgain', 'Try again', locale)}
            </button>
          </div>
        )}

        {isGrid ? (
          <div data-testid="hosting-find-date-grid" className="space-y-3">
            <div className="grid min-w-0 grid-cols-7 gap-1 text-center">
              {weekdayHeaders(locale).map((label, idx) => (
                <span key={idx} className="text-xs font-bold text-ink-muted">
                  {label}
                </span>
              ))}
            </div>
            <div className="grid min-w-0 grid-cols-7 gap-1" aria-busy={loadingSchedule}>
              {gridCells.map(({ date, inMonth }) => {
                const entry = daysByDate[date];
                const planKind = entry?.plan.kind ?? 'empty';
                const isPast = date < today;
                const isCurrent = date === currentDate;
                const isOtherHosting =
                  entry?.plan.kind === 'hosting' && entry.plan.occasionId !== occasionId;
                const isDisabled = isPast || isCurrent || isOtherHosting || !inMonth;
                const isSelected = selectedDate === date;
                const dayNumber = Number(date.slice(8, 10));

                return (
                  <button
                    key={date}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => handleSelectDate(date, entry)}
                    data-testid={`hosting-find-date-day-${date}`}
                    data-plan-kind={planKind}
                    aria-pressed={isSelected}
                    aria-label={formatSupperPlanDate(date, locale)}
                    className={cn(
                      'flex h-12 min-h-[48px] w-full items-center justify-center rounded-full border text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      !inMonth && 'opacity-30 border-transparent bg-transparent text-ink-muted',
                      inMonth &&
                        isSelected &&
                        'border-garden-fill bg-garden-fill text-white shadow-sm',
                      inMonth &&
                        !isSelected &&
                        isCurrent &&
                        'border-dashed border-chrome-line bg-white text-ink-body',
                      inMonth &&
                        !isSelected &&
                        !isCurrent &&
                        isPast &&
                        'cursor-not-allowed border-transparent bg-transparent font-medium text-ink-muted opacity-50',
                      inMonth &&
                        !isSelected &&
                        !isCurrent &&
                        !isPast &&
                        planKind === 'hosting' &&
                        'cursor-not-allowed border-garden-line bg-sage-50 text-garden-ink',
                      inMonth &&
                        !isSelected &&
                        !isCurrent &&
                        !isPast &&
                        planKind === 'meal' &&
                        'border-hearth-line bg-terracotta-50 text-hearth-ink hover:bg-terracotta-100',
                      inMonth &&
                        !isSelected &&
                        !isCurrent &&
                        !isPast &&
                        (planKind === 'notCooking' || planKind === 'mystery') &&
                        'border-sunlight-line bg-ochre-50 text-sunlight-ink hover:bg-ochre-100',
                      inMonth &&
                        !isSelected &&
                        !isCurrent &&
                        !isPast &&
                        planKind === 'empty' &&
                        'border-chrome-line bg-white text-ink-body hover:bg-sage-50'
                    )}
                  >
                    {dayNumber}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1 text-xs font-medium text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 rounded-full border border-hearth-line bg-terracotta-50"
                />
                {t('hostingHost.findNewDateLegendMeal', 'Meal', locale)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 rounded-full border border-sunlight-line bg-ochre-50"
                />
                {t('hostingHost.findNewDateLegendNoCook', 'No cooking', locale)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 rounded-full border border-garden-line bg-sage-50"
                />
                {t('hostingHost.findNewDateLegendHosting', 'Hosting', locale)}
              </span>
            </div>
          </div>
        ) : (
          <div data-testid="hosting-find-date-week-list" className="space-y-3">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setViewWeekOffset((w) => w - 1)}
                aria-label={t('planner.previousWeek', 'Previous week', locale)}
                data-testid="hosting-find-date-prev-week"
                className={stepperClass}
              >
                <ChevronLeft size={20} aria-hidden="true" />
              </button>
              <span
                data-testid="hosting-find-date-week-range"
                aria-live="polite"
                className="min-w-0 flex-1 text-center text-sm font-semibold text-ink-body"
              >
                {weekRange}
              </span>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setViewWeekOffset((w) => w + 1)}
                aria-label={t('planner.nextWeek', 'Next week', locale)}
                data-testid="hosting-find-date-next-week"
                className={stepperClass}
              >
                <ChevronRight size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-2" aria-busy={loadingSchedule}>
              {weekDates.map((date) => {
                const entry = daysByDate[date];
                const planKind = entry?.plan.kind ?? 'empty';
                const isPast = date < today;
                const isCurrent = date === currentDate;
                const isOtherHosting =
                  entry?.plan.kind === 'hosting' && entry.plan.occasionId !== occasionId;
                const isDisabled = isPast || isCurrent || isOtherHosting;
                const isSelected = selectedDate === date;
                const summary = isCurrent
                  ? t('hostingHost.findNewDateCurrentDateTag', 'Current date', locale)
                  : entry
                    ? describeDaySupper(entry, locale)
                    : t('recipes.emptySupper', 'No supper planned', locale);

                return (
                  <button
                    key={date}
                    type="button"
                    disabled={isDisabled}
                    onClick={() => handleSelectDate(date, entry)}
                    data-testid={`hosting-find-date-day-${date}`}
                    data-plan-kind={planKind}
                    aria-pressed={isSelected}
                    className={cn(
                      'flex min-h-14 w-full flex-col gap-1 rounded-2xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      isSelected && 'border-garden-fill bg-sage-50',
                      !isSelected &&
                        isDisabled &&
                        'cursor-not-allowed border-chrome-line bg-cream opacity-65',
                      !isSelected &&
                        !isDisabled &&
                        'border-chrome-line bg-white hover:bg-sage-50/40'
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink-body">
                        {formatShortSupperPlanDate(date, locale)}
                      </span>
                      {planKind !== 'empty' && !isCurrent && (
                        <span
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-xs font-semibold',
                            planKind === 'hosting'
                              ? 'border-garden-line bg-sage-50 text-garden-ink'
                              : planKind === 'meal'
                                ? 'border-hearth-line bg-terracotta-50 text-hearth-ink'
                                : 'border-sunlight-line bg-ochre-50 text-sunlight-ink'
                          )}
                        >
                          {planKind === 'hosting'
                            ? t('hostingHost.findNewDateLegendHosting', 'Hosting', locale)
                            : planKind === 'meal'
                              ? t('hostingHost.findNewDateLegendMeal', 'Meal', locale)
                              : t('hostingHost.findNewDateLegendNoCook', 'No cooking', locale)}
                        </span>
                      )}
                    </span>
                    <span className="break-words text-xs font-medium text-ink-muted">
                      {summary}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {selectedDate && needsSourceCookedChoice && currentEntry && (
          <div
            data-testid="hosting-find-date-source-cooked"
            className="space-y-2.5 rounded-2xl border border-chrome-line bg-white p-3.5"
          >
            <p className="text-xs font-semibold text-ink-muted">
              {currentEntry.partlyPrepared
                ? t(
                    'planner.partlyPreparedDeferSubtitle',
                    'Some dishes are already prepared. Keep them prepared or reset all dishes to planned?',
                    locale
                  )
                : t(
                    'planner.cookedDeferSubtitle',
                    'This meal is marked cooked. How should we move it?',
                    locale
                  )}
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={submitting}
                aria-pressed={sourceCookedDisposition === 'reset'}
                onClick={() => setSourceCookedDisposition('reset')}
                data-testid="hosting-find-date-source-cooked-reset"
                className={cn(
                  'flex min-h-12 items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                  sourceCookedDisposition === 'reset'
                    ? 'border-hearth-fill bg-terracotta-50 text-hearth-ink'
                    : 'border-chrome-line bg-white text-ink-body'
                )}
              >
                {t('hostingHost.findNewDateSourceCookedReset', 'Cook it on the new date', locale)}
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-pressed={sourceCookedDisposition === 'preserve'}
                onClick={() => setSourceCookedDisposition('preserve')}
                data-testid="hosting-find-date-source-cooked-preserve"
                className={cn(
                  'flex min-h-12 items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                  sourceCookedDisposition === 'preserve'
                    ? 'border-garden-fill bg-sage-50 text-garden-ink'
                    : 'border-chrome-line bg-white text-ink-body'
                )}
              >
                {currentEntry.partlyPrepared
                  ? t('planner.partlyPreparedDeferPreserveTitle', 'Keep prepared dishes', locale)
                  : t('planner.cookedDeferPreserveTitle', 'Already cooked', locale)}
              </button>
            </div>
          </div>
        )}

        {selectedDate && needsDisplacedChoice && selectedEntry && (
          <div
            data-testid="hosting-find-date-displaced"
            className="space-y-2.5 rounded-2xl border border-chrome-line bg-white p-3.5"
          >
            {isOccupiedNonCooking ? (
              <p className="text-sm font-bold text-ink-body">
                {selectedPlan.kind === 'mystery'
                  ? tWithVars(
                      'hostingHost.findNewDateMysteryNotice',
                      '{{date}} is a mystery night — moving here will replace it.',
                      { date: formatHostingShortDate(selectedDate, locale) },
                      locale
                    )
                  : tWithVars(
                      'hostingHost.findNewDateNoCookNotice',
                      '{{date}} is marked {{plan}} — moving here will replace it.',
                      {
                        date: formatHostingShortDate(selectedDate, locale),
                        plan: describeDaySupper(selectedEntry, locale),
                      },
                      locale
                    )}
              </p>
            ) : (
              <>
                <p className="text-sm font-bold text-ink-body">
                  {tWithVars(
                    'hostingHost.findNewDateDisplacedPrompt',
                    '{{date}} has {{supper}}. What should happen to it?',
                    {
                      date: formatHostingShortDate(selectedDate, locale),
                      supper: describeDaySupper(selectedEntry, locale),
                    },
                    locale
                  )}
                </p>
                <div className="grid gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    aria-pressed={displacedAction === 'tomorrow'}
                    onClick={() => {
                      setDisplacedAction('tomorrow');
                      setCookedDisposition(null);
                    }}
                    data-testid="hosting-find-date-displaced-tomorrow"
                    className={cn(
                      'flex min-h-12 w-full items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      displacedAction === 'tomorrow'
                        ? 'border-hearth-fill bg-terracotta-50 text-hearth-ink'
                        : 'border-chrome-line bg-white text-ink-body hover:bg-terracotta-50/60'
                    )}
                  >
                    <span>
                      {t(
                        'hostingHost.findNewDateDisplacedTomorrow',
                        'Move existing supper to tomorrow',
                        locale
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    aria-pressed={displacedAction === 'next_week'}
                    onClick={() => {
                      setDisplacedAction('next_week');
                      setCookedDisposition(null);
                    }}
                    data-testid="hosting-find-date-displaced-next-week"
                    className={cn(
                      'flex min-h-12 w-full items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      displacedAction === 'next_week'
                        ? 'border-garden-fill bg-sage-50 text-garden-ink'
                        : 'border-chrome-line bg-white text-ink-body hover:bg-sage-50/60'
                    )}
                  >
                    <span>
                      {t('hostingHost.findNewDateDisplacedNextWeek', 'Save for next week', locale)}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    aria-pressed={displacedAction === 'drop'}
                    onClick={() => {
                      setDisplacedAction('drop');
                      setCookedDisposition(null);
                    }}
                    data-testid="hosting-find-date-displaced-drop"
                    className={cn(
                      'flex min-h-12 w-full items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      displacedAction === 'drop'
                        ? 'border-hearth-fill bg-terracotta-50 text-hearth-ink'
                        : 'border-chrome-line bg-white text-ink-body hover:bg-charcoal-100'
                    )}
                  >
                    <span>
                      {t('hostingHost.findNewDateDisplacedDrop', 'Clear that supper', locale)}
                    </span>
                  </button>
                </div>
              </>
            )}

            {needsCookedChoice && (
              <div className="space-y-2 border-t border-chrome-line pt-2.5">
                <p className="text-xs font-semibold text-ink-muted">
                  {t(
                    'planner.cookedDeferSubtitle',
                    'This meal is marked cooked. How should we move it?',
                    locale
                  )}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={submitting}
                    aria-pressed={cookedDisposition === 'reset'}
                    onClick={() => setCookedDisposition('reset')}
                    data-testid="hosting-find-date-cooked-reset"
                    className={cn(
                      'flex min-h-12 items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      cookedDisposition === 'reset'
                        ? 'border-hearth-fill bg-terracotta-50 text-hearth-ink'
                        : 'border-chrome-line bg-white text-ink-body'
                    )}
                  >
                    {t('planner.cookedDeferResetTitle', 'Cook it next week', locale)}
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    aria-pressed={cookedDisposition === 'preserve'}
                    onClick={() => setCookedDisposition('preserve')}
                    data-testid="hosting-find-date-cooked-preserve"
                    className={cn(
                      'flex min-h-12 items-center justify-center rounded-xl border px-3 py-2 text-xs font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      cookedDisposition === 'preserve'
                        ? 'border-garden-fill bg-sage-50 text-garden-ink'
                        : 'border-chrome-line bg-white text-ink-body'
                    )}
                  >
                    {t('planner.cookedDeferPreserveTitle', 'Already cooked', locale)}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            data-testid="hosting-find-date-error"
            className="space-y-2 rounded-2xl border border-hearth-line bg-terracotta-50 p-3"
          >
            <p className="text-xs font-semibold text-hearth-ink">{submitError}</p>
            {canConfirm && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmit()}
                data-testid="hosting-find-date-retry"
                className="inline-flex min-h-12 items-center justify-center rounded-xl bg-hearth-fill px-3.5 text-xs font-bold text-white"
              >
                {t('hostingHost.tryAgain', 'Try again', locale)}
              </button>
            )}
          </div>
        )}
      </div>
    </HostingFullScreenShell>
  );
}
