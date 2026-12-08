import type { HostingSetupDefaultsDto } from '../../../../src/lib/api/generated/models/index';
import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import {
  respondError,
  respondInvalidMutationId,
  respondOccasionCancelled,
  respondOccasionNotFound,
  respondOverview,
} from './responses';

export async function registerOverviewAndPatchRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 1. GET /api/hosting/{id} and PATCH /api/hosting/{id}
  await page.route('**/api/hosting/*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (
      segments.length !== 4 ||
      segments[3] === 'setup-defaults' ||
      segments[3] === 'past-guests' ||
      segments[3] === 'guest'
    ) {
      return route.fallback();
    }
    const method = route.request().method();
    if (method !== 'GET' && method !== 'PATCH') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    const id = segments[3] ?? '';
    const occasion = ctx.hostingOccasions.get(id);

    if (method === 'GET') {
      if (!occasion) {
        return respondOccasionNotFound(ctx, route);
      }
      const actingMemberId = await hosting.resolveActingMemberId(route);
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);
    const body = route.request().postDataJSON() as {
      title?: unknown;
      toggleFamilyMemberId?: unknown;
      included?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondInvalidMutationId(ctx, route);
    }

    const hasTitle = body.title !== undefined;
    const hasToggle = body.toggleFamilyMemberId !== undefined && body.toggleFamilyMemberId !== null;
    if ((hasTitle && hasToggle) || (!hasTitle && !hasToggle)) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_PATCH',
        'Specify either title or toggleFamilyMemberId.'
      );
    }
    if (!hasToggle && body.included !== undefined && body.included !== null) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_PATCH',
        'toggleFamilyMemberId is required with included.'
      );
    }

    if (hasTitle && body.title !== null) {
      if (typeof body.title !== 'string') {
        return respondError(ctx, route, 400, 'INVALID_TITLE', 'Title must be a string.');
      }
      if ([...body.title.trim()].length > 80) {
        return respondError(ctx, route, 400, 'TITLE_TOO_LONG', 'Keep the name under 80 characters');
      }
    }

    if (hasToggle) {
      if (
        typeof body.toggleFamilyMemberId !== 'string' ||
        !hosting.hostingUuidPattern.test(body.toggleFamilyMemberId) ||
        typeof body.included !== 'boolean'
      ) {
        return respondError(
          ctx,
          route,
          400,
          'INVALID_TOGGLE',
          'Valid toggleFamilyMemberId and boolean included are required.'
        );
      }
    }

    if (!occasion) {
      return respondOccasionNotFound(ctx, route);
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `patch:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return respondOverview(ctx, route, hosting, occasion, actingMemberId);
    }

    if (occasion.status === 'cancelled') {
      return respondOccasionCancelled(ctx, route, hosting, occasion);
    }

    let scheduleChanged = false;
    if (hasTitle) {
      const nextTitle = body.title === null ? '' : (body.title as string).trim();
      if (nextTitle !== occasion.title) {
        occasion.title = nextTitle;
        occasion.version++;
        ctx.scheduleRevision++;
        hosting.syncHostingScheduleEntry(occasion);
        scheduleChanged = true;
      }
    } else if (hasToggle) {
      const memberId = body.toggleFamilyMemberId as string;
      const included = body.included as boolean;
      let participant = occasion.participants.find(
        (p) =>
          p.kind === 'household' &&
          p.active &&
          p.familyMemberId?.toLowerCase() === memberId.toLowerCase()
      );
      if (!participant) {
        const member = ctx.familyMembers.find(
          (m) => m.id?.toLowerCase() === memberId.toLowerCase()
        );
        if (!member || !included) {
          return respondError(
            ctx,
            route,
            404,
            'PARTICIPANT_NOT_FOUND',
            'Occasion or household participant not found.'
          );
        }
        participant = {
          id: hosting.allocateParticipantId(null),
          kind: 'household',
          familyMemberId: member.id ?? memberId,
          name: member.name ?? '',
          included: true,
          addedBy: null,
          active: true,
          tokenVersion: 1,
          firstOpenedAt: null,
          issuedForDate: null,
          completedAt: null,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
          dietaryRestrictionsUpdatedAt: null,
        };
        occasion.participants.push(participant);
        occasion.version++;
        ctx.scheduleRevision++;
        hosting.syncHostingScheduleEntry(occasion);
        hosting.syncOccasionPortions(occasion);
        scheduleChanged = true;
      } else if (participant.included !== included) {
        participant.included = included;
        occasion.version++;
        ctx.scheduleRevision++;
        hosting.syncHostingScheduleEntry(occasion);
        hosting.syncOccasionPortions(occasion);
        scheduleChanged = true;
      }
    }

    ctx.hostingMutationOutcomes.set(mutationKey, true);
    await respondOverview(ctx, route, hosting, occasion, actingMemberId);
    await hosting.emitHostingUpdated(occasion, scheduleChanged);
  });

  // 2. GET /api/hosting/setup-defaults (registered after **/api/hosting/* for LIFO priority)
  await page.route('**/api/hosting/setup-defaults', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    const priorOccasions = [...ctx.hostingOccasions.values()].sort(
      (a, b) => b.supperDate.localeCompare(a.supperDate) || b.createdAt.localeCompare(a.createdAt)
    );
    const defaults: HostingSetupDefaultsDto = {
      members: ctx.familyMembers.map((member) => {
        let rememberedText: string | null = null;
        let rememberedFrom: string | null = null;
        for (const occ of priorOccasions) {
          const match = occ.participants.find(
            (p) =>
              p.kind === 'household' &&
              p.active &&
              p.familyMemberId?.toLowerCase() === (member.id ?? '').toLowerCase() &&
              p.dietaryRestrictions
          );
          if (match?.dietaryRestrictions) {
            rememberedText = match.dietaryRestrictions;
            rememberedFrom = hosting.hostingDisplayTitle(occ.title);
            break;
          }
        }
        return {
          familyMemberId: member.id as any,
          displayName: member.name ?? '',
          dietaryRestrictions: rememberedText,
          dietaryRestrictionsFrom: rememberedFrom,
        };
      }),
    };
    return ctx.fulfill(route, {
      status: 200,
      json: { data: defaults },
    });
  });
}
