import type { MockCommonContext } from '../context';
import { createHostingViews } from './views';
import { createHostingRequests } from './requests';
import { createHostingAccess } from './access';
import { createHostingLifecycle } from './lifecycle';

export function createHostingHelpers(ctx: MockCommonContext) {
  const views = createHostingViews(ctx);
  const requests = createHostingRequests(ctx);
  const access = createHostingAccess(ctx, views);
  const lifecycle = createHostingLifecycle(ctx, views, access);

  for (const seed of ctx.recoveryOptions.hostingOccasions ?? []) {
    lifecycle.seedHostingOccasion(seed);
  }
  return {
    ...views,
    ...requests,
    ...access,
    ...lifecycle,
  };
}

export type HostingHelpers = ReturnType<typeof createHostingHelpers>;
