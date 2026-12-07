import type {
  MoveHostingDateResultDto,
  SupperPlanDto,
} from '../../../../src/lib/api/generated/models/index';
import type { MockCommonContext, MockScheduleEntry } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import {
  computeAffectedWeekOffsets,
  parseDisplacedInput,
  planDisplacedSupperMove,
} from './move-date-helpers';
import {
  respondError,
  respondInvalidMutationId,
  respondOccasionCancelled,
  respondOccasionNotFound,
} from './responses';

export async function registerMoveDateRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 5k. POST /api/hosting/{id}/date
  await page.route('**/api/hosting/*/date*', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const url = new URL(route.request().url());
    const segments = hosting.hostingRelSegments(url.href);
    if (segments.length !== 5 || segments[4] !== 'date') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const hasExplicitRef = url.searchParams.has('referenceWeekStartDate');
    const refFromQuery = ctx.readReference(url);
    if (hasExplicitRef && !refFromQuery) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_REFERENCE_WEEK',
        'referenceWeekStartDate must be a yyyy-MM-dd Monday.'
      );
    }
    const refMonday = refFromQuery ?? ctx.scheduleCalendar.referenceWeekStartDate;

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      date?: unknown;
      displaced?: unknown;
      cookedDisposition?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondInvalidMutationId(ctx, route);
    }

    if (!hosting.isValidHostingDate(body.date) || body.date < ctx.scheduleCalendar.today) {
      return respondError(ctx, route, 400, 'INVALID_SUPPER_DATE', 'Choose today or a future date.');
    }

    const parsedDisplaced = parseDisplacedInput(body.displaced);
    if (!parsedDisplaced.ok) {
      return respondError(
        ctx,
        route,
        parsedDisplaced.error.status,
        parsedDisplaced.error.code,
        parsedDisplaced.error.message
      );
    }
    const displacedInput = parsedDisplaced.value;

    if (
      body.cookedDisposition !== undefined &&
      body.cookedDisposition !== null &&
      body.cookedDisposition !== 'reset' &&
      body.cookedDisposition !== 'preserve'
    ) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_COOKED_DISPOSITION',
        "cookedDisposition must be 'reset' or 'preserve'."
      );
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `move-date:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      const cached = ctx.hostingMutationOutcomes.get(mutationKey) as {
        displacedDestinationDate: string | null;
      };
      const replayResult: MoveHostingDateResultDto = {
        overview: hosting.buildHostingOverview(occasion, actingMemberId),
        displacedDestinationDate: cached.displacedDestinationDate as any,
      };
      return ctx.fulfill(route, { status: 200, json: { data: replayResult } });
    }

    if (occasion.status === 'cancelled') {
      return respondOccasionCancelled(
        ctx,
        route,
        hosting,
        occasion,
        'Cancelled hosting occasions cannot be moved.'
      );
    }

    const newDate = body.date;
    const oldDate = occasion.supperDate;
    if (newDate === oldDate) {
      return respondError(ctx, route, 400, 'SAME_DATE', 'Choose a different date.');
    }

    const targetOccasion = [...ctx.hostingOccasions.values()].find(
      (occ) => occ.id !== occasion.id && occ.supperDate === newDate && occ.status !== 'cancelled'
    );
    if (targetOccasion || ctx.scheduleEntries.get(newDate)?.plan?.kind === 'hosting') {
      return respondError(
        ctx,
        route,
        409,
        'TARGET_DATE_HAS_OCCASION',
        'There is already a hosting occasion on that date.',
        {
          occasionId: targetOccasion?.id ?? null,
          occasionTitle: targetOccasion ? hosting.hostingDisplayTitle(targetOccasion.title) : null,
        }
      );
    }

    const targetEntry = ctx.scheduleEntries.get(newDate);
    const targetOccupied = Boolean(targetEntry && targetEntry.plan?.kind !== 'empty');
    if (targetOccupied) {
      if (
        !displacedInput ||
        (displacedInput.expectedPlanToken != null &&
          ctx.removalToken(newDate, targetEntry!) !== displacedInput.expectedPlanToken)
      ) {
        return respondError(
          ctx,
          route,
          409,
          'TARGET_DATE_OCCUPIED',
          !displacedInput
            ? 'Target date already has a supper plan.'
            : 'Target date supper plan changed. Refresh and try again.'
        );
      }
    } else if (displacedInput?.expectedPlanToken != null) {
      return respondError(
        ctx,
        route,
        409,
        'TARGET_DATE_OCCUPIED',
        'Target date supper plan changed. Refresh and try again.'
      );
    }

    const displacedPlan = planDisplacedSupperMove(
      ctx,
      oldDate,
      newDate,
      targetOccupied,
      targetEntry,
      displacedInput
    );
    if (!displacedPlan.ok) {
      return respondError(
        ctx,
        route,
        displacedPlan.error.status,
        displacedPlan.error.code,
        displacedPlan.error.message
      );
    }
    const { displacedDestinationDate, changedDates, pendingTomorrow, pendingNextWeek } =
      displacedPlan.plan;

    // Apply all mutations atomically now that validation & conflict checks passed.
    const oldEntry = ctx.scheduleEntries.get(oldDate);
    ctx.scheduleEntries.delete(oldDate);
    ctx.scheduleEntries.delete(newDate);

    if (pendingTomorrow) {
      for (const step of [...pendingTomorrow.movableChain].reverse()) {
        ctx.scheduleEntries.set(step.toDate, step.entry);
        ctx.scheduleEntries.delete(step.fromDate);
      }
      ctx.scheduleEntries.set(pendingTomorrow.landingDate, pendingTomorrow.displacedEntry);
    } else if (pendingNextWeek) {
      ctx.scheduleEntries.set(pendingNextWeek.destDate, pendingNextWeek.movedEntry);
    }

    occasion.supperDate = newDate;
    occasion.version++;
    // Note: NEVER overwrite participant.issuedForDate here. Participants whose links were
    // issued/opened before the move keep their original issuedForDate and see dateChanged: true.

    const hostWasCooked = oldEntry?.status === 2;
    const hostHadPreparedDishes = occasion.dishes.some((dish) => dish.preparation != null);
    const hostHasAnyPrepared = hostWasCooked || hostHadPreparedDishes;
    const preserveHostPrepared = hostHasAnyPrepared && body.cookedDisposition === 'preserve';
    const preserveHostCooked = hostWasCooked && preserveHostPrepared;
    if (hostHasAnyPrepared && !preserveHostPrepared) {
      occasion.dishes = occasion.dishes.map((dish) => ({
        ...dish,
        preparation: null,
      }));
    }

    const movedHostingEntry: MockScheduleEntry = {
      plan: hosting.buildHostingPlan(occasion) as unknown as SupperPlanDto,
      status: preserveHostCooked ? 2 : 0,
      ...(preserveHostCooked && oldEntry?.preparation ? { preparation: oldEntry.preparation } : {}),
    };
    if (oldEntry && ctx.entryIds.has(oldEntry)) {
      ctx.entryIds.set(movedHostingEntry, ctx.entryIds.get(oldEntry)!);
    }
    ctx.scheduleEntries.set(newDate, movedHostingEntry);

    const headcount = Math.max(
      1,
      occasion.participants.filter((p) => p.active && p.included).length
    );
    ctx.servingMock.syncHostingDate(oldDate, null);
    ctx.servingMock.syncHostingDate(newDate, headcount);
    const changedDateList = [...changedDates];
    ctx.servingMock.calendarChanged(changedDateList, refMonday);

    ctx.scheduleRevision++;
    ctx.hostingMutationOutcomes.set(mutationKey, { displacedDestinationDate });

    const resultDto: MoveHostingDateResultDto = {
      overview: hosting.buildHostingOverview(occasion, actingMemberId),
      displacedDestinationDate: displacedDestinationDate as any,
    };
    await ctx.fulfill(route, {
      status: 200,
      json: { data: resultDto },
    });

    const affectedWeekOffsets = computeAffectedWeekOffsets(ctx, changedDateList, refMonday);
    const defaultNewWeekOffset = Math.round(
      (Date.parse(`${ctx.mondayOf(occasion.supperDate)}T00:00:00Z`) -
        Date.parse(`${ctx.scheduleCalendar.referenceWeekStartDate}T00:00:00Z`)) /
        (7 * 86400000)
    );
    await hosting.emitHostingUpdated(occasion, true);
    for (const offset of affectedWeekOffsets) {
      if (
        refMonday === ctx.scheduleCalendar.referenceWeekStartDate &&
        offset === defaultNewWeekOffset
      ) {
        continue;
      }
      await ctx.emitSchedule(offset, refMonday);
    }
  });
}
