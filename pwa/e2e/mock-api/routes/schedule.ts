import type { Route } from '@playwright/test';
import {
  type HostingPlanDto,
  type MealPlan,
  type SupperDishDto,
  type SupperPlanDto,
} from '../../../src/lib/api/generated/models/index';
import { builders, deriveSupperPlan, toDateStr } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import { REALISTIC_RECIPES } from '../../../src/testing/realistic-recipes';
import type { MockCommonContext, MockScheduleEntry } from '../context';
import type { HostingHelpers } from '../hosting-helpers';
import {
  dayAllRecipes,
  dayRecipe,
  deriveMockDishRole,
  planNonCooking,
  sortMockDishesByCourse,
} from '../plan-helpers';

export async function registerScheduleRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  // POST /api/schedule/assign
  await page.route('**/api/schedule/assign**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const reference = ctx.readReference(new URL(route.request().url()));
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'referenceWeekStartDate must be a yyyy-MM-dd Monday.' },
      });
    const body = route.request().postDataJSON();
    const schedule = builders.scheduleDays(body.weekOffset, {
      ...ctx.scheduleCalendar,
      referenceWeekStartDate: reference,
    });
    const day = schedule.days[body.dayIndex];
    if (!Number.isSafeInteger(body.weekOffset) || !Number.isInteger(body.dayIndex) || !day)
      return ctx.fulfill(route, { status: 400, json: { message: 'Invalid planning target.' } });
    const existing = ctx.scheduleEntries.get(day.date);
    if (
      body.requireEmpty &&
      !new URL(route.request().url()).searchParams.has('referenceWeekStartDate')
    )
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'An explicit reference Monday is required.' },
      });
    if (body.requireEmpty && existing)
      return ctx.fulfill(route, { status: 409, json: { message: 'That supper slot changed.' } });
    if (existing?.plan?.kind === 'hosting')
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'This date has a hosting occasion.' },
      });
    let displacedRecipe = null;
    const existingRecipe = dayRecipe(existing);
    if (body.dayIndex === 6 && existingRecipe) {
      const nextWeek = builders.scheduleDays(body.weekOffset + 1, {
        ...ctx.scheduleCalendar,
        referenceWeekStartDate: reference,
      });
      const nextMonday = nextWeek.days[0]?.date;
      if (!nextMonday) throw new Error('Expected Monday in nextWeek schedule');
      const destination = ctx.scheduleEntries.get(nextMonday);
      if (destination?.plan?.kind !== 'hosting') {
        const carried: MockScheduleEntry = {
          plan: deriveSupperPlan({ recipe: existingRecipe, status: 0 }),
          status: 0,
        };
        if (destination && ctx.entryIds.has(destination))
          ctx.entryIds.set(carried, ctx.entryIds.get(destination)!);
        ctx.scheduleEntries.set(nextMonday, carried);
        displacedRecipe = {
          id: existingRecipe.id,
          name: existingRecipe.name,
          movedToWeekOffset: body.weekOffset + 1,
          movedToDayIndex: 0,
        };
      }
    }
    const fullAssigned = builders.recipe({
      id: body.recipeId,
      ...ctx.recipeUpdates.get(body.recipeId),
    });
    const assignedRecipe = builders.scheduleRecipe({
      id: body.recipeId,
      ingredients: fullAssigned.ingredients,
      name: fullAssigned.name ?? 'Planned recipe',
    });
    const replacement: MockScheduleEntry = {
      plan: {
        kind: 'meal',
        dishes: [{ role: deriveMockDishRole(fullAssigned.mealTypes), recipe: assignedRecipe }],
      } as MealPlan,
      status: 0,
    };
    if (existing && ctx.entryIds.has(existing))
      ctx.entryIds.set(replacement, ctx.entryIds.get(existing)!);
    ctx.scheduleEntries.set(day.date, replacement);
    ctx.scheduleRevision++;
    ctx.servingMock.calendarChanged(
      [day.date, ...(displacedRecipe ? [ctx.addDays(day.date, 1)] : [])],
      reference
    );
    if (ctx.recoveryOptions.schedulePostCommitFailure?.('assign')) await route.abort('failed');
    else
      await ctx.fulfill(route, { json: { data: { message: 'Recipe assigned', displacedRecipe } } });
    await ctx.emitSchedule(body.weekOffset, reference);
    if (displacedRecipe) await ctx.emitSchedule(body.weekOffset + 1, reference);
  });

  const setWeekStatus = (status: number) => async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const url = new URL(route.request().url());
    const reference = ctx.readReference(url);
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const offset = Number(url.searchParams.get('weekOffset') ?? 0);
    const schedule = ctx.makeSchedule(offset, reference);
    const week = schedule.weekStartDate;
    const requestedRound = url.searchParams.get('votingRoundId');
    const replay =
      status === 2 &&
      ctx.closeReceipts.has(week) &&
      (requestedRound === ctx.closeReceipts.get(week) ||
        (!requestedRound && ctx.weekStatuses.get(week) === 2));
    if (
      !replay &&
      ((ctx.activeRoundWeek && ctx.activeRoundWeek !== week) ||
        (status === 2 &&
          ((requestedRound && requestedRound !== ctx.activeRoundId) ||
            (!requestedRound && ctx.requiresIdentity.has(week)))))
    )
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Voting changed. Refresh the planner.' },
      });
    if (replay) return ctx.fulfill(route, { json: { data: { message: 'Schedule locked' } } });
    if (status === 1) {
      if (ctx.weekStatuses.get(week) === 2) ctx.requiresIdentity.add(week);
      ctx.activeRoundWeek = week;
      ctx.roundIds.set(week, ctx.activeRoundId);
    } else {
      for (const recipeId of new Set([...ctx.liveVotes.values()].map((vote) => vote.recipeId))) {
        const count = [...ctx.liveVotes.values()].filter(
          (vote) => vote.recipeId === recipeId && vote.vote === 1
        ).length;
        const key = `${week}:${recipeId}`;
        if (count)
          ctx.history.set(key, {
            recipeId,
            week,
            count,
            selected: schedule.days.some(
              (day) => dayRecipe(day)?.id === recipeId && [0, 1, 2].includes(day.status)
            ),
          });
        else ctx.history.delete(key);
      }
      ctx.liveVotes.clear();
      ctx.closeReceipts.set(week, ctx.activeRoundId);
      ctx.roundIds.delete(week);
      ctx.activeRoundWeek = null;
      ctx.activeRoundId =
        MOCK_IDS.VOTING_ROUND.slice(0, -12) + String(++ctx.roundSequence).padStart(12, '0');
    }
    ctx.historyGeneration++;
    ctx.scheduleRevision++;
    ctx.weekStatuses.set(schedule.weekStartDate, status);
    if (status === 2)
      for (const day of schedule.days) {
        const entry = ctx.scheduleEntries.get(day.date);
        if (entry && dayRecipe(entry) && entry.status === 0) entry.status = 1;
      }
    await ctx.fulfill(route, {
      json: { data: { message: status === 2 ? 'Schedule locked' : 'Voting opened' } },
    });
    await ctx.emitSchedule(offset, reference);
  };
  await page.route('**/api/schedule/lock**', setWeekStatus(2));
  await page.route('**/api/schedule/voting/open**', setWeekStatus(1));

  await page.route('**/api/schedule/move**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const reference = ctx.readReference(new URL(route.request().url()));
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const body = route.request().postDataJSON();
    const normalizeSourceNonCooking = (plan: any) => {
      if (plan == null) return { ok: true as const, value: null };
      const kind = plan?.kind;
      if (kind !== 'order_in' && kind !== 'eating_out' && kind !== 'custom')
        return { ok: false as const };
      const raw = plan?.customLabel;
      if (raw != null && typeof raw !== 'string') return { ok: false as const };
      const trimmed = typeof raw === 'string' ? raw.trim() : null;
      if (kind === 'custom' && !trimmed) return { ok: false as const };
      if (trimmed && [...trimmed].length > 80) return { ok: false as const };
      return { ok: true as const, value: { kind, customLabel: trimmed || null } };
    };
    if (body.intent === 'tomorrow') {
      const sourceDate = ctx.addDays(reference, body.weekOffset * 7 + body.fromIndex);
      const destination = ctx.addDays(
        reference,
        (body.targetWeekOffset ?? body.weekOffset) * 7 + body.toIndex
      );
      const normalizedNonCooking = normalizeSourceNonCooking(body.sourceNonCooking);
      if (
        !Number.isInteger(body.fromIndex) ||
        body.fromIndex < 0 ||
        body.fromIndex > 6 ||
        !Number.isInteger(body.toIndex) ||
        body.toIndex < 0 ||
        body.toIndex > 6 ||
        destination !== ctx.addDays(sourceDate, 1) ||
        (body.sourceDisposition != null && body.sourceDisposition !== 'order_in') ||
        !normalizedNonCooking.ok
      )
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            message: !normalizedNonCooking.ok
              ? 'Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.'
              : 'Choose a valid source and its next day.',
          },
        });
      const source = ctx.scheduleEntries.get(sourceDate);
      if (ctx.isActiveHostingDate(sourceDate)) {
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Hosting occasions cannot be moved to tomorrow.' },
        });
      }
      const sourceRecipe = dayRecipe(source);
      let cursor = destination;
      while (ctx.isAnchoredScheduleDate(cursor)) {
        cursor = ctx.addDays(cursor, 1);
      }
      const actualLandingDate = cursor;
      const movableChain: Array<{ fromDate: string; toDate: string; entry: MockScheduleEntry }> =
        [];
      let scan = actualLandingDate;
      while (ctx.scheduleEntries.has(scan) && !ctx.isAnchoredScheduleDate(scan)) {
        const entry = ctx.scheduleEntries.get(scan)!;
        let nextSlot = ctx.addDays(scan, 1);
        while (ctx.isAnchoredScheduleDate(nextSlot)) {
          nextSlot = ctx.addDays(nextSlot, 1);
        }
        movableChain.push({ fromDate: scan, toDate: nextSlot, entry });
        scan = nextSlot;
      }
      if (
        !source ||
        sourceRecipe?.id !== body.recipeId ||
        [source, ...movableChain.map((step) => step.entry)].some(
          (entry) => entry.status === 2 || entry.status === 4
        )
      )
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'A completed meal or changed plan blocks this move.' },
        });
      const changedDates = [
        sourceDate,
        actualLandingDate,
        ...movableChain.flatMap((step) => [step.fromDate, step.toDate]),
      ];
      for (const step of [...movableChain].reverse()) {
        ctx.scheduleEntries.set(step.toDate, step.entry);
        ctx.scheduleEntries.delete(step.fromDate);
      }
      const resolvedNonCooking =
        normalizedNonCooking.value ??
        (body.sourceDisposition === 'order_in' ? { kind: 'order_in', customLabel: null } : null);
      if (resolvedNonCooking || source.status === 3) {
        const nextNonCooking = resolvedNonCooking ?? planNonCooking(source.plan);
        const sourceMealDishes =
          source.plan?.kind === 'meal' && Array.isArray((source.plan as any).dishes)
            ? ((source.plan as any).dishes as Array<Record<string, any>>)
            : [];
        const preservedPlan: SupperPlanDto =
          sourceMealDishes.length > 0
            ? ({
                kind: 'meal',
                dishes: sourceMealDishes.map((d) => ({ ...d })),
              } as SupperPlanDto)
            : deriveSupperPlan({ recipe: sourceRecipe, status: 0 });
        ctx.scheduleEntries.set(sourceDate, {
          ...source,
          plan: deriveSupperPlan({ recipe: null, status: 3, nonCooking: nextNonCooking }),
          status: 3,
        });
        ctx.scheduleEntries.set(actualLandingDate, {
          plan: preservedPlan,
          status: 0,
        });
      } else {
        ctx.scheduleEntries.delete(sourceDate);
        ctx.scheduleEntries.set(actualLandingDate, source);
      }
      const offsets = [
        ...new Set(
          changedDates.map((date) =>
            Math.floor(
              (Date.parse(date + 'T00:00:00Z') - Date.parse(reference + 'T00:00:00Z')) / 604800000
            )
          )
        ),
      ].sort((a, b) => a - b);
      const refreshComplete = ctx.servingMock.calendarChanged(changedDates, reference);
      ctx.scheduleRevision++;
      if (ctx.recoveryOptions.schedulePostCommitFailure?.('move')) await route.abort('failed');
      else
        await ctx.fulfill(route, {
          json: {
            data: builders.tomorrowMoveResult(
              sourceDate,
              actualLandingDate,
              offsets.map((offset) => ctx.addDays(reference, offset * 7)),
              refreshComplete
            ),
          },
        });
      for (const offset of offsets) {
        await ctx.emitSchedule(offset, reference);
        await page.evaluate(
          ({ weekOffset, weekStartDate }) => {
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('fill_the_gap_invalidated', {
                data: JSON.stringify({
                  type: 'fill_the_gap_invalidated',
                  weekOffset,
                  weekStartDate,
                }),
              })
            );
          },
          { weekOffset: offset, weekStartDate: ctx.addDays(reference, offset * 7) }
        );
      }
      return;
    }
    if (body.intent === 'defer') {
      const normalizedNonCooking = normalizeSourceNonCooking(body.sourceNonCooking);
      const validCookedDisposition =
        body.cookedDisposition == null ||
        body.cookedDisposition === 'reset' ||
        body.cookedDisposition === 'preserve';
      const targetOffset = body.targetWeekOffset ?? 1;
      const destinationTime = Date.parse(`${reference}T00:00:00Z`) + targetOffset * 7 * 86400000;
      const validTarget =
        Number.isInteger(targetOffset) &&
        targetOffset >= -2147483648 &&
        targetOffset <= 2147483647 &&
        Number.isFinite(destinationTime) &&
        destinationTime >= Date.parse('0001-01-01T00:00:00Z') &&
        destinationTime <= Date.parse('9999-12-31T00:00:00Z');
      let deferSourceDate: string | null = null;
      if (body.sourceDate != null) {
        if (typeof body.sourceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.sourceDate))
          deferSourceDate = body.sourceDate;
      } else if (
        Number.isInteger(body.weekOffset) &&
        Number.isInteger(body.fromIndex) &&
        body.fromIndex >= 0 &&
        body.fromIndex <= 6
      ) {
        deferSourceDate = ctx.addDays(reference, body.weekOffset * 7 + body.fromIndex);
      }
      if (
        body.sourceDisposition != null ||
        !validCookedDisposition ||
        !normalizedNonCooking.ok ||
        !validTarget ||
        !deferSourceDate
      )
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            message: !normalizedNonCooking.ok
              ? 'Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.'
              : 'Invalid defer request.',
          },
        });
      const source = ctx.scheduleEntries.get(deferSourceDate);
      if (ctx.isActiveHostingDate(deferSourceDate))
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Hosting occasions cannot be deferred.' },
        });
      const sourceRecipe = dayRecipe(source);
      if (!source || !sourceRecipe || sourceRecipe.id !== body.recipeId)
        return ctx.fulfill(route, {
          status: 404,
          json: { message: 'Scheduled recipe not found.' },
        });
      if (source.status === 4)
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Meals awaiting consensus cannot be deferred.' },
        });
      const start = toDateStr(new Date(destinationTime));
      let destination = start;
      while (ctx.scheduleEntries.has(destination) || ctx.isActiveHostingDate(destination))
        destination = ctx.addDays(destination, 1);
      const wasCooked = source.status === 2;
      const sourceDishes: Array<{ role: string; recipe: any; preparation?: any }> =
        source.plan?.kind === 'meal' &&
        Array.isArray((source.plan as any).dishes) &&
        (source.plan as any).dishes.length > 0
          ? (source.plan as any).dishes
          : [{ role: 'main', recipe: sourceRecipe, preparation: null }];
      const hasAnyPrepared = wasCooked || sourceDishes.some((dish) => dish.preparation != null);
      const preservePrepared = hasAnyPrepared && body.cookedDisposition === 'preserve';
      const preserveCooked = wasCooked && preservePrepared;
      const extraDishCount = Math.max(0, sourceDishes.length - 1);
      const deferMealName =
        extraDishCount === 0
          ? (sourceRecipe.name ?? 'meal')
          : extraDishCount === 1
            ? `${sourceRecipe.name ?? 'meal'} + 1 dish`
            : `${sourceRecipe.name ?? 'meal'} + ${extraDishCount} dishes`;
      const destinationEntry: MockScheduleEntry = {
        plan: {
          kind: 'meal',
          dishes: sourceDishes.map((dish) => ({
            ...dish,
            preparation: preservePrepared ? (dish.preparation ?? null) : null,
          })),
        } as SupperPlanDto,
        status: preserveCooked ? 2 : 0,
        ...(preserveCooked && source.preparation ? { preparation: source.preparation } : {}),
      };
      if (normalizedNonCooking.value || source.status === 3) {
        const nextNonCooking = normalizedNonCooking.value ?? planNonCooking(source.plan);
        ctx.scheduleEntries.set(deferSourceDate, {
          ...source,
          plan: deriveSupperPlan({ recipe: null, status: 3, nonCooking: nextNonCooking }),
          status: 3,
          preparation: undefined,
        });
      } else {
        ctx.scheduleEntries.delete(deferSourceDate);
        if (ctx.entryIds.has(source)) ctx.entryIds.set(destinationEntry, ctx.entryIds.get(source)!);
      }
      ctx.scheduleEntries.set(destination, destinationEntry);
      ctx.scheduleRevision++;
      const refreshComplete = ctx.servingMock.calendarChanged(
        [deferSourceDate, destination],
        reference
      );
      const sourceOffset = Math.floor(
        (Date.parse(`${deferSourceDate}T00:00:00Z`) - Date.parse(`${reference}T00:00:00Z`)) /
          (7 * 86400000)
      );
      const destinationOffset = Math.floor(
        (Date.parse(`${destination}T00:00:00Z`) - Date.parse(`${reference}T00:00:00Z`)) /
          (7 * 86400000)
      );
      const affectedOffsets = [...new Set([sourceOffset, destinationOffset])];
      const affectedWeekStartDates = affectedOffsets.map((offset) =>
        ctx.addDays(reference, offset * 7)
      );
      if (
        ctx.recoveryOptions.schedulePostCommitFailure?.('defer') ||
        ctx.recoveryOptions.schedulePostCommitFailure?.('move')
      )
        await route.abort('failed');
      else
        await ctx.fulfill(route, {
          json: {
            data: {
              message: `${destinationOffset > targetOffset ? 'Next week is full. ' : ''}Moved ${deferMealName} to ${destination}.`,
              moved: true,
              sourceDate: deferSourceDate,
              destinationDate: destination,
              scheduledWeekOffset: destinationOffset,
              affectedWeekStartDates,
              refreshComplete,
            },
          },
        });
      for (const offset of affectedOffsets) await ctx.emitSchedule(offset, reference);
      return;
    }
    const intent = body.intent ?? 'swap';
    if (intent !== 'swap' && intent !== 'tomorrow' && intent !== 'defer')
      return ctx.fulfill(route, {
        status: 400,
        json: { status: 400, message: "Intent must be 'swap', 'tomorrow', or 'defer'." },
      });
    if (
      body.sourceDisposition != null ||
      body.sourceNonCooking != null ||
      body.cookedDisposition != null
    )
      return ctx.fulfill(route, {
        status: 400,
        json: { status: 400, message: 'Invalid move disposition for this intent.' },
      });
    const targetOffset = body.targetWeekOffset ?? body.weekOffset;
    if (
      targetOffset !== body.weekOffset ||
      !Number.isInteger(body.toIndex) ||
      body.toIndex < 0 ||
      body.toIndex > 6 ||
      (body.fromIndex != null &&
        (!Number.isInteger(body.fromIndex) || body.fromIndex < 0 || body.fromIndex > 6))
    )
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          message: 'Same-week swap requires valid in-week indices and no cross-week target.',
        },
      });
    const monday = ctx.addDays(reference, body.weekOffset * 7);
    let sourceDate = body.fromIndex == null ? undefined : ctx.addDays(monday, body.fromIndex);
    if (!sourceDate || !ctx.scheduleEntries.has(sourceDate))
      sourceDate = [...ctx.scheduleEntries].find(
        ([date, entry]) =>
          dayRecipe(entry)?.id === body.recipeId && date >= monday && date <= ctx.addDays(monday, 6)
      )?.[0];
    const source = sourceDate ? ctx.scheduleEntries.get(sourceDate) : undefined;
    const destination = ctx.addDays(monday, body.toIndex);
    if (
      (sourceDate && ctx.isActiveHostingDate(sourceDate)) ||
      ctx.isActiveHostingDate(destination)
    ) {
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Hosting occasions cannot be moved or displaced by swap.' },
      });
    }
    const changedDates: string[] = [];
    if (sourceDate && source && dayRecipe(source)?.id === body.recipeId) {
      const occupied = ctx.scheduleEntries.get(destination);
      if (occupied) {
        ctx.removalToken(sourceDate, source);
        ctx.removalToken(destination, occupied);
        const sourceId = ctx.entryIds.get(source)!;
        ctx.entryIds.set(source, ctx.entryIds.get(occupied)!);
        ctx.entryIds.set(occupied, sourceId);
        ctx.scheduleEntries.set(sourceDate, occupied);
      } else {
        ctx.scheduleEntries.delete(sourceDate);
      }
      ctx.scheduleEntries.set(destination, source);
      changedDates.push(sourceDate, destination);
      ctx.servingMock.calendarChanged(changedDates, reference);
    }
    ctx.scheduleRevision++;
    await ctx.fulfill(route, { json: { data: { message: 'Recipe moved' } } });
    await ctx.emitSchedule(body.weekOffset, reference);
  });

  await page.route('**/api/schedule/fill-the-gap**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!ctx.readReference(new URL(route.request().url())))
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const url = new URL(route.request().url());
    const schedule = ctx.makeSchedule(
      Number(url.searchParams.get('weekOffset') ?? 0),
      ctx.readReference(url)!
    );
    const assigned = new Set(
      schedule.days.flatMap((day) => dayAllRecipes(day).flatMap((r) => (r.id ? [r.id] : [])))
    );
    const likes = new Map<string, number>();
    for (const vote of ctx.liveVotes.values())
      if (vote.vote === 1) likes.set(vote.recipeId, (likes.get(vote.recipeId) ?? 0) + 1);
    const current = ctx.scheduleCalendar.currentWeekStartDate;
    const cutoff = new Date(Date.parse(current) - 28 * 86400000).toISOString().slice(0, 10);
    const historical = [...ctx.history.values()]
      .filter(
        (row) =>
          !row.selected &&
          row.week >= cutoff &&
          row.week < current &&
          row.week !== ctx.activeRoundWeek
      )
      .map((row) => row.recipeId);
    const ids = [
      ...new Set(
        [...likes.keys()]
          .sort((a, b) => likes.get(b)! - likes.get(a)! || a.localeCompare(b))
          .concat(historical.sort())
      ),
    ]
      .filter((id) => !assigned.has(id))
      .slice(0, 5);
    await ctx.fulfill(route, {
      json: {
        data: ids.map((id) => ({
          id,
          name: REALISTIC_RECIPES[id]?.name ?? 'Mock Recipe',
          image: `/api/recipes/${id}/hero`,
          voteCount: likes.get(id) ?? null,
        })),
      },
    });
  });

  await page.route('**/api/schedule/day/*/remove**', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const url = new URL(route.request().url());
    const date = url.pathname.split('/')[4] ?? '';
    if (url.searchParams.has('expectedPlanToken')) {
      const expected = url.searchParams.get('expectedPlanToken')!;
      if (!/^v1\.[A-Za-z0-9_-]{43}$/.test(expected))
        return ctx.fulfill(route, { status: 400, json: { message: 'Invalid expectedPlanToken.' } });
      const entry = ctx.scheduleEntries.get(date);
      if (!entry || ctx.removalToken(date, entry) !== expected)
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'That supper plan changed. Refresh it before removing it.' },
        });
    }
    if (ctx.scheduleEntries.get(date)?.plan?.kind === 'hosting') {
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Hosting occasions cannot be removed from the day slot directly.' },
      });
    }
    const removed = ctx.scheduleEntries.delete(date);
    if (removed) {
      ctx.scheduleRevision++;
      ctx.servingMock.calendarChanged(
        [date],
        ctx.scheduleCalendar.referenceWeekStartDate,
        true,
        ctx.recoveryOptions.schedulePostCommitFailure?.('remove')
      );
    }
    if (removed && ctx.recoveryOptions.scheduleRemovalReplyLost?.()) await route.abort('failed');
    else await ctx.fulfill(route, { status: 204 });
    if (removed)
      await ctx.emitSchedule(
        Math.floor(
          (Date.parse(date) - Date.parse(ctx.scheduleCalendar.referenceWeekStartDate)) /
            (7 * 86400000)
        ),
        ctx.scheduleCalendar.referenceWeekStartDate
      );
  });

  await page.route('**/api/schedule/day/*/dishes/*', async (route) => {
    const method = route.request().method();
    if (method !== 'PUT' && method !== 'DELETE') return route.fallback();
    const url = new URL(route.request().url());
    const segments = url.pathname.split('/');
    if (segments.length !== 7 || !segments[4] || !segments[6]) return route.fallback();
    const date = segments[4] ?? '';
    const recipeId = segments[6] ?? '';
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const validDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const parsed = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(parsed.getTime()) && toDateStr(parsed) === value;
    };
    if (!validDate(date) || !uuidPattern.test(recipeId)) {
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid date or recipeId.' },
      });
    }
    const body =
      method === 'PUT'
        ? (route.request().postDataJSON() as {
            occurrenceId?: unknown;
            headline?: unknown;
          } | null)
        : null;
    const occurrenceId =
      method === 'PUT' ? body?.occurrenceId : url.searchParams.get('occurrenceId');
    if (
      typeof occurrenceId !== 'string' ||
      !uuidPattern.test(occurrenceId) ||
      (method === 'PUT' &&
        body?.headline !== undefined &&
        body?.headline !== null &&
        typeof body?.headline !== 'boolean')
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid occurrenceId or request body.' },
      });
    }

    if (method === 'PUT' && !ctx.isKnownRecipe(recipeId)) {
      return ctx.fulfill(route, {
        status: 404,
        json: { message: 'Recipe not found.' },
      });
    }

    const entry = ctx.scheduleEntries.get(date);
    const isHostingEntry = entry?.plan?.kind === 'hosting';
    const hostingPlan = isHostingEntry ? (entry!.plan as HostingPlanDto) : null;
    const hostingOccasion =
      isHostingEntry && hostingPlan?.occasionId
        ? ctx.hostingOccasions.get(String(hostingPlan.occasionId))
        : undefined;
    const existingDishes: SupperDishDto[] | null =
      entry?.plan?.kind === 'meal' &&
      'dishes' in entry.plan &&
      Array.isArray((entry.plan as MealPlan).dishes)
        ? ((entry.plan as MealPlan).dishes ?? [])
        : isHostingEntry && hostingPlan?.status === 'chosen' && Array.isArray(hostingPlan.dishes)
          ? (hostingPlan.dishes as SupperDishDto[])
          : null;
    const fullyPrepared =
      Boolean(entry?.preparation) ||
      entry?.status === 2 ||
      (existingDishes !== null &&
        existingDishes.length > 0 &&
        existingDishes.every((dish: any) => Boolean(dish.preparation)));

    if (
      date < ctx.scheduleCalendar.today ||
      !entry ||
      !existingDishes ||
      existingDishes.length === 0 ||
      entry.status === 3 ||
      entry.status === 4 ||
      fullyPrepared ||
      ctx.entryOccurrenceId(entry) !== occurrenceId
    ) {
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'That supper cannot be updated.' },
      });
    }

    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const buildDayDto = (targetDate: string, targetEntry: MockScheduleEntry) => ({
      day: weekdayNames[new Date(`${targetDate}T00:00:00Z`).getUTCDay()] ?? 'Mon',
      date: targetDate,
      plan: targetEntry.plan,
      status: targetEntry.status,
      occurrenceId: ctx.entryOccurrenceId(targetEntry),
      preparation: targetEntry.preparation ?? null,
      removalToken: ctx.removalToken(targetDate, targetEntry),
    });

    let mutated = false;
    if (method === 'PUT') {
      const promoteToHeadline = body?.headline === true;
      if (isHostingEntry && promoteToHeadline) {
        return ctx.fulfill(route, {
          status: 409,
          json: {
            message:
              'Cannot replace or promote the Chosen hosting headline here. Use Change dish instead.',
          },
        });
      }
      const existingIndex = existingDishes.findIndex((dish) => dish.recipe?.id === recipeId);
      if (existingIndex >= 0) {
        if (!isHostingEntry && promoteToHeadline && existingIndex !== 0) {
          const target = existingDishes[existingIndex]!;
          const remaining = existingDishes.filter((_, i) => i !== existingIndex);
          entry.plan = {
            kind: 'meal',
            dishes: [target, ...sortMockDishesByCourse(remaining)],
          } as MealPlan;
          mutated = true;
        }
      } else {
        const fullRecipe = builders.recipe({
          id: recipeId,
          ...ctx.recipeUpdates.get(recipeId),
        });
        const scheduleRecipe = builders.scheduleRecipe({
          id: recipeId,
          name: fullRecipe.name ?? 'Planned recipe',
          image: fullRecipe.imageUrl ?? `/api/recipes/${recipeId}/hero`,
          description: fullRecipe.description ?? null,
          ingredients: fullRecipe.ingredients ?? [],
          totalTime: fullRecipe.totalTime ?? null,
        });
        const role = deriveMockDishRole(fullRecipe.mealTypes);
        const newDish: SupperDishDto = { role, recipe: scheduleRecipe, preparation: null };
        const currentHeadline = existingDishes[0]!;
        const promoteAuto =
          !isHostingEntry &&
          (promoteToHeadline || (currentHeadline.role !== 'main' && role === 'main'));
        const nextDishes = promoteAuto
          ? [newDish, ...sortMockDishesByCourse(existingDishes)]
          : [currentHeadline, ...sortMockDishesByCourse([...existingDishes.slice(1), newDish])];
        if (isHostingEntry) {
          if (hostingOccasion) {
            hostingOccasion.dishes = nextDishes;
            hostingOccasion.version++;
            entry.plan = hosting.buildHostingPlan(hostingOccasion) as unknown as SupperPlanDto;
          } else {
            entry.plan = {
              ...hostingPlan!,
              dishes: nextDishes,
            } as unknown as SupperPlanDto;
          }
        } else {
          entry.plan = {
            kind: 'meal',
            dishes: nextDishes,
          } as MealPlan;
        }
        mutated = true;
      }
    } else {
      const existingIndex = existingDishes.findIndex((dish) => dish.recipe?.id === recipeId);
      if (existingIndex < 0) {
        return ctx.fulfill(route, {
          status: 404,
          json: { message: 'Dish not found on this supper.' },
        });
      }
      if (isHostingEntry && existingIndex === 0) {
        return ctx.fulfill(route, {
          status: 409,
          json: {
            message:
              'Cannot remove the Chosen hosting headline dish. Use Change dish or cancel hosting instead.',
          },
        });
      }
      if (existingDishes.length <= 1) {
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Cannot remove the last dish of a supper.' },
        });
      }
      const remaining = existingDishes.filter((_, i) => i !== existingIndex);
      if (existingIndex > 0) {
        const nextDishes = [remaining[0]!, ...sortMockDishesByCourse(remaining.slice(1))];
        if (isHostingEntry) {
          if (hostingOccasion) {
            hostingOccasion.dishes = nextDishes;
            hostingOccasion.version++;
            entry.plan = hosting.buildHostingPlan(hostingOccasion) as unknown as SupperPlanDto;
          } else {
            entry.plan = {
              ...hostingPlan!,
              dishes: nextDishes,
            } as unknown as SupperPlanDto;
          }
        } else {
          entry.plan = {
            kind: 'meal',
            dishes: nextDishes,
          } as MealPlan;
        }
      } else {
        const nextMainIndex = remaining.findIndex((dish) => dish.role === 'main');
        if (nextMainIndex >= 0) {
          const headline = remaining[nextMainIndex]!;
          const rest = remaining.filter((_, i) => i !== nextMainIndex);
          entry.plan = {
            kind: 'meal',
            dishes: [headline, ...sortMockDishesByCourse(rest)],
          } as MealPlan;
        } else {
          entry.plan = {
            kind: 'meal',
            dishes: sortMockDishesByCourse(remaining),
          } as MealPlan;
        }
      }
      mutated = true;
    }

    if (mutated) {
      ctx.scheduleRevision++;
      ctx.servingMock.calendarChanged([date], ctx.scheduleCalendar.referenceWeekStartDate);
    }

    await ctx.fulfill(route, {
      status: 200,
      json: { data: buildDayDto(date, entry) },
    });

    if (mutated) {
      await ctx.emitSchedule(
        Math.floor(
          (Date.parse(date) - Date.parse(ctx.scheduleCalendar.referenceWeekStartDate)) /
            (7 * 86400000)
        ),
        ctx.scheduleCalendar.referenceWeekStartDate
      );
    }
  });

  await page.route('**/api/schedule/day/*/prepare', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const date = new URL(route.request().url()).pathname.split('/')[4] ?? '';
    const body = route.request().postDataJSON();
    if (
      !body?.recipeId ||
      !body.expectedOccurrenceId ||
      !/^v1\./.test(body.expectedPlanToken ?? '') ||
      !/^[A-F0-9]{64}$/.test(body.expectedServingVersion ?? '')
    )
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Capture the saved supper and displayed quantities.' },
      });
    const entry = ctx.scheduleEntries.get(date);
    const snapshot = ctx
      .makeSchedule(0, ctx.addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7)))
      .days.find((day) => day.date === date);
    const conflict = () =>
      ctx.fulfill(route, {
        status: 409,
        json: { message: 'This supper or its quantities changed.' },
      });
    const dishes =
      entry?.plan?.kind === 'meal' || entry?.plan?.kind === 'hosting'
        ? ((entry.plan as { dishes?: SupperDishDto[] | null }).dishes ?? [])
        : [];
    const targetDish = dishes.find((d) => d.recipe?.id === body.recipeId);
    if (!entry || !targetDish || snapshot?.occurrenceId !== body.expectedOccurrenceId)
      return conflict();
    const existingDishPrep =
      targetDish.preparation ??
      (entry.preparation
        ? {
            preparedOn: entry.preparation.preparedOn,
            preparedAtUtc: entry.preparation.preparedAtUtc,
          }
        : null);
    const alreadyPrepared = !!existingDishPrep;
    if (existingDishPrep) {
      if (
        dishes.length <= 1 &&
        entry.preparation &&
        entry.preparation.servingVersion !== body.expectedServingVersion
      )
        return conflict();
    } else {
      const displayed = ctx.servingMock.preparationContext(date, body.recipeId);
      if (
        ![0, 1].includes(entry.status) ||
        displayed.preparationServingVersion !== body.expectedServingVersion
      )
        return conflict();
      targetDish.preparation = {
        preparedOn: ctx.scheduleCalendar.today as any,
        preparedAtUtc: ctx.scheduleCalendar.capturedAtUtc as any,
      };
      if (entry.plan?.kind === 'hosting') {
        const occId = String((entry.plan as any).occasionId ?? '');
        const hostOcc = ctx.hostingOccasions.get(occId);
        const occDish = hostOcc?.dishes.find((d) => d.recipe?.id === body.recipeId);
        if (occDish) {
          occDish.preparation = { ...targetDish.preparation };
        }
      }
      if (dishes.every((d) => !!d.preparation)) {
        entry.preparation = {
          preparedOn: ctx.scheduleCalendar.today,
          preparedAtUtc: ctx.scheduleCalendar.capturedAtUtc,
          servings: displayed.targetServings,
          originalServings: displayed.baseServings,
          portionContext: displayed.targetServings == null ? 'original' : 'dated',
          planToken: body.expectedPlanToken,
          servingVersion: body.expectedServingVersion,
        };
        entry.status = 2;
      }
      ctx.scheduleRevision++;
    }
    const lostReply = ctx.recoveryOptions.schedulePreparationReplyLost?.() ?? false;
    await ctx.fulfill(route, {
      ...(lostReply ? { status: 504 } : {}),
      json: {
        data: {
          occurrenceId: body.expectedOccurrenceId,
          recipeId: body.recipeId,
          supperDate: date,
          dishPreparation: targetDish.preparation ?? existingDishPrep,
          alreadyPrepared,
          preparation: entry.preparation ?? null,
        },
      },
    });
    if (alreadyPrepared || ctx.recoveryOptions.schedulePostCommitFailure?.('prepare')) return;
    await ctx.emitSchedule(
      Math.floor(
        (Date.parse(date) - Date.parse(ctx.scheduleCalendar.referenceWeekStartDate)) / 604800000
      ),
      ctx.scheduleCalendar.referenceWeekStartDate
    );
  });

  await page.route(
    (url) => /^\/api\/schedule\/day\/[^/]+\/validate$/.test(url.pathname),
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const date = new URL(route.request().url()).pathname.split('/')[4] ?? '';
      const body = route.request().postDataJSON();
      const previous = ctx.scheduleEntries.get(date);
      const previousRecipe = dayRecipe(previous);
      if (previous?.plan?.kind === 'hosting') {
        const hostingPlan = previous.plan as HostingPlanDto;
        if (
          body.status === 3 ||
          body.replaceRecipe === true ||
          body.nonCooking ||
          hostingPlan.status !== 'chosen'
        ) {
          return ctx.fulfill(route, {
            status: 409,
            json: {
              status: 409,
              message: 'Hosting occasions cannot be replaced by non-cooking plans.',
            },
          });
        }
      }
      if (body.replaceRecipe === true) {
        const kind = body.nonCooking?.kind;
        const raw = body.nonCooking?.customLabel;
        const trimmed = typeof raw === 'string' ? raw.trim() : null;
        if (
          body.status !== 3 ||
          (kind !== 'order_in' && kind !== 'eating_out' && kind !== 'custom') ||
          (raw != null && typeof raw !== 'string') ||
          (kind === 'custom' && !trimmed) ||
          (trimmed && [...trimmed].length > 80)
        )
          return ctx.fulfill(route, {
            status: 400,
            json: {
              status: 400,
              message: 'Replacing a recipe requires status 3 and a valid non-cooking plan.',
            },
          });
        if (previous && (previous.preparation || previous.status === 2 || previous.status === 4))
          return ctx.fulfill(route, {
            status: 409,
            json: { status: 409, message: 'Day occupied' },
          });
      } else if (body.nonCooking && previous && (previousRecipe || previous.status !== 3))
        return ctx.fulfill(route, { status: 409, json: { status: 409, message: 'Day occupied' } });
      const viewedId = body.recipeId ?? previousRecipe?.id;
      if (body.status === 2) {
        const knownRecipe = Object.entries(MOCK_IDS).some(
          ([key, id]) => key.startsWith('RECIPE_') && id === viewedId
        );
        if (!knownRecipe)
          return ctx.fulfill(route, { status: 404, json: { message: 'Recipe not found' } });
      }
      const mealMarkedCooked = body.status === 2 && previousRecipe?.id === viewedId;
      if (mealMarkedCooked && previous?.preparation)
        return ctx.fulfill(route, {
          json: { data: { message: 'Cooking status updated', mealMarkedCooked: true } },
        });
      if (body.status !== 2 || mealMarkedCooked) {
        const replacingWithNonCooking = body.replaceRecipe === true && body.nonCooking;
        const normalizedNonCooking = body.nonCooking
          ? {
              kind: body.nonCooking.kind,
              customLabel:
                typeof body.nonCooking.customLabel === 'string'
                  ? body.nonCooking.customLabel.trim() || null
                  : null,
            }
          : null;
        const nextRecipe = replacingWithNonCooking ? null : previousRecipe;
        const nextNonCooking =
          body.status === 3 && (replacingWithNonCooking || !previousRecipe)
            ? (normalizedNonCooking ??
              planNonCooking(previous?.plan) ?? { kind: 'order_in', customLabel: null })
            : null;
        const entry: MockScheduleEntry = {
          ...(previous?.preparation && !replacingWithNonCooking
            ? { preparation: previous.preparation }
            : {}),
          plan:
            !replacingWithNonCooking &&
            (previous?.plan?.kind === 'meal' || previous?.plan?.kind === 'hosting')
              ? previous.plan
              : deriveSupperPlan({
                  recipe: nextRecipe,
                  status: body.status,
                  nonCooking: nextNonCooking,
                }),
          status: body.status,
        };
        if (previous && ctx.entryIds.has(previous))
          ctx.entryIds.set(entry, ctx.entryIds.get(previous)!);
        ctx.scheduleEntries.set(date, entry);
        ctx.scheduleRevision++;
        ctx.servingMock.calendarChanged([date], ctx.scheduleCalendar.referenceWeekStartDate);
      }
      await ctx.fulfill(route, {
        json: { data: { message: 'Cooking status updated', mealMarkedCooked } },
      });
      const entry = ctx.scheduleEntries.get(date);
      if (body.status !== 2 || mealMarkedCooked)
        await page.evaluate(
          (payload) => {
            const source = (window as any).__sseSource as EventSource | undefined;
            source?.dispatchEvent(
              new MessageEvent('slot_updated', { data: JSON.stringify(payload) })
            );
          },
          {
            date,
            plan:
              entry?.plan ??
              deriveSupperPlan({
                recipe: null,
                status: body.status,
                nonCooking: null,
              }),
            status: body.status,
            occurrenceId:
              ctx
                .makeSchedule(
                  0,
                  ctx.addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7))
                )
                .days.find((day) => day.date === date)?.occurrenceId ?? null,
            preparation: entry?.preparation ?? null,
            revision: ctx.scheduleRevision,
          }
        );
      await ctx.emitSession();
    }
  );

  await page.route('**/api/schedule/*/smart-defaults**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const reference = ctx.readReference(url);
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const offset = Number(url.pathname.split('/')[3]);
    await ctx.fulfill(route, { json: { data: ctx.readSmartDefaults(offset, reference) } });
  });
}
