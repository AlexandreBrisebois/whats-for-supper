import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import {
  type MockHostingParticipant,
  PLUS_ONE_THROTTLE_LIMIT,
  PLUS_ONE_THROTTLE_WINDOW_MS,
} from '../../hosting/types';
import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting/helpers';
import { parseDietaryNote } from './dietary-note';
import type { HostingHandoffGrantDto } from '../../../../src/lib/api/generated/models/index';

export async function registerHostingPlusOneRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/hosting/guest/*/plus-ones', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[3] !== 'guest' || segments[5] !== 'plus-ones') {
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
          code: 'PLUS_ONE_FORBIDDEN_WITH_GRANT',
          message: 'Plus-ones cannot be created from a borrowed-turn grant.',
        },
      });
    }

    const token = decodeURIComponent(segments[4] ?? '');
    const body = route.request().postDataJSON() as {
      name?: unknown;
      dietaryRestrictions?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const nameLen = [...rawName].length;
    if (nameLen < 1 || nameLen > 60) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_GUEST_NAME',
          message: 'Enter a name (1-60 characters)',
        },
      });
    }

    const parsedDietary = parseDietaryNote(body.dietaryRestrictions);
    if (!parsedDietary.ok) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: parsedDietary.code,
          message: parsedDietary.message,
        },
      });
    }
    const note = parsedDietary.note;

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

    const mutationKey = `plus-one:${occasion.id}:${owner.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 201,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingHandoffGrantDto },
      });
    }

    const lowered = rawName.toLowerCase();
    const duplicate = occasion.participants.find(
      (p) => p.active && hosting.liveParticipantName(p).trim().toLowerCase() === lowered
    );
    if (duplicate) {
      const dupName = hosting.liveParticipantName(duplicate).trim();
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'DUPLICATE_PARTICIPANT_NAME',
          message: `${dupName} is already on the list`,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const now = Date.now();
    const throttleKey = `${occasion.id}:${owner.id}`;
    const timestamps = (ctx.plusOneCreationTimes.get(throttleKey) ?? []).filter(
      (t) => t > now - PLUS_ONE_THROTTLE_WINDOW_MS
    );
    if (timestamps.length >= PLUS_ONE_THROTTLE_LIMIT) {
      ctx.plusOneCreationTimes.set(throttleKey, timestamps);
      const retryAfter = Math.max(
        1,
        Math.ceil((timestamps[0]! + PLUS_ONE_THROTTLE_WINDOW_MS - now) / 1000)
      );
      return ctx.fulfill(route, {
        status: 429,
        headers: { 'Retry-After': String(retryAfter) },
        json: {
          status: 429,
          code: 'PLUS_ONE_THROTTLED',
          message: 'Slow down — try again in a moment',
        },
      });
    }
    timestamps.push(now);
    ctx.plusOneCreationTimes.set(throttleKey, timestamps);

    const plusOne: MockHostingParticipant = {
      id: hosting.allocateParticipantId(MOCK_IDS.HOSTING_PARTICIPANT_PLUS_ONE),
      kind: 'guest',
      familyMemberId: null,
      name: rawName,
      included: true,
      addedBy: owner.id,
      active: true,
      tokenVersion: 1,
      firstOpenedAt: null,
      issuedForDate: null,
      completedAt: null,
      dietaryRestrictions: note,
      dietaryRestrictionsFrom: null,
      dietaryRestrictionsUpdatedAt: note ? new Date().toISOString() : null,
    };
    occasion.participants.push(plusOne);
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);

    const grantDto = hosting.issueHandoffGrantForTarget(occasion, owner, plusOne);
    ctx.hostingMutationOutcomes.set(mutationKey, grantDto);

    await ctx.fulfill(route, { status: 201, json: { data: grantDto } });
    await hosting.emitHostingUpdated(occasion, true);
  });
}
