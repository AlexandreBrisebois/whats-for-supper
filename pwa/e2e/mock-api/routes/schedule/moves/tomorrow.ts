import type { Route } from '@playwright/test';
import { builders, deriveSupperPlan } from '../../../../../src/testing/builders';
import { dayRecipe, planNonCooking } from '../../../schedule/plans';
import type { MockScheduleEntry } from '../../../schedule/state';
import type { MockCommonContext } from '../../../context';
import { normalizeSourceNonCooking } from './source-plan';
import type { SupperPlanDto } from '../../../../../src/lib/api/generated/models/index';

export async function handleTomorrowMove(
  ctx: MockCommonContext,
  route: Route,
  body: any,
  reference: string
): Promise<void> {
  const { page } = ctx;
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
  const movableChain: Array<{ fromDate: string; toDate: string; entry: MockScheduleEntry }> = [];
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
