import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import {
  respondError,
  respondInvalidMutationId,
  respondOccasionNotFound,
  respondOverview,
} from './responses';

export async function registerCandidateRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 4. POST /api/hosting/{id}/candidates
  await page.route('**/api/hosting/*/candidates', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'candidates') return route.fallback();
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
        'INVALID_CANDIDATE',
        'Valid recipeId and mutationId are required.'
      );
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `candidate:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status !== 'open' && occasion.status !== 'chosen') {
      return respondError(
        ctx,
        route,
        409,
        'OCCASION_LOCKED',
        'Shortlist is locked because the menu is already set or occasion was cancelled.',
        {
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    if (!ctx.isKnownRecipe(body.recipeId)) {
      return respondError(ctx, route, 404, 'RECIPE_NOT_FOUND', 'Recipe not found.');
    }

    const alreadyAdded = occasion.shortlist.some(
      (item) => item.recipeId.toLowerCase() === body.recipeId!.toString().toLowerCase()
    );
    let scheduleChanged = false;
    if (!alreadyAdded) {
      occasion.shortlist.push({
        recipeId: body.recipeId,
        addedAt: new Date().toISOString(),
        addedAfterChosen: occasion.status === 'chosen',
      });
      occasion.version++;
      ctx.scheduleRevision++;
      hosting.syncHostingScheduleEntry(occasion);
      scheduleChanged = true;
    }
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    if (scheduleChanged) {
      await hosting.emitHostingUpdated(occasion, true);
    }
  });

  // 5e. DELETE /api/hosting/{id}/candidates/{recipeId}
  await page.route('**/api/hosting/*/candidates/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[4] !== 'candidates') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const recipeId = segments[5] ?? '';
    const headers = hosting.hostingRequestHeaders(route);
    const mutationId = headers['x-mutation-id'];
    if (mutationId !== undefined && !hosting.hostingUuidPattern.test(mutationId)) {
      return respondInvalidMutationId(ctx, route, 'X-Mutation-Id must be a valid UUID.');
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    if (mutationId) {
      const mutationKey = `candidate-del:${id}:${recipeId}:${mutationId}`;
      if (ctx.hostingMutationOutcomes.has(mutationKey)) {
        return respondOverview(ctx, route, hosting, occasion, actingMemberId);
      }
    }

    if (occasion.status !== 'open' && occasion.status !== 'chosen') {
      return respondError(
        ctx,
        route,
        409,
        'OCCASION_LOCKED',
        'Dishes for this occasion are locked.',
        {
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    if (
      occasion.status === 'chosen' &&
      occasion.chosenRecipeId &&
      occasion.chosenRecipeId.toLowerCase() === recipeId.toLowerCase()
    ) {
      return respondError(
        ctx,
        route,
        409,
        'OCCASION_LOCKED',
        'The active chosen dish cannot be removed. Change the dish first.',
        {
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    const idx = occasion.shortlist.findIndex(
      (item) => item.recipeId.toLowerCase() === recipeId.toLowerCase()
    );
    if (idx < 0) {
      return respondError(
        ctx,
        route,
        404,
        'CANDIDATE_NOT_FOUND',
        'Hosting occasion or shortlisted dish not found.'
      );
    }

    const [removed] = occasion.shortlist.splice(idx, 1);
    if (removed) {
      for (const pVotes of Object.values(occasion.votes)) {
        delete pVotes[removed.recipeId];
      }
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    if (mutationId) {
      ctx.hostingMutationOutcomes.set(`candidate-del:${id}:${recipeId}:${mutationId}`, true);
    }

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });
}
