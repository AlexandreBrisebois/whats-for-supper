import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import type { ScheduleDays } from '../../src/lib/api/generated/models/index';
import { builders, deriveSupperPlan } from '../../src/testing/builders';
import { MOCK_IDS } from '../../src/testing/mock-ids';
import { dayRecipe, planNonCooking, syncDayPlan } from './plan-helpers';
import { mockSseWithConnectedSchedule } from './sse';

/** Stateful schedule boundary for non-cooking planner acceptance. */
export async function mockNonCookingSchedule(page: Page, schedule: ScheduleDays) {
  const occurrences = new Map<string, number>();
  let occurrenceSequence = 0;
  let nonCookingRevision = schedule.revision ?? 0;
  schedule.revision = nonCookingRevision;
  const refreshTokens = () => {
    for (const day of schedule.days ?? []) {
      if (!day.date) continue;
      Object.assign(day, syncDayPlan(day));
      delete (day as any).recipe;
      delete (day as any).nonCooking;
      const recipe = dayRecipe(day);
      if (recipe || day.status !== 0 || (day.plan && day.plan.kind !== 'empty')) {
        if (!occurrences.has(day.date)) occurrences.set(day.date, ++occurrenceSequence);
        day.occurrenceId ??=
          `${MOCK_IDS.SUPPER_OCCURRENCE.slice(0, -6)}${String(occurrences.get(day.date)).padStart(6, '0')}` as any;
        day.removalToken =
          'v1.' +
          createHash('sha256')
            .update(
              JSON.stringify({
                occurrence: occurrences.get(day.date),
                date: day.date,
                plan: day.plan,
                status: day.status,
              })
            )
            .digest('base64url');
      } else {
        day.removalToken = null;
        day.occurrenceId = null;
      }
    }
  };
  refreshTokens();
  await mockSseWithConnectedSchedule(page, schedule);
  await page.route('**/api/schedule**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const days = schedule.days ?? [];
    const date = url.pathname.match(/\/day\/([^/]+)\//)?.[1];
    const day = days.find((item) => item.date === date);
    if (url.pathname === '/api/schedule' && method === 'GET') {
      refreshTokens();
      await route.fulfill({ json: { data: schedule } });
      return;
    }
    if (url.pathname.endsWith('/smart-defaults')) {
      await route.fulfill({
        json: {
          data: {
            weekOffset: schedule.weekOffset,
            familySize: 3,
            consensusThreshold: 2,
            preSelectedRecipes: [],
            openSlots: days.flatMap((item, dayIndex) =>
              item.status !== 3 &&
              !dayRecipe(item) &&
              item.plan?.kind !== 'notCooking' &&
              item.plan?.kind !== 'mystery'
                ? [{ dayIndex }]
                : []
            ),
            consensusRecipesCount: 0,
          },
        },
      });
      return;
    }
    if (url.pathname.endsWith('/validate') && method === 'POST' && day) {
      if (dayRecipe(day)) {
        await route.fulfill({ status: 409, json: { status: 409, message: 'Day occupied' } });
        return;
      }
      const body = route.request().postDataJSON();
      day.status = body.status;
      const nextNonCooking = body.nonCooking ??
        planNonCooking(day.plan) ?? { kind: 'order_in', customLabel: null };
      day.plan = deriveSupperPlan({ recipe: null, status: day.status, nonCooking: nextNonCooking });
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({
        json: { data: { message: 'Day validated', mealMarkedCooked: false } },
      });
      return;
    }
    if (url.pathname.endsWith('/remove') && method === 'DELETE' && day) {
      refreshTokens();
      if (url.searchParams.has('expectedPlanToken')) {
        const expected = url.searchParams.get('expectedPlanToken')!;
        if (!/^v1\.[A-Za-z0-9_-]{43}$/.test(expected))
          return route.fulfill({ status: 400, json: { message: 'Invalid expectedPlanToken.' } });
        if (!day.removalToken || day.removalToken !== expected)
          return route.fulfill({ status: 409, json: { message: 'That supper plan changed.' } });
      }
      occurrences.delete(day.date!);
      day.occurrenceId = null;
      day.removalToken = null;
      day.status = 0;
      day.plan = { kind: 'empty' };
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({ status: 204 });
      return;
    }
    if (url.pathname.endsWith('/voting/open') && method === 'POST') {
      schedule.status = 1;
      schedule.locked = false;
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({ json: { data: { message: 'Voting opened' } } });
      return;
    }
    if (url.pathname.endsWith('/lock') && method === 'POST') {
      schedule.status = 2;
      schedule.locked = true;
      for (const item of days) if (item.status !== 3) item.status = 1;
      schedule.revision = ++nonCookingRevision;
      await route.fulfill({ json: { data: { message: 'Schedule locked' } } });
      return;
    }
    if (url.pathname.endsWith('/move') && method === 'POST') {
      const body = route.request().postDataJSON();
      const source = days[body.fromIndex],
        target = days[body.toIndex];
      if (source && target) {
        Object.assign(source, syncDayPlan(source));
        Object.assign(target, syncDayPlan(target));
        delete (source as any).recipe;
        delete (source as any).nonCooking;
        delete (target as any).recipe;
        delete (target as any).nonCooking;
        for (const field of ['plan', 'status', 'occurrenceId'] as const) {
          const value = source[field];
          (source as any)[field] = target[field];
          (target as any)[field] = value;
        }
        schedule.revision = ++nonCookingRevision;
      }
      await route.fulfill({ json: { data: { message: 'Recipe moved' } } });
      return;
    }
    if (url.pathname.endsWith('/assign') && method === 'POST') {
      const body = route.request().postDataJSON();
      const target = days[body.dayIndex];
      if (target) {
        const assigned = builders.scheduleRecipe({ id: body.recipeId });
        target.status = 0;
        target.plan = deriveSupperPlan({ recipe: assigned, status: 0 });
        schedule.revision = ++nonCookingRevision;
      }
      await route.fulfill({
        json: { data: { message: 'Recipe assigned', displacedRecipe: null } },
      });
      return;
    }
    await route.fallback();
  });
  return schedule;
}
