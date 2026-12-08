import type { MockCommonContext } from '../context';
import type { HostingHelpers } from '../hosting-helpers';
import { registerScheduleAssignRoutes } from './schedule/assign';
import { registerScheduleDishRoutes } from './schedule/dishes';
import { registerScheduleMoveRoutes } from './schedule/moves';
import { registerSchedulePrepareRoutes } from './schedule/prepare';
import { registerScheduleWeekRoutes } from './schedule/week';

export async function registerScheduleRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  await registerScheduleWeekRoutes(ctx);
  await registerScheduleAssignRoutes(ctx);
  await registerScheduleMoveRoutes(ctx);
  await registerScheduleDishRoutes(ctx, hosting);
  await registerSchedulePrepareRoutes(ctx);
}
