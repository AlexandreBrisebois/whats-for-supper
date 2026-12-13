import type { MockCommonContext } from '../context';
import type { HostingHelpers } from '../hosting/helpers';
import { registerHostingInvitationRoute } from './hosting-guest/invitation';
import { registerHostingGuestVoteRoute } from './hosting-guest/votes';
import { registerHostingDietaryRoute } from './hosting-guest/dietary-restrictions';
import { registerHostingHandoffRoute } from './hosting-guest/handoff';
import { registerHostingPlusOneRoute } from './hosting-guest/plus-ones';

export async function registerHostingGuestRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  await registerHostingInvitationRoute(ctx, hosting);
  await registerHostingGuestVoteRoute(ctx, hosting);
  await registerHostingDietaryRoute(ctx, hosting);
  await registerHostingHandoffRoute(ctx, hosting);
  await registerHostingPlusOneRoute(ctx, hosting);
}
