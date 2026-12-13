import type { Route } from '@playwright/test';
import type { MockCommonContext } from '../../context';
import type { MockHostingOccasion } from '../../hosting/types';
import type { HostingHelpers } from '../../hosting/helpers';

export function respondError(
  ctx: MockCommonContext,
  route: Route,
  status: number,
  code: string,
  message: string,
  extra?: Record<string, unknown>
): Promise<void> {
  return ctx.fulfill(route, {
    status,
    json: {
      status,
      code,
      message,
      ...extra,
    },
  });
}

export function respondOccasionNotFound(ctx: MockCommonContext, route: Route): Promise<void> {
  return respondError(ctx, route, 404, 'OCCASION_NOT_FOUND', 'Hosting occasion not found.');
}

export function respondInvalidMutationId(
  ctx: MockCommonContext,
  route: Route,
  message = 'Valid mutationId is required.'
): Promise<void> {
  return respondError(ctx, route, 400, 'INVALID_MUTATION_ID', message);
}

export function respondOccasionConflict(
  ctx: MockCommonContext,
  route: Route,
  hosting: HostingHelpers,
  occasion: MockHostingOccasion,
  code: string,
  message: string
): Promise<void> {
  return respondError(ctx, route, 409, code, message, {
    currentStatus: occasion.status,
    occasionId: occasion.id,
    occasionTitle: hosting.hostingDisplayTitle(occasion.title),
  });
}

export function respondOccasionCancelled(
  ctx: MockCommonContext,
  route: Route,
  hosting: HostingHelpers,
  occasion: MockHostingOccasion,
  message = 'Occasion is cancelled.'
): Promise<void> {
  return respondOccasionConflict(ctx, route, hosting, occasion, 'OCCASION_CANCELLED', message);
}

export function respondOccasionChosen(
  ctx: MockCommonContext,
  route: Route,
  hosting: HostingHelpers,
  occasion: MockHostingOccasion,
  message = 'The menu is already set.'
): Promise<void> {
  return respondOccasionConflict(ctx, route, hosting, occasion, 'OCCASION_CHOSEN', message);
}

export function respondOverview(
  ctx: MockCommonContext,
  route: Route,
  hosting: HostingHelpers,
  occasion: MockHostingOccasion,
  actingMemberId: string | null,
  status = 200
): Promise<void> {
  return ctx.fulfill(route, {
    status,
    json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
  });
}
