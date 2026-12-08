import type { HostingParticipantLinkDto } from '../../../../src/lib/api/generated/models/index';
import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import {
  respondError,
  respondInvalidMutationId,
  respondOccasionCancelled,
  respondOccasionNotFound,
  respondOverview,
} from './responses';

export async function registerParticipantDetailRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 5. POST /api/hosting/{id}/participants/{pid}/link
  await page.route('**/api/hosting/*/participants/*/link', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 7 || segments[4] !== 'participants' || segments[6] !== 'link') {
      return route.fallback();
    }
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const pid = segments[5] ?? '';
    const body = route.request().postDataJSON() as { mutationId?: unknown } | null;
    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondInvalidMutationId(ctx, route);
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }
    if (occasion.status === 'cancelled') {
      return respondOccasionCancelled(ctx, route, hosting, occasion);
    }

    const participant = occasion.participants.find((p) => p.id.toLowerCase() === pid.toLowerCase());
    if (
      !participant ||
      !participant.active ||
      !hosting.isLiveHouseholdParticipant(participant) ||
      (participant.kind === 'household' && !participant.included)
    ) {
      return respondError(
        ctx,
        route,
        404,
        'PARTICIPANT_NOT_FOUND',
        'Occasion or active included participant not found.'
      );
    }

    const mutationKey = `link:${id}:${participant.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingParticipantLinkDto },
      });
    }

    const token = hosting.issueDeterministicToken(participant);
    ctx.hostingGuestTokens.set(token, {
      occasionId: occasion.id,
      participantId: participant.id,
      tokenVersion: participant.tokenVersion,
    });
    if (participant.issuedForDate == null) {
      participant.issuedForDate = occasion.supperDate;
    }
    const linkDto: HostingParticipantLinkDto = {
      participantId: participant.id as any,
      token,
      path: `/hosting/${token}`,
    };
    ctx.hostingMutationOutcomes.set(mutationKey, linkDto);
    await ctx.fulfill(route, {
      status: 200,
      json: { data: linkDto },
    });
  });

  // 5f. PUT /api/hosting/{id}/participants/{pid}/dietary-restrictions
  await page.route('**/api/hosting/*/participants/*/dietary-restrictions', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (
      segments.length !== 7 ||
      segments[4] !== 'participants' ||
      segments[6] !== 'dietary-restrictions'
    ) {
      return route.fallback();
    }
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const pid = segments[5] ?? '';
    const body = route.request().postDataJSON() as {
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

    if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_DIETARY_RESTRICTIONS',
        'Dietary restrictions must be a string.'
      );
    }
    const note =
      typeof body.dietaryRestrictions === 'string' ? body.dietaryRestrictions.trim() || null : null;
    if (note && [...note].length > 200) {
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
    const mutationKey = `host-dietary:${id}:${pid}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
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
        'Occasion or active participant not found.'
      );
    }

    participant.dietaryRestrictions = note;
    participant.dietaryRestrictionsFrom = null;
    participant.dietaryRestrictionsUpdatedAt = note ? new Date().toISOString() : null;
    occasion.version++;
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, false);
  });
}
