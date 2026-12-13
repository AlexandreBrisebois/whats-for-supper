import type { MockCommonContext } from '../context';
import { registerRecoveryRoutes } from './management/recovery';
import { registerLibraryMaintenanceRoutes } from './management/library';
import { registerDemoManagementRoutes } from './management/demo';
import { registerWorkflowRoutes } from './management/workflows';

export async function registerManagementAndWorkflowRoutes(ctx: MockCommonContext): Promise<void> {
  await registerRecoveryRoutes(ctx);
  await registerLibraryMaintenanceRoutes(ctx);
  await registerDemoManagementRoutes(ctx);
  await registerWorkflowRoutes(ctx);
}
