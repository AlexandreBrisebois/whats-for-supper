import type { MockCommonContext } from '../context';
import type { HostingHelpers } from '../hosting-helpers';
import { registerRecipeCrudRoutes } from './recipes/crud';
import { registerRecipeImportReportRoutes } from './recipes/import-report';
import { registerRecipeMediaRoutes } from './recipes/media';
import { registerRecipeSearchRoutes } from './recipes/search';
import { registerRecipeShareRoutes } from './recipes/share';

export async function registerRecipeRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  await registerRecipeCrudRoutes(ctx, hosting);
  await registerRecipeSearchRoutes(ctx);
  await registerRecipeMediaRoutes(ctx);
  await registerRecipeShareRoutes(ctx);
  await registerRecipeImportReportRoutes(ctx);
}
