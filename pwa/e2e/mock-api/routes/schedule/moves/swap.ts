import type { Route } from '@playwright/test';
import { dayRecipe } from '../../../schedule/plans';
import type { MockCommonContext } from '../../../context';

export async function handleSwapMove(
  ctx: MockCommonContext,
  route: Route,
  body: any,
  reference: string
): Promise<void> {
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
  if ((sourceDate && ctx.isActiveHostingDate(sourceDate)) || ctx.isActiveHostingDate(destination)) {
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
}
