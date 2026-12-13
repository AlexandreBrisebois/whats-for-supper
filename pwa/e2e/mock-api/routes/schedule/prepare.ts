import {
  type HostingPlanDto,
  type SupperDishDto,
} from '../../../../src/lib/api/generated/models/index';
import { deriveSupperPlan } from '../../../../src/testing/builders';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';
import type { MockScheduleEntry } from '../../schedule/state';
import { dayRecipe, planNonCooking } from '../../schedule/plans';

export async function registerSchedulePrepareRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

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
}
