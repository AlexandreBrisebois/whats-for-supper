import type { Route } from '@playwright/test';
import { toDateStr, deriveSupperPlan } from '../../../../../src/testing/builders';
import { dayRecipe, planNonCooking } from '../../../schedule/plans';
import type { MockScheduleEntry } from '../../../schedule/state';
import type { MockCommonContext } from '../../../context';
import { normalizeSourceNonCooking } from './source-plan';
import type { SupperPlanDto } from '../../../../../src/lib/api/generated/models/index';

export async function handleDeferMove(
  ctx: MockCommonContext,
  route: Route,
  body: any,
  reference: string
): Promise<void> {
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
    (Date.parse(`${destination}T00:00:00Z`) - Date.parse(`${reference}T00:00:00Z`)) / (7 * 86400000)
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
