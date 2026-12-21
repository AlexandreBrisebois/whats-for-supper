'use client';

import Image from 'next/image';
import { Minus, Plus, Users, Utensils } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { t, tWithVars } from '@/locales';
import { displayHostingTitle } from '@/lib/api/hosting';
import type { SupperServings } from '@/lib/api/generated/models';
import type { UILocalScheduleDay } from '@/store/weekStore';
import { NonCookingIcon } from '../NonCookingIcon';
import { formatSupperPlanDate, nonCookingLabel } from '@/lib/planner/nonCooking';
import { headlineDish, toNonCookingPlanDto, emptyPlan } from '@/lib/planner/supperPlan';
import { getImageUrl } from '@/lib/imageUtils';
import { civilDate } from '@/lib/deployment-calendar';
import { Button } from '@/components/ui/button';
import {
  cardButton,
  focusClearance,
  toDateString,
  validPortionCount,
} from './useSupperServingsDraft';

interface SupperServingsRowsProps {
  state: SupperServings | null;
  schedule: UILocalScheduleDay[];
  resolvedToday: string | null | undefined;
  draft: Record<string, string | null>;
  legacyUsualReview: string | undefined;
  restored: boolean;
  reviewRequired: boolean;
  reviewLoaded: boolean;
  reviewReadError: boolean;
  departure: (() => void) | null;
  pending: boolean;
  error: boolean;
  usual: number | null;
  valid: boolean;
  onRetryOpen: () => void;
  onRetryReview: () => void;
  onSaveRecoveredDraft: () => void;
  onSaveDeparture: (next: () => void) => void;
  onDiscardChanges: (explicitNext?: (() => void) | null) => void;
  onChangeDayServings: (
    dayKey: string,
    baselineServings: number | null | undefined,
    value: string
  ) => void;
}

export function SupperServingsRows({
  state,
  schedule,
  resolvedToday,
  draft,
  legacyUsualReview,
  restored,
  reviewRequired,
  reviewLoaded,
  reviewReadError,
  departure,
  pending,
  error,
  usual,
  valid,
  onRetryOpen,
  onRetryReview,
  onSaveRecoveredDraft,
  onSaveDeparture,
  onDiscardChanges,
  onChangeDayServings,
}: SupperServingsRowsProps) {
  const { locale } = useLocale();
  const legacyOnlyEmpty = legacyUsualReview !== undefined && Object.keys(draft).length === 0;

  return (
    <div className={'space-y-3.5 ' + focusClearance} data-testid="portions-editor">
      <div>
        <h2 className="font-heading text-xl font-bold text-ink-body">
          {t('portions.question', 'How many portions?', locale)}
        </h2>
        <p className="text-sm text-ink-muted">
          {t('portions.leftovers', 'Include extra for leftovers', locale)}
        </p>
      </div>
      {restored && !reviewRequired && (
        <p
          role="status"
          data-testid="portions-restored"
          className="rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-sm font-medium text-garden-ink"
        >
          {t(
            'portions.restored',
            'Your unsaved portions are restored. Review them, then choose Recipes to save.',
            locale
          )}
        </p>
      )}
      {reviewRequired && reviewReadError && (
        <div
          role="alert"
          data-testid="portions-saved-review"
          className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-ink-body shadow-sm"
        >
          <p className="font-heading text-base font-bold text-hearth-ink">
            {t('portions.conflictHeading', 'Could not confirm your save', locale)}
          </p>
          <p className="text-sm text-ink-body">
            {t(
              'portions.readError',
              'Could not check saved portions. Your edits are kept below.',
              locale
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="primary"
              size="md"
              className={cardButton}
              disabled={pending}
              data-testid="portions-retry-review"
              onClick={onRetryReview}
            >
              {t('portions.retry', 'Retry', locale)}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              className={cardButton}
              disabled={pending}
              data-testid="portions-discard"
              onClick={() => onDiscardChanges()}
            >
              {t('portions.discard', 'Discard changes', locale)}
            </Button>
          </div>
        </div>
      )}
      {reviewRequired && reviewLoaded && !reviewReadError && (
        <div
          role="group"
          aria-label={t('portions.recoveryTitle', 'Review saved portions', locale)}
          data-testid="portions-saved-review"
          className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-ink-body shadow-sm"
        >
          <p
            role={error ? 'alert' : undefined}
            className="font-heading text-base font-bold text-hearth-ink"
          >
            {error
              ? t('portions.conflictHeading', 'Could not confirm your save', locale)
              : t('portions.recoveryTitle', 'Review saved portions', locale)}
          </p>
          <p className="text-sm text-ink-body">
            {t(
              'portions.conflictBody',
              'Current saved portions are shown below. Adjust any date or save your edits directly.',
              locale
            )}
          </p>
          {legacyUsualReview !== undefined && (
            <div
              className="space-y-1.5 rounded-xl border border-chrome-line bg-white px-3 py-2 text-sm"
              data-testid="portions-legacy-usual-review"
            >
              <p className="font-semibold text-ink-body">
                {t('portions.usual', 'Usual portions', locale)}
              </p>
              <p className="text-ink-muted">
                {t('portions.saved', 'Saved', locale)}:{' '}
                {usual ?? t('portions.usualUnavailable', 'Usual portions unavailable', locale)}
                {' · '}
                {t('portions.yourEdits', 'Your edits', locale)}:{' '}
                {legacyUsualReview ||
                  t('portions.legacyUsualBlank', 'No usual portions set', locale)}
              </p>
              <p className="text-ink-body">
                {t(
                  'portions.legacyUsualContext',
                  'This restored draft also included a usual portions change. Change usual portions in Settings, and keep only the date edits below.',
                  locale
                )}
              </p>
            </div>
          )}
          {Object.entries(draft)
            .map(([day, count]) => ({
              label: day,
              saved: state?.days?.find((saved) => toDateString(saved.date) === day)?.servings,
              local: count === null ? usual : count,
            }))
            .map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-chrome-line bg-white px-3 py-2 text-sm"
              >
                <p className="font-semibold text-ink-body">{item.label}</p>
                <p className="text-ink-muted">
                  {t('portions.saved', 'Saved', locale)}:{' '}
                  {item.saved ?? t('portions.original', 'Original recipe quantities', locale)} ·{' '}
                  {t('portions.yourEdits', 'Your edits', locale)}:{' '}
                  {item.local ?? t('portions.original', 'Original recipe quantities', locale)}
                </p>
              </div>
            ))}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="primary"
              size="md"
              className={cardButton}
              disabled={pending || (legacyOnlyEmpty ? false : !valid)}
              data-testid={departure ? 'portions-save-continue' : 'portions-save-recovered'}
              onClick={onSaveRecoveredDraft}
            >
              {legacyOnlyEmpty
                ? t('portions.keepDateDraft', 'Keep date edits only', locale)
                : departure
                  ? t('portions.saveContinue', 'Save and continue', locale)
                  : t('portions.savePortions', 'Save portions', locale)}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              className={cardButton}
              disabled={pending}
              data-testid="portions-discard"
              onClick={() => onDiscardChanges()}
            >
              {t('portions.discard', 'Discard changes', locale)}
            </Button>
          </div>
        </div>
      )}
      {departure && !reviewRequired && (
        <div
          role="alert"
          aria-label={t('portions.invalidExitTitle', 'Fix invalid portions before leaving', locale)}
          data-testid="portions-departure"
          className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-ink-body shadow-sm"
        >
          <p className="font-heading text-base font-bold text-hearth-ink">
            {t('portions.invalidExitTitle', 'Fix invalid portions before leaving', locale)}
          </p>
          <p className="text-sm text-ink-body">
            {t('portions.invalidCount', 'Choose a whole number from 1 to 2147483647.', locale)}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="primary"
              size="md"
              className={cardButton}
              disabled={pending || !valid || reviewRequired}
              data-testid="portions-save-continue"
              onClick={() => onSaveDeparture(departure)}
            >
              {t('portions.saveContinue', 'Save and continue', locale)}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              className={cardButton}
              disabled={pending}
              data-testid="portions-discard"
              onClick={() => onDiscardChanges(departure)}
            >
              {t('portions.discard', 'Discard changes', locale)}
            </Button>
          </div>
        </div>
      )}
      {error && !state && (
        <div
          role="alert"
          className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4 text-ink-body shadow-sm"
        >
          <p className="text-sm font-medium text-hearth-ink">
            {t('portions.loadError', 'Could not load portions. Try again.', locale)}
          </p>
          <Button
            type="button"
            variant="primary"
            size="md"
            className={cardButton}
            onClick={onRetryOpen}
          >
            {t('portions.retry', 'Retry', locale)}
          </Button>
        </div>
      )}
      {state?.days?.map((day) => {
        const key = toDateString(day.date);
        const meal = schedule.find((item) => item.date === key);
        const mealPlan = meal ? (meal.plan ?? emptyPlan()) : null;
        const isMealNonCooking = mealPlan?.kind === 'notCooking' || mealPlan?.kind === 'mystery';
        const isHosting = mealPlan?.kind === 'hosting';
        const mealRecipe =
          mealPlan?.kind === 'meal' || mealPlan?.kind === 'hosting'
            ? (headlineDish(mealPlan)?.recipe ?? null)
            : null;
        const isToday = civilDate(key) !== null && !!resolvedToday && key === resolvedToday;
        const isPast = !!resolvedToday && civilDate(key) !== null && key < resolvedToday;
        const parsedDayDate = new Date(`${key}T12:00:00Z`);
        const localeCode = locale === 'fr' ? 'fr-CA' : 'en-CA';
        const weekdayLabel = new Intl.DateTimeFormat(localeCode, {
          weekday: 'short',
          timeZone: 'UTC',
        }).format(parsedDayDate);
        const dayNumberLabel = parsedDayDate.getUTCDate();
        const monthLabel = parsedDayDate.toLocaleDateString(localeCode, {
          month: 'short',
          timeZone: 'UTC',
        });
        const hasDraft = Object.hasOwn(draft, key);
        const count = hasDraft ? (draft[key] === null ? usual : draft[key]) : day.servings;
        const value = count == null ? '' : String(count);
        const numericCount = count == null || value === '' ? null : Number(value);
        const isUpcomingPrepared =
          !isPast &&
          !day.editable &&
          !isMealNonCooking &&
          (Boolean(meal?.preparation) || meal?.status === 2);
        const preparedOn = meal?.preparation?.preparedOn?.toString() ?? '';
        const isCookedOnDay = Boolean(
          isUpcomingPrepared && ((preparedOn && preparedOn === key) || (!preparedOn && isToday))
        );
        const change = (nextValue: string) => onChangeDayServings(key, day.servings, nextValue);

        return (
          <div
            key={key}
            className="w-full"
            data-temporal={isToday ? 'today' : isPast ? 'past' : 'neutral'}
            data-testid={`portion-row-${key}`}
          >
            {isToday && (
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <p
                  data-testid="planner-today-label"
                  className="min-w-0 max-w-full text-sm leading-5 font-semibold text-hearth-ink break-words"
                >
                  {t('planner.today', 'Today', locale)}
                </p>
                <span
                  data-testid="planner-today-separator"
                  aria-hidden="true"
                  className="h-px min-w-4 flex-1 bg-terracotta/15"
                />
              </div>
            )}
            <div className="flex w-full items-stretch gap-2">
              <div
                data-testid="planner-date"
                aria-current={isToday ? 'date' : undefined}
                className="relative flex w-10 max-w-[40px] shrink-0 flex-col items-center justify-center rounded-xl"
              >
                <time
                  dateTime={key}
                  aria-label={`${formatSupperPlanDate(key, locale)} (${key})`}
                  data-testid="planner-date-marker"
                  className="flex w-full flex-col items-center justify-center rounded-xl py-2"
                >
                  <span className="mb-1 max-w-full break-all text-center text-xs font-bold leading-none tracking-normal text-ink-muted">
                    {weekdayLabel}
                  </span>
                  <span className="max-w-full break-all text-center font-heading text-lg font-extrabold leading-none text-ink-body">
                    {dayNumberLabel}
                  </span>
                  <span className="mt-1 max-w-full break-all text-center text-xs font-bold leading-none tracking-normal text-ink-muted">
                    {monthLabel}
                  </span>
                </time>
              </div>
              <div
                data-testid="planner-meal"
                className={`relative min-w-0 flex-1 rounded-2xl border border-white/20 ${isPast ? 'bg-cream shadow-none' : 'glass shadow-sm'}`}
              >
                <div className="flex min-h-[72px] flex-wrap items-center gap-2 px-[12px] py-2.5">
                  <div
                    className={`flex h-[48px] w-[48px] shrink-0 items-center justify-center overflow-hidden rounded-xl ${
                      isHosting && !mealRecipe?.image
                        ? 'bg-ochre-50 text-sunlight-ink'
                        : 'bg-charcoal/5'
                    }`}
                    aria-label={
                      isMealNonCooking
                        ? nonCookingLabel(mealPlan, locale)
                        : isHosting && !mealRecipe?.image
                          ? displayHostingTitle(mealPlan.title)
                          : t('portions.photo', 'Supper photo', locale)
                    }
                  >
                    {isMealNonCooking ? (
                      <NonCookingIcon kind={toNonCookingPlanDto(mealPlan)?.kind} />
                    ) : mealRecipe?.image ? (
                      <Image
                        alt=""
                        src={getImageUrl(mealRecipe.image)}
                        width={56}
                        height={56}
                        unoptimized
                        className="h-full w-full object-cover"
                        onError={(event) => {
                          event.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : isHosting ? (
                      <Users size={20} aria-hidden="true" />
                    ) : (
                      <Utensils aria-hidden="true" />
                    )}
                  </div>
                  {isMealNonCooking ? (
                    <span className="text-sm font-semibold text-ink-muted">
                      {nonCookingLabel(mealPlan, locale)}
                    </span>
                  ) : isHosting ? (
                    (() => {
                      const fromTitleLabel = tWithVars(
                        'hostingHost.fromHosting',
                        'From {{title}}',
                        {
                          title: displayHostingTitle(mealPlan.title),
                        },
                        locale
                      );
                      const hostingHeadline =
                        mealPlan.status === 'chosen'
                          ? (headlineDish(mealPlan)?.recipe?.name?.trim() ?? null)
                          : null;
                      const hostingExtraCount =
                        mealPlan.status === 'chosen'
                          ? Math.max(0, (mealPlan.dishes?.length ?? 1) - 1)
                          : 0;
                      const hostingDishSummary = hostingHeadline
                        ? hostingExtraCount > 0
                          ? tWithVars(
                              hostingExtraCount === 1
                                ? 'planner.mealWithOneDish'
                                : 'planner.mealWithOtherDishes',
                              hostingExtraCount === 1
                                ? '{{name}} + 1 dish'
                                : '{{name}} + {{count}} dishes',
                              { name: hostingHeadline, count: hostingExtraCount },
                              locale
                            )
                          : hostingHeadline
                        : null;

                      if (isPast) {
                        return (
                          <div
                            data-testid={`portion-hosting-status-${key}`}
                            className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 pl-0.5"
                          >
                            {hostingDishSummary && (
                              <span className="min-w-0 break-words text-sm font-semibold leading-tight text-ink-muted">
                                {hostingDishSummary}
                              </span>
                            )}
                            <span
                              className={
                                hostingDishSummary
                                  ? 'min-w-0 break-words text-xs font-medium leading-tight text-ink-muted'
                                  : 'min-w-0 break-words text-sm font-semibold leading-tight text-ink-muted'
                              }
                            >
                              {fromTitleLabel}
                            </span>
                          </div>
                        );
                      }

                      return (
                        <div
                          data-testid={`portion-hosting-status-${key}`}
                          className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 pl-0.5"
                        >
                          <div className="min-w-0 flex-1">
                            {hostingDishSummary && (
                              <span className="block break-words text-sm font-bold leading-tight text-ink-body">
                                {hostingDishSummary}
                              </span>
                            )}
                            <span
                              className={
                                hostingDishSummary
                                  ? 'mt-0.5 block break-words text-xs font-semibold leading-tight text-ink-muted'
                                  : 'min-w-0 break-words text-sm font-semibold leading-tight text-ink-body'
                              }
                            >
                              {fromTitleLabel}
                            </span>
                          </div>
                          <span
                            data-testid={`portion-hosting-count-${key}`}
                            className="shrink-0 text-sm font-bold tabular-nums text-ink-body"
                          >
                            {tWithVars(
                              (numericCount ?? mealPlan.headcount) === 1
                                ? 'portions.countOne'
                                : 'portions.countOther',
                              (numericCount ?? mealPlan.headcount) === 1
                                ? '{{count}} portion'
                                : '{{count}} portions',
                              { count: numericCount ?? mealPlan.headcount },
                              locale
                            )}
                          </span>
                        </div>
                      );
                    })()
                  ) : day.editable ? (
                    <div
                      data-testid={`portion-controls-${key}`}
                      className="ml-auto flex min-w-0 max-w-full items-center justify-end"
                    >
                      <div
                        role="group"
                        aria-label={`${key} ${t('portions.portions', 'portions', locale)}`}
                        className="inline-flex max-w-full items-center rounded-xl border border-chrome-line bg-white shadow-sm focus-within:ring-2 focus-within:ring-terracotta"
                      >
                        <button
                          type="button"
                          className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-l-xl text-ink-body hover:bg-cream focus-visible:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-ink-body focus-visible:-outline-offset-2 disabled:opacity-40"
                          disabled={pending || Number(value) <= 1}
                          aria-label={`${t('portions.less', 'Fewer portions', locale)} ${key}`}
                          onClick={() => change(String(Math.max(1, Number(value || 1) - 1)))}
                        >
                          <Minus size={18} aria-hidden="true" />
                        </button>
                        <label className="text-center text-sm">
                          <input
                            className="h-[48px] w-[64px] min-w-0 border-x border-chrome-line bg-transparent text-center tabular-nums text-ink-body outline-none focus-visible:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-ink-body focus-visible:-outline-offset-2"
                            type="number"
                            min={1}
                            max={2147483647}
                            inputMode="numeric"
                            value={value}
                            disabled={pending}
                            aria-label={`${key} ${t('portions.portions', 'portions', locale)}`}
                            data-testid={`portion-input-${key}`}
                            aria-invalid={
                              (Object.hasOwn(draft, key) &&
                                draft[key] !== null &&
                                !validPortionCount(value)) ||
                              undefined
                            }
                            aria-describedby={
                              Object.hasOwn(draft, key) &&
                              draft[key] !== null &&
                              !validPortionCount(value)
                                ? `portion-error-${key}`
                                : undefined
                            }
                            onChange={(event) => change(event.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-r-xl text-ink-body hover:bg-cream focus-visible:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-ink-body focus-visible:-outline-offset-2 disabled:opacity-40"
                          disabled={pending || Number(value) >= 2147483647}
                          aria-label={`${t('portions.more', 'More portions', locale)} ${key}`}
                          onClick={() => change(String(Number(value || 0) + 1))}
                        >
                          <Plus size={18} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : isUpcomingPrepared ? (
                    <div
                      data-testid={`portion-prepared-status-${key}`}
                      className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 pl-0.5"
                    >
                      <span className="text-sm font-semibold leading-tight text-garden-ink">
                        {isCookedOnDay
                          ? t('cook.cooked', 'Cooked', locale)
                          : t('cook.prepared', 'Prepared', locale)}
                      </span>
                      {numericCount != null && Number.isFinite(numericCount) && (
                        <span
                          data-testid={`portion-prepared-count-${key}`}
                          className="text-xs font-medium leading-tight text-ink-muted tabular-nums"
                        >
                          {tWithVars(
                            numericCount === 1 ? 'portions.countOne' : 'portions.countOther',
                            numericCount === 1 ? '{{count}} portion' : '{{count}} portions',
                            { count: value },
                            locale
                          )}
                        </span>
                      )}
                    </div>
                  ) : null}
                  {day.editable &&
                    Object.hasOwn(draft, key) &&
                    draft[key] !== null &&
                    !validPortionCount(value) && (
                      <p
                        id={`portion-error-${key}`}
                        role="alert"
                        className="w-full text-sm font-medium text-hearth-ink"
                      >
                        {t(
                          'portions.invalidCount',
                          'Choose a whole number from 1 to 2147483647.',
                          locale
                        )}
                      </p>
                    )}
                  {!isMealNonCooking && !isHosting && day.editable && usual === null && (
                    <p className="w-full text-sm text-ink-muted">
                      {t('portions.usualUnavailable', 'Usual portions unavailable', locale)}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
