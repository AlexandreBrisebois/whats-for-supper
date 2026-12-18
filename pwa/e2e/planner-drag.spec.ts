import { test, expect } from './fixtures';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  planHeadlineRecipe,
  planNonCooking,
  mockNonCookingSchedule,
  setupCommonRoutes,
} from './mock-api';

function dragWeek() {
  const schedule = builders.scheduleDays() as unknown as ScheduleDays;
  schedule.days = schedule.days!.map((day, index) => {
    const recipe =
      index < 3
        ? builders.scheduleRecipe({
            id: index === 1 ? MOCK_IDS.RECIPE_TACOS : MOCK_IDS.RECIPE_LASAGNA,
            name: ['Monday Lasagna', 'Tuesday Tacos', 'Repeated Lasagna'][index],
          })
        : null;
    return {
      ...day,
      status: 0,
      plan: builders.supperPlan({ recipe, status: 0 }),
    };
  });
  return schedule;
}

async function openDragWeek(page: import('@playwright/test').Page, schedule = dragWeek()) {
  await page.clock.setSystemTime(new Date('2026-05-04T12:00:00Z'));
  await page.setViewportSize({ width: 900, height: 1100 });
  await mockNonCookingSchedule(page, schedule);
  const moves: Array<{ fromIndex: number; toIndex: number; recipeId: string }> = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/schedule/move')
      moves.push(request.postDataJSON());
  });
  await page.reload();
  await expect(page.getByTestId('day-card-0')).toContainText('Monday Lasagna');
  await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('transform', 'none');
  return { schedule, moves };
}

async function heldMouse(page: import('@playwright/test').Page, index = 0) {
  const handle = page.getByTestId(`day-card-${index}`).getByTestId('planner-drag-handle');
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(handle).toHaveAttribute('data-grabbed', 'true');
  return {
    handle,
    over: async (to: number) => {
      const row = page.getByTestId(`day-card-${to}`);
      const target = (await row.boundingBox())!;
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {
        steps: 15,
      });
      return row;
    },
  };
}

async function liveWeek(page: import('@playwright/test').Page, schedule: unknown) {
  await page.evaluate((schedule) => {
    (window as any).__sseSource.dispatchEvent(
      new MessageEvent('week_updated', {
        data: JSON.stringify({ schedule }),
      })
    );
  }, schedule);
}

test.describe('Supper Planner — Drag & Movement', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await setupCommonRoutes(page);
    await page.context().addCookies([
      {
        name: 'x-family-member-id',
        value: MOCK_IDS.MEMBER_ALEX,
        url: baseURL || 'http://127.0.0.1:3000',
      },
    ]);
    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
  });
  test('always-on hold-to-move lets touch scroll pass and requires a hold before moving', async ({
    page,
    context,
  }) => {
    const { moves } = await openDragWeek(page);
    await page.setViewportSize({ width: 390, height: 600 });
    const handle = page.getByTestId('day-card-0').getByTestId('planner-drag-handle');
    await expect(handle).toHaveAttribute(
      'aria-label',
      'Hold to move. Use the Up and Down arrow keys to move one day.'
    );
    const client = await context.newCDPSession(page);
    await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await handle.scrollIntoViewIfNeeded();
    const box = await handle.boundingBox();
    if (!box) throw new Error('Missing drag handle');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', atY: number) => {
      await client.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x, y: atY }],
      });
    };
    const before = await page.getByTestId('reorder-group').innerText();
    const scrollPosition = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('*')].reduce((sum, element) => sum + element.scrollTop, 0)
      );
    const scrollBefore = await scrollPosition();
    await touch('touchStart', y);
    await touch('touchMove', y - 60);
    await touch('touchEnd', y - 60);
    await expect.poll(scrollPosition).toBeGreaterThan(scrollBefore);
    await expect(handle).toHaveAttribute('data-grabbed', 'false');
    expect(moves).toHaveLength(0);
    expect(await page.getByTestId('reorder-group').innerText()).toBe(before);

    let settled = await scrollPosition();
    await expect
      .poll(
        async () => {
          const current = await scrollPosition();
          const stable = current === settled;
          settled = current;
          return stable;
        },
        { intervals: [150] }
      )
      .toBe(true);
    await handle.scrollIntoViewIfNeeded();
    const heldBox = await handle.boundingBox();
    if (!heldBox) throw new Error('Missing drag handle');
    const heldY = heldBox.y + heldBox.height / 2;
    await touch('touchStart', heldY);
    await expect(handle).toHaveAttribute('data-grabbed', 'true');
    for (let offset = 10; offset <= 100; offset += 10) await touch('touchMove', heldY + offset);
    await touch('touchEnd', heldY + 100);
    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]).toMatchObject({ fromIndex: 0, toIndex: 1, recipeId: MOCK_IDS.RECIPE_LASAGNA });
    await expect(page.getByTestId('day-card-0')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    await page.reload();
    await expect(page.getByTestId('day-card-0')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    expect(moves).toHaveLength(1);
    await client.detach();
  });

  test('fixed date empty destination keeps labels still and commits once', async ({ page }) => {
    await page.clock.setSystemTime(new Date('2026-05-04T12:00:00Z'));
    await page.setViewportSize({ width: 900, height: 1100 });
    const schedule = builders.scheduleDays() as unknown as ScheduleDays;
    schedule.days = schedule.days!.map((day, index) => ({
      ...day,
      status: 0,
      plan: builders.supperPlan({
        recipe:
          index === 0
            ? builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Monday Lasagna' })
            : null,
        status: 0,
      }),
    }));
    await mockNonCookingSchedule(page, schedule);
    const moves: unknown[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/schedule/move')
        moves.push(request.postDataJSON());
    });
    await page.reload();
    const source = page.getByTestId('day-card-0');
    const target = page.getByTestId('day-card-1');
    const date = source.getByTestId('planner-date');
    await expect(date).toBeVisible();
    const handle = source.getByTestId('planner-drag-handle');
    const from = (await handle.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await expect(handle).toHaveAttribute('data-grabbed', 'true');
    await expect(page.getByTestId('planner-drag-preview')).toContainText('Monday Lasagna');
    await expect(page.getByTestId('planner-drag-preview').getByTestId('planner-date')).toHaveCount(
      0
    );
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
    await expect(source).toHaveAttribute('data-drag-source', 'true');
    await expect(target).toHaveAttribute('data-drop-target', 'true');
    expect(moves).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]).toMatchObject({
      weekOffset: 0,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      fromIndex: 0,
      toIndex: 1,
    });
    await expect(source.getByTestId('plan-meal-button')).toBeVisible();
    await expect(target).toContainText('Monday Lasagna');
    await page.reload();
    await expect(source.getByTestId('plan-meal-button')).toBeVisible();
    await expect(target).toContainText('Monday Lasagna');
    expect(moves).toHaveLength(1);
  });

  test('fixed date previews original arrangement across candidates and repeated recipe IDs', async ({
    page,
  }) => {
    const { moves } = await openDragWeek(page);
    const drag = await heldMouse(page, 2);
    await drag.over(1);
    await expect(page.getByTestId('day-card-1')).toContainText('Repeated Lasagna');
    await drag.over(0);
    await expect(page.getByTestId('day-card-0')).toContainText('Repeated Lasagna');
    await expect(page.getByTestId('day-card-1')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-2')).toContainText('Monday Lasagna');
    await expect(
      page.getByTestId('planner-drag-preview').getByTestId('planner-drop-feedback')
    ).toHaveText('Swap meals');
    expect(moves).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    expect(moves[0]).toMatchObject({ fromIndex: 2, toIndex: 0, recipeId: MOCK_IDS.RECIPE_LASAGNA });
    await page.reload();
    await expect(page.getByTestId('day-card-0')).toContainText('Repeated Lasagna');
    await expect(page.getByTestId('day-card-1')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-2')).toContainText('Monday Lasagna');
    expect(moves).toHaveLength(1);
  });

  test('fixed date swaps a recipe with a saved non-cooking plan and retains metadata', async ({
    page,
  }) => {
    const schedule = dragWeek();
    const day1 = schedule.days?.[1];
    if (!day1) throw new Error('Expected schedule day 1');
    Object.assign(day1, {
      status: 3,
      plan: {
        kind: 'notCooking',
        notCooking: { kind: 'custom', customLabel: 'Supper with Grandma' },
      },
    });
    const { moves } = await openDragWeek(page, schedule);
    const drag = await heldMouse(page);
    await drag.over(1);
    await expect(page.getByTestId('day-card-0')).toContainText('Supper with Grandma');
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    expect(moves).toHaveLength(0);
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    await page.reload();
    await expect(page.getByTestId('day-card-0')).toContainText('Supper with Grandma');
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    expect(planNonCooking(schedule.days?.[0]?.plan)).toEqual({
      kind: 'custom',
      customLabel: 'Supper with Grandma',
    });
    expect(schedule.days?.[0]?.status).toBe(3);
    expect(planHeadlineRecipe(schedule.days?.[2]?.plan)?.name).toBe('Repeated Lasagna');
  });

  test('fixed date cancels without a request on Escape', async ({ page }) => {
    const { moves } = await openDragWeek(page);
    const drag = await heldMouse(page);
    await drag.over(1);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('day-card-0').getByTestId('planner-drag-handle')).toHaveAttribute(
      'data-grabbed',
      'false'
    );
    await page.mouse.up();
    await expect(page.getByTestId('planner-drag-preview')).toHaveCount(0);
    await expect(page.getByTestId('day-card-0')).toContainText('Monday Lasagna');
    await expect(page.getByTestId('day-card-1')).toContainText('Tuesday Tacos');
    expect(moves).toHaveLength(0);
  });

  test('fixed date rejection restores original dated content', async ({ page }) => {
    const { moves } = await openDragWeek(page);
    await page.route(
      (url) => url.pathname === '/api/schedule/move',
      (route) => route.fulfill({ status: 409, json: { message: 'Conflict' } })
    );
    const drag = await heldMouse(page);
    await drag.over(1);
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    await expect(page.getByTestId('day-card-0')).toContainText('Monday Lasagna');
    await expect(page.getByTestId('day-card-1')).toContainText('Tuesday Tacos');
    await page.reload();
    await expect(page.getByTestId('day-card-0')).toContainText('Monday Lasagna');
    expect(moves).toHaveLength(1);
  });

  test('fixed date defers live snapshots during drag and an in-flight move', async ({ page }) => {
    const { schedule, moves } = await openDragWeek(page);
    let release!: () => void;
    const heldResponse = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/schedule/move?**', async (route) => {
      await heldResponse;
      await route.fallback();
    });
    const drag = await heldMouse(page);
    await drag.over(1);
    const live = structuredClone(schedule);
    const liveDay3 = live.days?.[3];
    if (!liveDay3) throw new Error('Expected live day 3');
    liveDay3.plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({ name: 'Family update' }),
      status: 0,
    });
    await liveWeek(page, live);
    await expect(page.getByTestId('day-card-3')).not.toContainText('Family update');
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    const confirmed = structuredClone(schedule);
    const confirmedDay3 = confirmed.days?.[3];
    if (!confirmedDay3) throw new Error('Expected confirmed day 3');
    confirmedDay3.plan = liveDay3.plan;
    await liveWeek(page, confirmed);
    await expect(page.getByTestId('day-card-3')).not.toContainText('Family update');
    const scheduleDay3 = schedule.days?.[3];
    if (!scheduleDay3) throw new Error('Expected schedule day 3');
    scheduleDay3.plan = liveDay3.plan;
    release();
    await expect(page.getByTestId('day-card-3')).toContainText('Family update');
    await expect(page.getByTestId('day-card-0')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    expect(moves).toHaveLength(1);
  });
});
