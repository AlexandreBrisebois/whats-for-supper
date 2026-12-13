import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting/helpers';
import type { HostingHandoffGrantDto } from '../../../../src/lib/api/generated/models/index';

export async function registerHostingHandoffRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/hosting/guest/*/handoff', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[3] !== 'guest' || segments[5] !== 'handoff') {
      return route.fallback();
    }
    if (route.request().method() !== 'POST') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const headers = hosting.hostingRequestHeaders(route);
    if (headers['x-hosting-grant'] !== undefined) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'HANDOFF_FORBIDDEN_WITH_GRANT',
          message: 'Handoff cannot be initiated from a borrowed-turn grant.',
        },
      });
    }

    const token = decodeURIComponent(segments[4] ?? '');
    const body = route.request().postDataJSON() as {
      participantId?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.participantId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.participantId) ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_HANDOFF',
          message: 'Valid participantId and mutationId are required.',
        },
      });
    }

    const ownerResolution = hosting.resolveGuestOwnerToken(token);
    if (!ownerResolution.ok) {
      return ctx.fulfill(route, { status: 410, json: ownerResolution.json });
    }
    const { occasion, owner } = ownerResolution;

    if (occasion.status !== 'open') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CHOSEN',
          message: 'The menu is already set.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const mutationKey = `handoff:${occasion.id}:${owner.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingHandoffGrantDto },
      });
    }

    const target = occasion.participants.find(
      (p) => p.id.toLowerCase() === (body.participantId as string).toLowerCase() && p.active
    );
    if (!target) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'PARTICIPANT_NOT_FOUND',
          message: 'Target guest not found.',
        },
      });
    }
    if (target.kind === 'household') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'HANDOFF_HOUSEHOLD_MEMBER',
          message: 'Cannot pass the phone to a household member.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }
    if (target.id === owner.id) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'HANDOFF_SELF',
          message: 'You are already voting as this guest.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }
    if (hosting.hostingParticipantStatus(occasion, target) === 'voted') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'TARGET_ALREADY_VOTED',
          message: 'This guest has already voted on all dishes.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const grantDto = hosting.issueHandoffGrantForTarget(occasion, owner, target);
    ctx.hostingMutationOutcomes.set(mutationKey, grantDto);
    return ctx.fulfill(route, { status: 200, json: { data: grantDto } });
  });
}
