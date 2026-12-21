import { DateOnly } from '@microsoft/kiota-abstractions';
import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { apiClient } from '@/lib/api/api-client';
import type { MoveScheduleResultDto, NonCookingPlanDto } from '@/lib/api/generated/models/index';
import { getSchedule, referenceRequest } from '@/lib/api/planner';
import { addCivilDays, civilDate, weekOffsetFor } from '@/lib/deployment-calendar';
import { getLocale, t, tWithVars, type Locale } from '@/locales';
import { useUiStore } from '@/store/uiStore';
import { formatSupperPlanDate } from './nonCooking';
import { slotHeadlineRecipe, type PlannerSlot } from './slotQueries';

export type DeferOptions = {
  cookedDisposition?: 'reset' | 'preserve';
};

export class TomorrowMoveError extends Error {
  override name = 'TomorrowMoveError';

  constructor(
    message: string,
    readonly responseStatusCode?: number
  ) {
    super(message);
  }
}

type MoveSource = Pick<
  PlannerSlot,
  'weekOffset' | 'dayIndex' | 'date' | 'plan' | 'recipe' | 'referenceWeekStartDate'
>;

type MoveAttempt<T> = {
  result?: T;
  unknown?: boolean;
  pending?: Promise<T>;
};

const KNOWN_REJECTION_STATUSES = new Set([400, 401, 403, 404, 409]);

class UnconfirmedMoveRejection {
  constructor(readonly error: Error) {}
}

const deferAttempts = new WeakMap<MoveSource, MoveAttempt<{ data: MoveScheduleResultDto }>>();
const tomorrowAttempts = new WeakMap<MoveSource, MoveAttempt<MoveScheduleResultDto>>();

export function nextCivilDate(dateStr: string): string | null {
  return addCivilDays(dateStr, 1);
}

export function formatTomorrowMoveConfirmation(
  recipeName: string,
  sourceDate: string,
  destinationDate: unknown,
  locale?: Locale
): string | null {
  const resolvedLocale = locale ?? getLocale();
  const actualDest = civilDate(destinationDate?.toString());
  const expectedTomorrow = nextCivilDate(sourceDate);
  if (!actualDest || !expectedTomorrow || actualDest === expectedTomorrow) return null;
  const formatted = formatSupperPlanDate(actualDest, resolvedLocale);
  return recipeName.trim()
    ? tWithVars(
        'planning.replacement.moved',
        '{{recipe}} moved to {{date}}.',
        {
          recipe: recipeName.trim(),
          date: formatted,
        },
        resolvedLocale
      )
    : tWithVars(
        'hostingHost.movedToDate',
        'Moved to {{date}}.',
        { date: formatted },
        resolvedLocale
      );
}

async function rereadWeeks(
  source: MoveSource,
  baseOffsets: number[],
  affected?: MoveScheduleResultDto['affectedWeekStartDates']
) {
  const offsets = new Set(baseOffsets);
  for (const monday of affected ?? []) {
    const offset = weekOffsetFor(monday, source.referenceWeekStartDate);
    if (offset !== null) offsets.add(offset);
  }
  await Promise.allSettled(
    [...offsets].map((offset) => getSchedule(offset, source.referenceWeekStartDate, true))
  );
}

async function runGuardedMoveAttempt<T>(params: {
  attempts: WeakMap<MoveSource, MoveAttempt<T>>;
  source: MoveSource;
  unknownError: () => Error;
  rereadOnUnknown: () => Promise<void>;
  execute: () => Promise<T>;
  mapKnownStatusError: (status: number, original: unknown) => unknown;
}): Promise<T> {
  const { attempts, source, unknownError, rereadOnUnknown, execute, mapKnownStatusError } = params;
  const previous = attempts.get(source);
  if (previous?.result) return previous.result;
  if (previous?.pending) return previous.pending;
  if (previous?.unknown) {
    await rereadOnUnknown();
    throw unknownError();
  }

  const attempt: MoveAttempt<T> = {};
  attempts.set(source, attempt);
  attempt.pending = (async () => {
    try {
      const result = await execute();
      attempt.result = result;
      return result;
    } catch (error) {
      if (attempt.result) return attempt.result;
      if (error instanceof UnconfirmedMoveRejection) {
        attempts.delete(source);
        throw error.error;
      }
      const status = (error as { responseStatusCode?: number })?.responseStatusCode;
      if (status !== undefined && KNOWN_REJECTION_STATUSES.has(status)) {
        attempts.delete(source);
        throw mapKnownStatusError(status, error);
      }
      attempt.unknown = true;
      await rereadOnUnknown();
      throw unknownError();
    } finally {
      attempt.pending = undefined;
    }
  })();
  return attempt.pending;
}

export async function deferToFollowingWeek(
  source: MoveSource,
  sourceNonCooking?: NonCookingPlanDto,
  options?: DeferOptions,
  locale?: Locale
) {
  const resolvedLocale = locale ?? getLocale();
  const sourceRecipe = slotHeadlineRecipe(source);
  const hasNonCooking = Boolean(sourceNonCooking);
  if ((!sourceRecipe?.id && !hasNonCooking) || !source.referenceWeekStartDate) {
    throw new Error(
      t(
        'planner.slotMoveRefreshRequired',
        'Refresh your plan before moving this meal.',
        resolvedLocale
      )
    );
  }
  const sourceDate = DateOnly.parse(source.date);
  if (!sourceDate) {
    throw new Error(
      t(
        'planner.slotMoveRefreshRequired',
        'Refresh your plan before moving this meal.',
        resolvedLocale
      )
    );
  }

  const rereadDefer = (affected?: MoveScheduleResultDto['affectedWeekStartDates']) =>
    rereadWeeks(source, [source.weekOffset], affected);

  return runGuardedMoveAttempt({
    attempts: deferAttempts,
    source,
    unknownError: () =>
      new Error(
        t(
          'planner.slotMoveOriginalUnconfirmed',
          'The original meal could not be confirmed. Review your plan before choosing again.',
          resolvedLocale
        )
      ),
    rereadOnUnknown: () => rereadDefer(),
    mapKnownStatusError: (_status, original) => original,
    execute: async () => {
      const response = await apiClient.api.schedule.move.post(
        {
          weekOffset: source.weekOffset,
          fromIndex: source.dayIndex,
          sourceDate,
          ...(sourceRecipe?.id ? { recipeId: sourceRecipe.id } : {}),
          intent: 'defer',
          targetWeekOffset: source.weekOffset + 1,
          ...(sourceNonCooking ? { sourceNonCooking } : {}),
          ...(options?.cookedDisposition ? { cookedDisposition: options.cookedDisposition } : {}),
        },
        {
          ...referenceRequest(source.referenceWeekStartDate!),
          options: [new RetryHandlerOptions({ maxRetries: 0 })],
        }
      );
      const data = response?.data;
      const date = civilDate(data?.destinationDate?.toString());
      const timestamp =
        date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
      const offset = Math.floor(
        (timestamp - Date.parse(`${source.referenceWeekStartDate}T00:00:00Z`)) / (7 * 86400000)
      );
      if (
        !data ||
        data.moved !== true ||
        !Number.isFinite(timestamp) ||
        offset < source.weekOffset + 1 ||
        offset !== data.scheduledWeekOffset
      ) {
        throw new UnconfirmedMoveRejection(
          new Error(
            t(
              'planner.slotMoveOriginalUnconfirmed',
              'The original meal could not be confirmed. Review your plan before choosing again.',
              resolvedLocale
            )
          )
        );
      }
      if (data.refreshComplete === false) {
        await rereadDefer(data.affectedWeekStartDates);
        useUiStore.getState().addToast({
          type: 'warning',
          message: t(
            'planner.moveMealPartialRefresh',
            'Meal moved. Some updates could not refresh. Refresh your plan to check it.',
            resolvedLocale
          ),
        });
      }
      return { data };
    },
  });
}

export async function moveTomorrow(
  source: MoveSource,
  sourceDisposition?: NonCookingPlanDto | 'order_in',
  locale?: Locale
): Promise<MoveScheduleResultDto> {
  const resolvedLocale = locale ?? getLocale();
  const sourceRecipe = slotHeadlineRecipe(source);
  if ((!sourceRecipe?.id && !sourceDisposition) || !source.referenceWeekStartDate) {
    throw new TomorrowMoveError(
      t(
        'planner.slotMoveRefreshRequired',
        'Refresh your plan before moving this meal.',
        resolvedLocale
      )
    );
  }

  const rereadTomorrow = (affected?: MoveScheduleResultDto['affectedWeekStartDates']) =>
    rereadWeeks(source, [source.weekOffset, source.weekOffset + 1], affected);

  return runGuardedMoveAttempt({
    attempts: tomorrowAttempts,
    source,
    unknownError: () =>
      new TomorrowMoveError(
        t(
          'planner.slotMoveUnconfirmed',
          'The move could not be confirmed. Review the refreshed plan before choosing again.',
          resolvedLocale
        )
      ),
    rereadOnUnknown: () => rereadTomorrow(),
    mapKnownStatusError: (status) =>
      new TomorrowMoveError(
        status === 409
          ? t(
              'planner.slotMoveBlocked',
              'A completed meal or changed plan blocks this move. Refresh your plan before trying again.',
              resolvedLocale
            )
          : t(
              'planner.slotMoveFailed',
              'This meal could not be moved. Refresh your plan before trying again.',
              resolvedLocale
            ),
        status
      ),
    execute: async () => {
      const target = source.dayIndex + 1;
      const sourceDispositionPayload =
        typeof sourceDisposition === 'string'
          ? { sourceDisposition }
          : sourceDisposition
            ? { sourceNonCooking: sourceDisposition }
            : {};
      const response = await apiClient.api.schedule.move.post(
        {
          weekOffset: source.weekOffset,
          fromIndex: source.dayIndex,
          toIndex: target <= 6 ? target : 0,
          targetWeekOffset: target <= 6 ? source.weekOffset : source.weekOffset + 1,
          ...(sourceRecipe?.id ? { recipeId: sourceRecipe.id } : {}),
          intent: 'tomorrow',
          ...sourceDispositionPayload,
        },
        {
          ...referenceRequest(source.referenceWeekStartDate!),
          options: [new RetryHandlerOptions({ maxRetries: 0 })],
        }
      );
      if (response?.data?.moved !== true) {
        throw new UnconfirmedMoveRejection(
          new TomorrowMoveError(
            t('planner.slotMoveNotConfirmed', 'Movement was not confirmed.', resolvedLocale)
          )
        );
      }
      if (response.data.refreshComplete !== true) {
        await rereadTomorrow(response.data.affectedWeekStartDates);
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planner.slotMovePartialRefresh',
            'Your meal was moved, but some plan updates could not refresh. Please refresh your plan.',
            resolvedLocale
          ),
        });
      }
      return response.data;
    },
  });
}
