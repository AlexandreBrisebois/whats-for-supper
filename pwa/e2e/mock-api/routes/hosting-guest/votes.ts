import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting/helpers';
import type { HostingGuestVoteResultDto } from '../../../../src/lib/api/generated/models/index';

export async function registerHostingGuestVoteRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/hosting/guest/*/votes/*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 7 || segments[3] !== 'guest' || segments[5] !== 'votes') {
      return route.fallback();
    }
    if (route.request().method() !== 'PUT') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const token = decodeURIComponent(segments[4] ?? '');
    const recipeId = segments[6] ?? '';
    const body = route.request().postDataJSON() as {
      vote?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !hosting.hostingUuidPattern.test(recipeId) ||
      !body ||
      (body.vote !== 'like' && body.vote !== 'pass') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_VOTE',
          message: 'Valid vote and mutationId are required.',
        },
      });
    }

    const ownerResolution = hosting.resolveGuestOwnerToken(token);
    if (!ownerResolution.ok) {
      return ctx.fulfill(route, { status: 410, json: ownerResolution.json });
    }
    const { occasion, owner } = ownerResolution;

    const headers = hosting.hostingRequestHeaders(route);
    const grantHeader = headers['x-hosting-grant'];
    const isBorrowedTurn = grantHeader !== undefined;
    let participant = owner;
    if (isBorrowedTurn) {
      const target = hosting.resolveHandoffGrant(occasion, owner, grantHeader);
      if (!target) {
        return ctx.fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'INVALID_HANDOFF_GRANT',
            message: 'Invalid or expired borrowed-turn grant.',
          },
        });
      }
      participant = target;
    }

    if (occasion.status === 'chosen') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CHOSEN',
          message: 'The menu is already set.',
          currentStatus: 'chosen',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const live = hosting.liveShortlistOf(occasion);
    const shortlistItem = live.find(
      (item) => item.recipeId.toLowerCase() === recipeId.toLowerCase()
    );
    if (!shortlistItem) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'DISH_NOT_ON_SHORTLIST',
          message: 'Dish is not on the shortlist.',
        },
      });
    }

    const mutationKey = `vote:${occasion.id}:${participant.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingGuestVoteResultDto },
      });
    }

    if (!isBorrowedTurn) {
      if (participant.firstOpenedAt == null) {
        participant.firstOpenedAt = new Date().toISOString();
      }
      if (participant.issuedForDate == null) {
        participant.issuedForDate = occasion.supperDate;
      }
    }

    const participantVotes = (occasion.votes[participant.id] ??= {});
    const prevStatus = hosting.hostingParticipantStatus(occasion, participant);
    participantVotes[shortlistItem.recipeId] = body.vote;
    if (
      live.length > 0 &&
      live.every((item) => participantVotes[item.recipeId] != null) &&
      participant.completedAt == null
    ) {
      participant.completedAt = new Date().toISOString();
    }
    const nextStatus = hosting.hostingParticipantStatus(occasion, participant);
    const scheduleChanged = prevStatus !== nextStatus;
    occasion.version++;
    if (scheduleChanged) {
      ctx.scheduleRevision++;
      hosting.syncHostingScheduleEntry(occasion);
    }

    const resultDto: HostingGuestVoteResultDto = {
      recipeId: shortlistItem.recipeId as any,
      vote: body.vote as any,
      hasCompletedOnce: participant.completedAt != null,
    };
    ctx.hostingMutationOutcomes.set(mutationKey, resultDto);

    await ctx.fulfill(route, { status: 200, json: { data: resultDto } });
    await hosting.emitHostingUpdated(occasion, scheduleChanged);
  });
}
