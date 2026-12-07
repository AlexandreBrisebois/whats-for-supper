import type { MealPlan, SupperPlanDto } from '../../../../src/lib/api/generated/models/index';
import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import { respondError, respondOccasionNotFound, respondOverview } from './responses';

export async function registerCancelOccasionRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 5j. POST /api/hosting/{id}/cancel
  await page.route('**/api/hosting/*/cancel', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'cancel') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      expectedStatus?: unknown;
      dishDisposition?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      (body.expectedStatus !== 'open' &&
        body.expectedStatus !== 'chosen' &&
        body.expectedStatus !== 'cancelled') ||
      (body.dishDisposition != null &&
        body.dishDisposition !== 'keep' &&
        body.dishDisposition !== 'clear') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_CANCEL',
        'Valid expectedStatus and mutationId are required.'
      );
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `cancel:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status === 'cancelled' || occasion.status !== body.expectedStatus) {
      return respondError(
        ctx,
        route,
        409,
        occasion.status === 'cancelled' ? 'OCCASION_CANCELLED' : 'STATUS_MISMATCH',
        occasion.status === 'cancelled'
          ? 'This hosting occasion was already cancelled.'
          : 'Occasion status changed.',
        {
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    if (occasion.status === 'chosen') {
      if (body.dishDisposition !== 'keep' && body.dishDisposition !== 'clear') {
        return respondError(
          ctx,
          route,
          400,
          'MISSING_DISH_DISPOSITION',
          'Choose whether to keep or clear the dish.'
        );
      }
      if (body.dishDisposition === 'keep') {
        const existingEntry = ctx.scheduleEntries.get(occasion.supperDate);
        const keptDishes =
          occasion.dishes.length > 0
            ? occasion.dishes.map((d) => ({ ...d }))
            : occasion.chosenRecipeId
              ? [hosting.buildHostingSupperDish(occasion.chosenRecipeId)]
              : [];
        if (keptDishes.length > 0) {
          const mealPlanEntry: MealPlan = { kind: 'meal', dishes: keptDishes };
          if (existingEntry) {
            existingEntry.plan = mealPlanEntry as unknown as SupperPlanDto;
          } else {
            ctx.scheduleEntries.set(occasion.supperDate, {
              plan: mealPlanEntry as unknown as SupperPlanDto,
              status: 0,
            });
          }
        } else {
          ctx.scheduleEntries.delete(occasion.supperDate);
        }
      } else {
        ctx.scheduleEntries.delete(occasion.supperDate);
      }
    } else {
      ctx.scheduleEntries.delete(occasion.supperDate);
    }

    // Retain ctx.hostingGuestTokens rows so guest reads return expired/cancelled (not notActive).
    occasion.status = 'cancelled';
    occasion.chosenRecipeId = null;
    occasion.dishes = [];
    occasion.version++;
    ctx.scheduleRevision++;
    ctx.servingMock.syncHostingDate(occasion.supperDate, null);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });
}
