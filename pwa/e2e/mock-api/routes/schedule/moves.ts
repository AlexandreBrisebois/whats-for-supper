import type { MockCommonContext } from '../../context';
import { handleTomorrowMove } from './moves/tomorrow';
import { handleDeferMove } from './moves/defer';
import { handleSwapMove } from './moves/swap';
import { registerScheduleRemovalRoute } from './moves/remove';

export async function registerScheduleMoveRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

  await page.route('**/api/schedule/move**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const reference = ctx.readReference(new URL(route.request().url()));
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const body = route.request().postDataJSON();
    if (body.intent === 'tomorrow') return handleTomorrowMove(ctx, route, body, reference);
    if (body.intent === 'defer') return handleDeferMove(ctx, route, body, reference);
    return handleSwapMove(ctx, route, body, reference);
  });

  await registerScheduleRemovalRoute(ctx);
}
