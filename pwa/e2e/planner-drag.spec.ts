import { test, expect } from './fixtures';
import {
  dragWeek,
  openDragWeek,
  heldMouse,
  liveWeek,
  setupPlannerBeforeEach,
} from './helpers/planner-helpers';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  planHeadlineRecipe,
  planNonCooking,
  mockNonCookingSchedule,
} from './mock-api';

test.describe('Supper Planner — Drag & Movement', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await setupPlannerBeforeEach(page, baseURL);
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

    await handle.scrollIntoViewIfNeeded();
    const heldBox = await handle.boundingBox();
    if (!heldBox) throw new Error('Missing drag handle');
    const heldY = heldBox.y + heldBox.height / 2;
    await touch('touchStart', heldY);
    await expect(handle).toHaveAttribute('data-grabbed', 'true');
    // Cross a card midpoint only after activation, then release to commit once.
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
    await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('transform', 'none');
    const dateBox = (await date.boundingBox())!;
    await page
      .getByTestId('reorder-group')
      .locator('..')
      .evaluate((node: HTMLElement) => {
        node.style.willChange = 'transform';
      });
    const handle = source.getByTestId('planner-drag-handle');
    const from = (await handle.boundingBox())!;
    const to = (await target.boundingBox())!;
    const meal = (await source.getByTestId('planner-meal').boundingBox())!;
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
    expect((await date.boundingBox())!.y).toBeCloseTo(dateBox.y, 0);
    const lifted = (await page.getByTestId('planner-drag-preview').boundingBox())!;
    expect(lifted.x).toBeCloseTo(meal.x, 0);
    expect(lifted.y).toBeCloseTo(meal.y + to.y + to.height / 2 - from.y - from.height / 2, 0);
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

  test('drag feedback switches between Move here and Swap meals using original destination contents', async ({
    page,
  }) => {
    const schedule = dragWeek();
    const day2 = schedule.days?.[2];
    if (!day2) throw new Error('Expected schedule day 2');
    Object.assign(day2, {
      status: 3,
      plan: {
        kind: 'notCooking',
        notCooking: { kind: 'custom', customLabel: 'Supper with Grandma' },
      },
    });
    const { moves } = await openDragWeek(page, schedule);
    const drag = await heldMouse(page);
    const feedback = page.getByTestId('planner-drag-preview').getByTestId('planner-drop-feedback');
    await drag.over(3);
    await expect(feedback).toHaveText('Move here');
    await drag.over(1);
    await expect(feedback).toHaveText('Swap meals');
    await drag.over(2);
    await expect(feedback).toHaveText('Swap meals');
    await drag.over(3);
    await expect(feedback).toHaveText('Move here');
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
    await expect(page.getByTestId('day-card-3')).toContainText('Monday Lasagna');
    await expect(page.getByTestId('day-card-1')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-2')).toContainText('Supper with Grandma');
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

  for (const ending of ['source', 'Escape', 'pointercancel', 'outside', 'blur'] as const) {
    test(`fixed date cancels without a request on ${ending}`, async ({ page }) => {
      const { moves } = await openDragWeek(page);
      const drag = await heldMouse(page);
      await drag.over(1);
      if (ending === 'source') await drag.over(0);
      if (ending === 'Escape') await page.keyboard.press('Escape');
      if (ending === 'pointercancel')
        await page.evaluate(() =>
          window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }))
        );
      if (ending === 'outside') await page.mouse.move(1, 1);
      if (ending === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      if (ending === 'Escape')
        await expect(
          page.getByTestId('day-card-0').getByTestId('planner-drag-handle')
        ).toHaveAttribute('data-grabbed', 'false');
      await page.mouse.up();
      await expect(page.getByTestId('planner-drag-preview')).toHaveCount(0);
      await expect(page.getByTestId('day-card-0')).toContainText('Monday Lasagna');
      await expect(page.getByTestId('day-card-1')).toContainText('Tuesday Tacos');
      expect(moves).toHaveLength(0);
    });
  }

  test('fixed date week navigation retires the old gesture', async ({ page }) => {
    const { moves } = await openDragWeek(page);
    const next = builders.scheduleDays(1);
    const nextDay0 = next.days?.[0];
    if (!nextDay0?.date) throw new Error('Expected next week day 0 with date');
    nextDay0.plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({ name: 'Next week supper' }),
      status: 0,
    });
    await page.route(
      (url) => url.pathname === '/api/schedule' && url.searchParams.get('weekOffset') === '1',
      (route) => route.fulfill({ json: { data: next } })
    );
    const drag = await heldMouse(page);
    await drag.over(1);
    await page.getByTestId('next-week').evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.getByTestId('planner-drag-preview')).toHaveCount(0);
    await page.mouse.up();
    await expect(page.getByTestId('day-card-0')).toHaveAttribute('data-date', nextDay0.date);
    await expect(page.getByTestId('day-card-0')).toContainText('Next week supper');
    expect(moves).toHaveLength(0);
  });

  test('fixed date leaving Planner cancels the uncommitted gesture', async ({ page }) => {
    const { moves } = await openDragWeek(page);
    const drag = await heldMouse(page);
    await drag.over(1);
    await page.getByTestId('nav-item-recipes').evaluate((link: HTMLAnchorElement) => link.click());
    await expect(page).toHaveURL(/\/recipes/);
    await expect(page.getByTestId('planner-drag-preview')).toHaveCount(0);
    await page.mouse.up();
    expect(moves).toHaveLength(0);
    await page.getByTestId('nav-item-planner').click();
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

  test('fixed date destination stays visible beside a wrapped overlay without added layout space', async ({
    page,
  }) => {
    const schedule = dragWeek();
    const day0Recipe = planHeadlineRecipe(schedule.days?.[0]?.plan);
    if (!day0Recipe) throw new Error('Expected day 0 recipe');
    day0Recipe.name = 'Monday Lasagna with roasted vegetables and a very long family recipe name';
    await openDragWeek(page, schedule);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('transform', 'none');
    await expect(page.getByTestId('reorder-group').locator('xpath=ancestor::main[1]')).toHaveCSS(
      'padding-left',
      '16px'
    );
    const root = page
      .getByTestId('reorder-group')
      .locator('xpath=ancestor::div[contains(@class,"cookbook-bg")][1]');
    const initialBottomPadding = await root.evaluate(
      (node) => getComputedStyle(node).paddingBottom
    );
    const sourceDate = page.getByTestId('day-card-0').getByTestId('planner-date');
    const dateBox = (await sourceDate.boundingBox())!;
    const drag = await heldMouse(page);
    const row = await drag.over(1);
    const date = row.getByTestId('planner-date');
    await expect(date).toHaveAttribute('data-drop-target', 'true');
    await expect(date.getByTestId('planner-drop-arrow')).toBeVisible();
    expect((await date.boundingBox())!.width).toBe(dateBox.width);
    expect((await date.boundingBox())!.x).toBeCloseTo(dateBox.x, 0);
    await expect(
      page.getByTestId('planner-drag-preview').getByTestId('planner-drop-feedback')
    ).toHaveText('Swap meals');
    await expect(row.getByTestId('planner-drop-feedback')).toHaveCount(0);
    await page.mouse.move(1, 1);
    await expect(page.getByTestId('planner-drop-arrow')).toHaveCount(0);
    await expect(page.getByTestId('planner-drop-feedback')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(root).toHaveCSS('padding-bottom', initialBottomPadding);
    await expect(root).toHaveCSS('min-height', 'auto');
  });

  test('fixed date Other plans saves and clears after a completed drag without an echo', async ({
    page,
  }) => {
    const { schedule, moves } = await openDragWeek(page);
    const drag = await heldMouse(page);
    await drag.over(1);
    await page.mouse.up();
    await expect.poll(() => moves.length).toBe(1);
    const day = page.getByTestId('day-card-3');
    await day.getByTestId('plan-meal-button').click();
    await page.getByTestId('pivot-no-cooking').click();
    await page.getByTestId('non-cooking-other-plans').click();
    await page.getByTestId('non-cooking-custom-label').fill('Supper at Grandma’s');
    await page.getByTestId('non-cooking-save').click();
    await expect(page.getByTestId('non-cooking-sheet')).toHaveCount(0);
    expect(planNonCooking(schedule.days?.[3]?.plan)?.customLabel).toBe('Supper at Grandma’s');
    await expect(day.getByTestId('non-cooking-indicator')).toHaveText('Supper at Grandma’s');
    await day.getByTestId('ordered-in-indicator').click();
    await page.getByTestId('pivot-no-cooking').click();
    await page.getByTestId('non-cooking-clear').click();
    await expect(day.getByTestId('plan-meal-button')).toBeVisible();
    expect(planNonCooking(schedule.days?.[3]?.plan)).toBeNull();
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
    // While HTTP is pending, protect the optimistic move from incoming snapshots.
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

  test('fixed date keyboard follows moved handle and respects both week boundaries', async ({
    page,
  }) => {
    const schedule = dragWeek();
    const day6 = schedule.days?.[6];
    if (!day6) throw new Error('Expected day 6');
    day6.plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({
        id: MOCK_IDS.RECIPE_CARBONARA,
        name: 'Sunday supper',
      }),
      status: 0,
    });
    const { moves } = await openDragWeek(page, schedule);
    const first = page.getByTestId('day-card-0').getByTestId('planner-drag-handle');
    await expect(first).toHaveAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown');
    await first.focus();
    await page.keyboard.press('ArrowUp');
    expect(moves).toHaveLength(0);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => moves.length).toBe(1);
    await expect(page.getByTestId('day-card-1').getByTestId('planner-drag-handle')).toBeFocused();
    expect(moves[0]).toMatchObject({ fromIndex: 0, toIndex: 1 });
    await expect(page.getByTestId('day-card-0')).toContainText('Tuesday Tacos');
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
    const last = page.getByTestId('day-card-6').getByTestId('planner-drag-handle');
    await last.focus();
    await page.keyboard.press('ArrowDown');
    expect(moves).toHaveLength(1);
    await expect(last).toBeFocused();
    await page.reload();
    await expect(page.getByTestId('day-card-1')).toContainText('Monday Lasagna');
  });

  test('fixed date handle keeps a 44px target with wrapped text', async ({ page }) => {
    const schedule = dragWeek();
    const day0Recipe = planHeadlineRecipe(schedule.days?.[0]?.plan);
    if (!day0Recipe) throw new Error('Expected day 0 recipe');
    day0Recipe.name = 'Monday Lasagna with roasted vegetables and a very long family recipe name';
    await openDragWeek(page, schedule);
    await page.setViewportSize({ width: 320, height: 740 });
    const handle = page.getByTestId('day-card-0').getByTestId('planner-drag-handle');
    const box = (await handle.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const row = page.getByTestId('day-card-0');
    const { date, content } = await row.evaluate((node) => {
      const date = node.querySelector<HTMLElement>('[data-testid="planner-date"]')!;
      const meal = node.querySelector<HTMLElement>('[data-testid="planner-meal"]')!;
      return {
        date: date.getBoundingClientRect().toJSON(),
        content: meal.getBoundingClientRect().toJSON(),
      };
    });
    expect(date.x + date.width).toBeLessThan(content.x);
    expect(Math.abs(date.y + date.height / 2 - content.y - content.height / 2)).toBeLessThan(1);
    expect(await row.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  });

  for (const locale of ['en', 'fr'] as const) {
    for (const [width, height] of [
      [320, 740],
      [390, 844],
      [768, 1024],
      [1024, 768],
    ] as const) {
      test(`fixed date layout ${locale} ${width}x${height}`, async ({ page }) => {
        await page.addInitScript((locale) => localStorage.setItem('locale', locale), locale);
        const schedule = dragWeek();
        const day0Recipe = planHeadlineRecipe(schedule.days?.[0]?.plan);
        if (!day0Recipe) throw new Error('Expected day 0 recipe');
        day0Recipe.name =
          locale === 'fr'
            ? 'Monday Lasagna — Lasagnes aux légumes rôtis pour toute la famille'
            : 'Monday Lasagna with roasted vegetables for the whole family';
        await openDragWeek(page, schedule);
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        if (width === 320)
          await page.evaluate(() => {
            document.documentElement.style.fontSize = '125%';
          });
        const row = page.getByTestId('day-card-0');
        await expect(row).toBeVisible();
        await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS(
          'transform',
          'none'
        );
        // Sample both rectangles in one layout frame after responsive changes.
        const { date, content } = await row.evaluate((node) => ({
          date: node
            .querySelector('[data-testid="planner-date"]')!
            .getBoundingClientRect()
            .toJSON(),
          content: node
            .querySelector('[data-testid="planner-meal"]')!
            .getBoundingClientRect()
            .toJSON(),
        }));
        expect(date.x + date.width).toBeLessThan(content.x);
        expect(Math.abs(date.y + date.height / 2 - content.y - content.height / 2)).toBeLessThan(1);
        expect(await row.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await expect(row.getByTestId('edit-recipe-button')).toBeVisible();
        await expect(row.getByTestId('change-recipe-button')).toBeVisible();
        const drag = await heldMouse(page);
        await drag.over(1);
        await expect(
          page.getByTestId('planner-drag-preview').getByTestId('planner-drop-feedback')
        ).toHaveText(locale === 'fr' ? 'Échanger les repas' : 'Swap meals');
        await expect(page.getByTestId('planner-drag-preview').getByRole('button')).toHaveCount(0);
        await page.screenshot({ path: `/tmp/wfs-fixed-date-layout-${locale}-${width}.png` });
        await page.keyboard.press('Escape');
        await page.mouse.up();
        await expect(row).toContainText('Monday Lasagna');
      });
    }
  }

  for (const input of ['mouse', 'touch', 'touch-empty'] as const) {
    test(`${input === 'touch-empty' ? 'fixed date' : 'baseline'} dated held ${input} movement`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width: 900, height: 1100 });
      const schedule = builders.scheduleDays() as unknown as ScheduleDays;
      schedule.days = schedule.days!.map((day, index) => ({
        ...day,
        status: 0,
        plan: builders.supperPlan({
          recipe:
            index === 0 || (index === 1 && input !== 'touch-empty')
              ? builders.scheduleRecipe({
                  id: index === 0 ? MOCK_IDS.RECIPE_LASAGNA : MOCK_IDS.RECIPE_TACOS,
                  name: index === 0 ? 'Monday Lasagna' : 'Tuesday Tacos',
                })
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
      const handle = source.getByTestId('planner-drag-handle');
      await expect(source).toContainText('Monday Lasagna');
      // Raw pointer coordinates must be measured after the entrance spring settles.
      await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('transform', 'none');
      await handle.scrollIntoViewIfNeeded();
      const from = (await handle.boundingBox())!;
      const to = (await target.boundingBox())!;
      const x = from.x + from.width / 2;
      const y = from.y + from.height / 2;
      const endY = to.y + to.height / 2;
      const client = input !== 'mouse' ? await context.newCDPSession(page) : null;
      if (client) await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', atY: number) => {
        await client!.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y: atY }],
        });
      };
      if (client) await touch('touchStart', y);
      else {
        await page.mouse.move(x, y);
        await page.mouse.down();
      }
      await expect(handle).toHaveAttribute('data-grabbed', 'true');
      for (let step = 1; step <= 20; step++) {
        const atY = y + ((endY - y) * step) / 20;
        if (client) await touch('touchMove', atY);
        else await page.mouse.move(x, atY);
      }
      await expect(target).toHaveAttribute('data-drop-target', 'true');
      expect(moves).toHaveLength(0);
      if (client) await touch('touchEnd', endY);
      else await page.mouse.up();
      await expect.poll(() => moves.length).toBe(1);
      expect(moves[0]).toMatchObject({
        weekOffset: 0,
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        fromIndex: 0,
        toIndex: 1,
      });
      const day0Date = schedule.days?.[0]?.date;
      if (!day0Date) throw new Error('Expected day 0 date');
      await expect(source).toHaveAttribute('data-date', day0Date);
      if (input === 'touch-empty')
        await expect(source.getByTestId('plan-meal-button')).toBeVisible();
      else await expect(source).toContainText('Tuesday Tacos');
      await expect(target).toContainText('Monday Lasagna');
      await page.reload();
      if (input === 'touch-empty')
        await expect(source.getByTestId('plan-meal-button')).toBeVisible();
      else await expect(source).toContainText('Tuesday Tacos');
      await expect(target).toContainText('Monday Lasagna');
      expect(moves).toHaveLength(1);
      await client?.detach();
    });
  }
});
