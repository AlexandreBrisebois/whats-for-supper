import type { MockCommonContext } from '../../../context';

export async function registerScheduleRemovalRoute(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/schedule/day/*/remove**', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const url = new URL(route.request().url());
    const date = url.pathname.split('/')[4] ?? '';
    if (url.searchParams.has('expectedPlanToken')) {
      const expected = url.searchParams.get('expectedPlanToken')!;
      if (!/^v1\.[A-Za-z0-9_-]{43}$/.test(expected))
        return ctx.fulfill(route, { status: 400, json: { message: 'Invalid expectedPlanToken.' } });
      const entry = ctx.scheduleEntries.get(date);
      if (!entry || ctx.removalToken(date, entry) !== expected)
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'That supper plan changed. Refresh it before removing it.' },
        });
    }
    if (ctx.scheduleEntries.get(date)?.plan?.kind === 'hosting') {
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Hosting occasions cannot be removed from the day slot directly.' },
      });
    }
    const removed = ctx.scheduleEntries.delete(date);
    if (removed) {
      ctx.scheduleRevision++;
      ctx.servingMock.calendarChanged(
        [date],
        ctx.scheduleCalendar.referenceWeekStartDate,
        true,
        ctx.recoveryOptions.schedulePostCommitFailure?.('remove')
      );
    }
    if (removed && ctx.recoveryOptions.scheduleRemovalReplyLost?.()) await route.abort('failed');
    else await ctx.fulfill(route, { status: 204 });
    if (removed)
      await ctx.emitSchedule(
        Math.floor(
          (Date.parse(date) - Date.parse(ctx.scheduleCalendar.referenceWeekStartDate)) /
            (7 * 86400000)
        ),
        ctx.scheduleCalendar.referenceWeekStartDate
      );
  });
}
