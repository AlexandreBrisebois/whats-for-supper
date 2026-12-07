import type {
  HostingPastGuestsDto,
  HostingPastOccasionDto,
} from '../../../../src/lib/api/generated/models/index';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import {
  respondError,
  respondInvalidMutationId,
  respondOccasionCancelled,
  respondOccasionNotFound,
  respondOverview,
} from './responses';

export async function registerParticipantRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 5b. GET /api/hosting/past-guests
  await page.route('**/api/hosting/past-guests*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 4 || segments[3] !== 'past-guests') return route.fallback();
    if (route.request().method() !== 'GET') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);

    const url = new URL(route.request().url());
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const excludeOccasionId = (url.searchParams.get('excludeOccasionId') ?? '')
      .trim()
      .toLowerCase();

    const matching: HostingPastOccasionDto[] = [...ctx.hostingOccasions.values()]
      .filter((occ) => {
        if (excludeOccasionId && occ.id.toLowerCase() === excludeOccasionId) return false;
        const isPastOrCancelled =
          occ.supperDate < ctx.scheduleCalendar.today || occ.status === 'cancelled';
        if (!isPastOrCancelled) return false;
        if (q && !hosting.hostingDisplayTitle(occ.title).toLowerCase().includes(q)) return false;
        return true;
      })
      .sort(
        (a, b) => b.supperDate.localeCompare(a.supperDate) || b.createdAt.localeCompare(a.createdAt)
      )
      .slice(0, 50)
      .map((occ) => {
        const guests = occ.participants
          .filter((p) => {
            if (p.kind !== 'guest' || !p.active) return false;
            if (occ.status === 'cancelled' && p.addedBy != null) {
              const voteCount = Object.keys(occ.votes[p.id] ?? {}).length;
              if (voteCount === 0) return false;
            }
            return true;
          })
          .map((p) => ({
            name: p.name,
            dietaryRestrictions: p.dietaryRestrictions,
          }));
        return {
          occasionId: occ.id as any,
          title: hosting.hostingDisplayTitle(occ.title),
          supperDate: occ.supperDate as any,
          guestCount: guests.length,
          guests,
        };
      });

    const payload: HostingPastGuestsDto = { occasions: matching };
    return ctx.fulfill(route, { status: 200, json: { data: payload } });
  });

  // 5c. POST /api/hosting/{id}/participants
  await page.route('**/api/hosting/*/participants', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'participants') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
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
      return respondInvalidMutationId(ctx, route);
    }

    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const nameLen = [...rawName].length;
    if (nameLen < 1 || nameLen > 60) {
      return respondError(ctx, route, 400, 'INVALID_GUEST_NAME', 'Enter a name (1-60 characters)');
    }

    if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_DIETARY_RESTRICTIONS',
        'Dietary restrictions must be a string.'
      );
    }
    const dietary =
      typeof body.dietaryRestrictions === 'string' ? body.dietaryRestrictions.trim() || null : null;
    if (dietary && [...dietary].length > 200) {
      return respondError(
        ctx,
        route,
        400,
        'DIETARY_TOO_LONG',
        'Keep dietary restrictions under 200 characters.'
      );
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `participant-add:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status === 'cancelled') {
      return respondOccasionCancelled(ctx, route, hosting, occasion);
    }

    const lowered = rawName.toLowerCase();
    const duplicate = occasion.participants.find(
      (p) => p.active && hosting.liveParticipantName(p).trim().toLowerCase() === lowered
    );
    if (duplicate) {
      const dupName = hosting.liveParticipantName(duplicate).trim();
      return respondError(
        ctx,
        route,
        409,
        'DUPLICATE_PARTICIPANT_NAME',
        `${dupName} is already on the list`,
        {
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    const preferredGuestId =
      lowered === 'grandma'
        ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA
        : lowered === 'grandpa'
          ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA
          : null;
    occasion.participants.push({
      id: hosting.allocateParticipantId(preferredGuestId),
      kind: 'guest',
      familyMemberId: null,
      name: rawName,
      included: true,
      addedBy: null,
      active: true,
      tokenVersion: 1,
      firstOpenedAt: null,
      issuedForDate: null,
      completedAt: null,
      dietaryRestrictions: dietary,
      dietaryRestrictionsFrom: null,
      dietaryRestrictionsUpdatedAt: dietary ? new Date().toISOString() : null,
    });
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5d. DELETE /api/hosting/{id}/participants/{pid}
  await page.route('**/api/hosting/*/participants/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[4] !== 'participants') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const pid = segments[5] ?? '';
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
      const mutationKey = `participant-del:${id}:${pid}:${mutationId}`;
      if (ctx.hostingMutationOutcomes.has(mutationKey)) {
        return respondOverview(ctx, route, hosting, occasion, actingMemberId);
      }
    }

    if (occasion.status === 'cancelled') {
      return respondOccasionCancelled(ctx, route, hosting, occasion);
    }

    const participant = occasion.participants.find(
      (p) => p.id.toLowerCase() === pid.toLowerCase() && p.active
    );
    if (!participant) {
      return respondError(
        ctx,
        route,
        404,
        'PARTICIPANT_NOT_FOUND',
        'Hosting occasion or guest participant not found.'
      );
    }
    if (participant.kind !== 'guest') {
      return respondError(
        ctx,
        route,
        409,
        'PARTICIPANT_NOT_REMOVABLE',
        'Household members cannot be removed as guests.',
        {
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        }
      );
    }

    participant.active = false;
    participant.dietaryRestrictions = null;
    participant.dietaryRestrictionsFrom = null;
    participant.dietaryRestrictionsUpdatedAt = null;
    delete occasion.votes[participant.id];
    for (const [tokenKey, tokenRec] of ctx.hostingGuestTokens.entries()) {
      if (tokenRec.occasionId === occasion.id && tokenRec.participantId === participant.id) {
        ctx.hostingGuestTokens.delete(tokenKey);
      }
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);
    if (mutationId) {
      ctx.hostingMutationOutcomes.set(`participant-del:${id}:${pid}:${mutationId}`, true);
    }

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, true);
  });
}
