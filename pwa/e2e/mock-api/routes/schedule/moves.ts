import { type SupperPlanDto } from '../../../../src/lib/api/generated/models/index';
import { builders, deriveSupperPlan, toDateStr } from '../../../../src/testing/builders';
import type { MockCommonContext, MockScheduleEntry } from '../../context';
import { dayRecipe, planNonCooking } from '../../plan-helpers';

export async function registerScheduleMoveRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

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
    if (intent !== 'swap')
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
}
