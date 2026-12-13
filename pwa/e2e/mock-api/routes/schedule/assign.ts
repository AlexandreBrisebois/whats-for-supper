import { type MealPlan } from '../../../../src/lib/api/generated/models/index';
import { builders, deriveSupperPlan } from '../../../../src/testing/builders';
import type { MockCommonContext } from '../../context';
import type { MockScheduleEntry } from '../../schedule/state';
import { dayRecipe, deriveMockDishRole } from '../../schedule/plans';

export async function registerScheduleAssignRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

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
}
