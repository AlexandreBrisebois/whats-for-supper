import type { MockCommonContext } from '../context';
import type { HostingHelpers } from '../hosting-helpers';
import { registerCancelOccasionRoute } from './hosting-host/cancel-occasion';
import { registerCandidateRoutes } from './hosting-host/candidates';
import { registerCreateOccasionRoute } from './hosting-host/create-occasion';
import { registerMenuSelectionRoutes } from './hosting-host/menu-selection';
import { registerMoveDateRoute } from './hosting-host/move-date';
import { registerOverviewAndPatchRoutes } from './hosting-host/overview-and-patch';
import { registerParticipantDetailRoutes } from './hosting-host/participant-details';
import { registerParticipantRoutes } from './hosting-host/participants';
import { registerVoteRoutes } from './hosting-host/votes';

export async function registerHostingHostRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  // Overview & PATCH registers `**/api/hosting/*` first, then `setup-defaults` for LIFO priority.
  // Subsequent modules register more specific routes (including `past-guests`) after `**/api/hosting/*`.
  await registerOverviewAndPatchRoutes(ctx, hosting);
  await registerCreateOccasionRoute(ctx, hosting);
  await registerCandidateRoutes(ctx, hosting);
  await registerParticipantDetailRoutes(ctx, hosting);
  await registerParticipantRoutes(ctx, hosting);
  await registerVoteRoutes(ctx, hosting);
  await registerMenuSelectionRoutes(ctx, hosting);
  await registerCancelOccasionRoute(ctx, hosting);
  await registerMoveDateRoute(ctx, hosting);
}
