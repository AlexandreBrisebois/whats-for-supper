import type { Route } from '@playwright/test';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import { REALISTIC_RECIPES } from '../../../../src/testing/realistic-recipes';
import type { MockCommonContext } from '../../context';
import { dayAllRecipes, dayRecipe } from '../../plan-helpers';

export async function registerScheduleWeekRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

  // GET /api/schedule (persisted mock assignments over an empty week) — predicate used to match URLs with query strings (e.g. ?weekOffset=0)
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const url = new URL(route.request().url());
      const reference = ctx.readReference(url);
      if (!reference)
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'referenceWeekStartDate must be a yyyy-MM-dd Monday.' },
        });
      const weekOffset = Number(url.searchParams.get('weekOffset') ?? 0);
      const schedule = ctx.makeSchedule(weekOffset, reference);
      ctx.servingMock.decorateSchedule(schedule);
      await ctx.fulfill(route, { json: { data: schedule } });
    }
  );

  const setWeekStatus = (status: number) => async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const url = new URL(route.request().url());
    const reference = ctx.readReference(url);
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const offset = Number(url.searchParams.get('weekOffset') ?? 0);
    const schedule = ctx.makeSchedule(offset, reference);
    const week = schedule.weekStartDate;
    const requestedRound = url.searchParams.get('votingRoundId');
    const replay =
      status === 2 &&
      ctx.closeReceipts.has(week) &&
      (requestedRound === ctx.closeReceipts.get(week) ||
        (!requestedRound && ctx.weekStatuses.get(week) === 2));
    if (
      !replay &&
      ((ctx.activeRoundWeek && ctx.activeRoundWeek !== week) ||
        (status === 2 &&
          ((requestedRound && requestedRound !== ctx.activeRoundId) ||
            (!requestedRound && ctx.requiresIdentity.has(week)))))
    )
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Voting changed. Refresh the planner.' },
      });
    if (replay) return ctx.fulfill(route, { json: { data: { message: 'Schedule locked' } } });
    if (status === 1) {
      if (ctx.weekStatuses.get(week) === 2) ctx.requiresIdentity.add(week);
      ctx.activeRoundWeek = week;
      ctx.roundIds.set(week, ctx.activeRoundId);
    } else {
      for (const recipeId of new Set([...ctx.liveVotes.values()].map((vote) => vote.recipeId))) {
        const count = [...ctx.liveVotes.values()].filter(
          (vote) => vote.recipeId === recipeId && vote.vote === 1
        ).length;
        const key = `${week}:${recipeId}`;
        if (count)
          ctx.history.set(key, {
            recipeId,
            week,
            count,
            selected: schedule.days.some(
              (day) => dayRecipe(day)?.id === recipeId && [0, 1, 2].includes(day.status)
            ),
          });
        else ctx.history.delete(key);
      }
      ctx.liveVotes.clear();
      ctx.closeReceipts.set(week, ctx.activeRoundId);
      ctx.roundIds.delete(week);
      ctx.activeRoundWeek = null;
      ctx.activeRoundId =
        MOCK_IDS.VOTING_ROUND.slice(0, -12) + String(++ctx.roundSequence).padStart(12, '0');
    }
    ctx.historyGeneration++;
    ctx.scheduleRevision++;
    ctx.weekStatuses.set(schedule.weekStartDate, status);
    if (status === 2)
      for (const day of schedule.days) {
        const entry = ctx.scheduleEntries.get(day.date);
        if (entry && dayRecipe(entry) && entry.status === 0) entry.status = 1;
      }
    await ctx.fulfill(route, {
      json: { data: { message: status === 2 ? 'Schedule locked' : 'Voting opened' } },
    });
    await ctx.emitSchedule(offset, reference);
  };
  await page.route('**/api/schedule/lock**', setWeekStatus(2));
  await page.route('**/api/schedule/voting/open**', setWeekStatus(1));

  await page.route('**/api/schedule/fill-the-gap**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!ctx.readReference(new URL(route.request().url())))
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const url = new URL(route.request().url());
    const schedule = ctx.makeSchedule(
      Number(url.searchParams.get('weekOffset') ?? 0),
      ctx.readReference(url)!
    );
    const assigned = new Set(
      schedule.days.flatMap((day) => dayAllRecipes(day).flatMap((r) => (r.id ? [r.id] : [])))
    );
    const likes = new Map<string, number>();
    for (const vote of ctx.liveVotes.values())
      if (vote.vote === 1) likes.set(vote.recipeId, (likes.get(vote.recipeId) ?? 0) + 1);
    const current = ctx.scheduleCalendar.currentWeekStartDate;
    const cutoff = new Date(Date.parse(current) - 28 * 86400000).toISOString().slice(0, 10);
    const historical = [...ctx.history.values()]
      .filter(
        (row) =>
          !row.selected &&
          row.week >= cutoff &&
          row.week < current &&
          row.week !== ctx.activeRoundWeek
      )
      .map((row) => row.recipeId);
    const ids = [
      ...new Set(
        [...likes.keys()]
          .sort((a, b) => likes.get(b)! - likes.get(a)! || a.localeCompare(b))
          .concat(historical.sort())
      ),
    ]
      .filter((id) => !assigned.has(id))
      .slice(0, 5);
    await ctx.fulfill(route, {
      json: {
        data: ids.map((id) => ({
          id,
          name: REALISTIC_RECIPES[id]?.name ?? 'Mock Recipe',
          image: `/api/recipes/${id}/hero`,
          voteCount: likes.get(id) ?? null,
        })),
      },
    });
  });

  await page.route('**/api/schedule/*/smart-defaults**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const reference = ctx.readReference(url);
    if (!reference)
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Invalid referenceWeekStartDate.' },
      });
    const offset = Number(url.pathname.split('/')[3]);
    await ctx.fulfill(route, { json: { data: ctx.readSmartDefaults(offset, reference) } });
  });
}
