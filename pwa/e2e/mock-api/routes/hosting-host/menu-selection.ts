import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import { sortMockDishesByCourse } from '../../plan-helpers';
import {
  respondError,
  respondOccasionCancelled,
  respondOccasionChosen,
  respondOccasionConflict,
  respondOccasionNotFound,
  respondOverview,
} from './responses';

export async function registerMenuSelectionRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 5h. POST /api/hosting/{id}/choose
  await page.route('**/api/hosting/*/choose', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'choose') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      recipeId?: unknown;
      expectedStatus?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      (body.expectedStatus !== 'open' &&
        body.expectedStatus !== 'chosen' &&
        body.expectedStatus !== 'cancelled') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_CHOOSE',
        'Valid recipeId, expectedStatus, and mutationId are required.'
      );
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `choose:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status !== body.expectedStatus || occasion.status !== 'open') {
      if (occasion.status !== body.expectedStatus) {
        return respondOccasionConflict(
          ctx,
          route,
          hosting,
          occasion,
          'STATUS_MISMATCH',
          occasion.status === 'chosen'
            ? 'A winning dish was already chosen.'
            : occasion.status === 'cancelled'
              ? 'This hosting occasion was cancelled.'
              : 'Occasion status changed.'
        );
      }
      return occasion.status === 'chosen'
        ? respondOccasionChosen(ctx, route, hosting, occasion, 'A winning dish was already chosen.')
        : respondOccasionCancelled(
            ctx,
            route,
            hosting,
            occasion,
            'This hosting occasion was cancelled.'
          );
    }

    if (!ctx.isKnownRecipe(body.recipeId)) {
      return respondError(ctx, route, 404, 'RECIPE_NOT_FOUND', 'Recipe not found.');
    }

    occasion.status = 'chosen';
    occasion.chosenRecipeId = body.recipeId;
    occasion.dishes = [hosting.buildHostingSupperDish(body.recipeId)];
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5i. PUT /api/hosting/{id}/dish
  await page.route('**/api/hosting/*/dish', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'dish') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      recipeId?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_DISH',
        'Valid recipeId and mutationId are required.'
      );
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `change-dish:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status !== 'chosen') {
      return occasion.status === 'cancelled'
        ? respondOccasionCancelled(
            ctx,
            route,
            hosting,
            occasion,
            'This hosting occasion was cancelled.'
          )
        : respondOccasionConflict(
            ctx,
            route,
            hosting,
            occasion,
            'OCCASION_NOT_CHOSEN',
            'Choose a winning dish before changing it.'
          );
    }

    if (!ctx.isKnownRecipe(body.recipeId)) {
      return respondError(ctx, route, 404, 'RECIPE_NOT_FOUND', 'Recipe not found.');
    }

    const targetId = body.recipeId;
    const existingIdx = occasion.dishes.findIndex(
      (d) => d.recipe?.id?.toLowerCase() === targetId.toLowerCase()
    );
    if (existingIdx > 0) {
      const promoted = occasion.dishes[existingIdx]!;
      const remaining = occasion.dishes.filter((_, i) => i !== existingIdx);
      occasion.dishes = [promoted, ...sortMockDishesByCourse(remaining)];
    } else if (existingIdx < 0) {
      const newHeadline = hosting.buildHostingSupperDish(targetId);
      const sides = occasion.dishes.slice(1);
      occasion.dishes = [newHeadline, ...sortMockDishesByCourse(sides)];
    }
    occasion.chosenRecipeId = occasion.dishes[0]?.recipe?.id ?? targetId;
    if (
      !occasion.shortlist.some((item) => item.recipeId.toLowerCase() === targetId.toLowerCase())
    ) {
      occasion.shortlist.push({
        recipeId: targetId,
        addedAt: new Date().toISOString(),
        addedAfterChosen: true,
      });
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });
}
