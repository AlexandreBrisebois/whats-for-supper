import type { HostingParticipantVotesDto } from '../../../../src/lib/api/generated/models/index';
import type { MockCommonContext, MockHostingVote } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import { respondError, respondOccasionNotFound, respondOverview } from './responses';

export async function registerVoteRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 5g. GET /api/hosting/{id}/votes?participantId= and POST /api/hosting/{id}/votes
  await page.route('**/api/hosting/*/votes*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'votes') return route.fallback();
    const method = route.request().method();
    if (method !== 'GET' && method !== 'POST') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);

    const id = segments[3] ?? '';
    const occasion = ctx.hostingOccasions.get(id);

    if (method === 'GET') {
      const url = new URL(route.request().url());
      const participantId = url.searchParams.get('participantId') ?? '';
      if (!hosting.hostingUuidPattern.test(participantId)) {
        return respondError(
          ctx,
          route,
          400,
          'INVALID_PARTICIPANT_ID',
          'Valid participantId is required.'
        );
      }
      if (!occasion) {
        return respondOccasionNotFound(ctx, route);
      }
      const participant = occasion.participants.find(
        (p) =>
          p.id.toLowerCase() === participantId.toLowerCase() &&
          p.active &&
          p.kind === 'household' &&
          p.included &&
          hosting.isLiveHouseholdParticipant(p)
      );
      if (!participant) {
        return respondError(
          ctx,
          route,
          404,
          'PARTICIPANT_NOT_FOUND',
          'Occasion or included household participant not found.'
        );
      }
      const live = hosting.liveShortlistOf(occasion);
      const rawVotes = occasion.votes[participant.id] ?? {};
      const votes: Record<string, MockHostingVote> = {};
      for (const item of live) {
        const v = rawVotes[item.recipeId];
        if (v) votes[item.recipeId] = v;
      }
      const dto: HostingParticipantVotesDto = {
        participantId: participant.id as any,
        displayName: hosting.liveParticipantName(participant),
        votes: votes as any,
      };
      return ctx.fulfill(route, { status: 200, json: { data: dto } });
    }

    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);
    const body = route.request().postDataJSON() as {
      participantId?: unknown;
      recipeId?: unknown;
      vote?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.participantId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.participantId) ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      (body.vote !== 'like' && body.vote !== 'pass') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_VOTE',
        'Valid participantId, recipeId, vote, and mutationId are required.'
      );
    }

    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `household-vote:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status !== 'open') {
      return respondError(
        ctx,
        route,
        409,
        occasion.status === 'chosen' ? 'OCCASION_CHOSEN' : 'OCCASION_CANCELLED',
        occasion.status === 'chosen' ? 'The menu is already set.' : 'Occasion is cancelled.',
        {
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    const participant = occasion.participants.find(
      (p) =>
        p.id.toLowerCase() === (body.participantId as string).toLowerCase() &&
        p.active &&
        p.kind === 'household' &&
        p.included &&
        hosting.isLiveHouseholdParticipant(p)
    );
    if (!participant) {
      return respondError(
        ctx,
        route,
        404,
        'PARTICIPANT_NOT_FOUND',
        'Occasion or included household participant not found.'
      );
    }

    const live = hosting.liveShortlistOf(occasion);
    const shortlistItem = live.find(
      (item) => item.recipeId.toLowerCase() === (body.recipeId as string).toLowerCase()
    );
    if (!shortlistItem) {
      return respondError(
        ctx,
        route,
        404,
        'DISH_NOT_ON_SHORTLIST',
        'Dish is not on the live shortlist.'
      );
    }

    const participantVotes = (occasion.votes[participant.id] ??= {});
    participantVotes[shortlistItem.recipeId] = body.vote;
    if (
      live.length > 0 &&
      live.every((item) => participantVotes[item.recipeId] != null) &&
      participant.completedAt == null
    ) {
      participant.completedAt = new Date().toISOString();
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });
}
