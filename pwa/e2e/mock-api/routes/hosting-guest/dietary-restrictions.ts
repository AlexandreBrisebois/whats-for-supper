import type { MockCommonContext } from '../../context';
import type { HostingHelpers } from '../../hosting/helpers';
import { parseDietaryNote } from './dietary-note';
import type { HostingGuestDietaryResultDto } from '../../../../src/lib/api/generated/models/index';

export async function registerHostingDietaryRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/hosting/guest/*/dietary-restrictions', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (
      segments.length !== 6 ||
      segments[3] !== 'guest' ||
      segments[5] !== 'dietary-restrictions'
    ) {
      return route.fallback();
    }
    if (route.request().method() !== 'PUT') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const token = decodeURIComponent(segments[4] ?? '');
    const body = route.request().postDataJSON() as {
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

    const headers = hosting.hostingRequestHeaders(route);
    const grantHeader = headers['x-hosting-grant'];
    const isBorrowedTurn = grantHeader !== undefined;
    let target = owner;
    if (isBorrowedTurn) {
      const resolvedTarget = hosting.resolveHandoffGrant(occasion, owner, grantHeader);
      if (!resolvedTarget) {
        return ctx.fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'INVALID_HANDOFF_GRANT',
            message: 'Invalid or expired borrowed-turn grant.',
          },
        });
      }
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
      target = resolvedTarget;
    }

    const mutationKey = `guest-dietary:${occasion.id}:${target.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: {
          data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingGuestDietaryResultDto,
        },
      });
    }

    if (isBorrowedTurn && target.dietaryRestrictions != null && target.dietaryRestrictions !== '') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'DIETARY_ALREADY_RECORDED',
          message: 'Dietary restrictions are already recorded for this guest.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    target.dietaryRestrictions = note;
    target.dietaryRestrictionsFrom = null;
    target.dietaryRestrictionsUpdatedAt = note ? new Date().toISOString() : null;
    occasion.version++;

    const resultDto: HostingGuestDietaryResultDto = {
      dietaryRestrictions: target.dietaryRestrictions,
    };
    ctx.hostingMutationOutcomes.set(mutationKey, resultDto);

    await ctx.fulfill(route, { status: 200, json: { data: resultDto } });
    await hosting.emitHostingUpdated(occasion, false);
  });
}
