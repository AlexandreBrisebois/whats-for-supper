import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockNonCookingSchedule,
} from './mock-api';
import type { ScheduleDays } from '../src/lib/api/generated/models';

function dayAt(state: ScheduleDays, index: number) {
  const day = state.days?.[index];
  if (!day) throw new Error(`Expected schedule day ${index}`);
  return day;
}

for (const appLocale of ['en', 'fr'] as const) {
  test.describe(`Saved Tonight cards ${appLocale}`, () => {
    test.use({ appLocale });
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [412, 915],
      [820, 1180],
      [1180, 820],
    ] as const) {
      test(`full plan content and edit handoff at ${width}x${height}`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await setupCommonRoutes(page);
        const state = emptyWeek();
        dayAt(state, 0).status = 3;
        await mockNonCookingSchedule(page, state);
        const mutations: string[] = [];
        page.on('request', (request) => {
          if (
            ['POST', 'DELETE'].includes(request.method()) &&
            /api\/schedule\//.test(request.url())
          )
            mutations.push(request.url());
        });
        for (const kind of ['order_in', 'eating_out', 'custom'] as const) {
          const label =
            kind === 'custom'
              ? 'Souper en famille\n' + 'A'.repeat(63)
              : 'Chez Luigi — réservation à 18 h\n' + 'B'.repeat(48);
          dayAt(state, 0).plan = builders.supperPlan({
            status: 3,
            nonCooking: { kind, customLabel: label },
          });
          await page.goto('/home');
          const card = page.getByTestId('today-non-cooking-plan');
          await expect(card).toBeVisible();
          const illustration = card.getByTestId('saved-plan-illustration');
          await expect(illustration).toBeVisible();
          await expect(illustration).toHaveAttribute('data-vignette-kind', kind);
          const iconSelector =
            kind === 'custom'
              ? '.lucide-calendar-days'
              : kind === 'eating_out'
                ? '.lucide-utensils-crossed'
                : '.lucide-shopping-bag';
          await expect(illustration.locator(iconSelector)).toBeVisible();
          await expect(card.getByTestId('non-cooking-status-pill')).toHaveText(
            kind === 'custom'
              ? appLocale === 'fr'
                ? 'On a des plans'
                : 'We made plans'
              : appLocale === 'fr'
                ? 'Plan prévu'
                : 'Plan set'
          );
          await expect(
            page.getByTestId(
              kind === 'custom' ? 'today-non-cooking-label' : 'today-non-cooking-note'
            )
          ).toHaveText(label);
          const edit = card.getByRole('button');
          await expect(edit).toContainText(
            appLocale === 'fr' ? 'Modifier le souper' : 'Edit supper plan'
          );
          await edit.focus();
          await expect(edit).toBeFocused();
          const box = await edit.boundingBox();
          expect(box!.height).toBeGreaterThanOrEqual(48);
          expect(box!.width).toBeGreaterThanOrEqual(48);
          expect((await card.boundingBox())!.width).toBeLessThanOrEqual(432);
          if (width === 390) {
            await assertCookbookVisualA11y(page, {
              rootSelector: '[data-testid="today-non-cooking-plan"]',
              contrastLevel: 'aa',
            });
            await page.evaluate(() => {
              document.documentElement.dataset.contrast = 'high';
            });
            await expect(edit).toHaveCSS('color', 'rgb(123, 56, 41)');
            await assertCookbookVisualA11y(page, {
              rootSelector: '[data-testid="today-non-cooking-plan"]',
              contrastLevel: 'aaa',
            });
            await page.evaluate(() => {
              delete document.documentElement.dataset.contrast;
            });
            await expect(edit).toHaveCSS('color', 'rgb(164, 74, 55)');
          }
          if (width === 320) {
            await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
            await edit.scrollIntoViewIfNeeded();
          }
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
          ).toBe(true);
          if (kind === 'custom')
            await page.screenshot({
              path: testInfo.outputPath(`saved-${appLocale}-${width}.png`),
              fullPage: true,
            });
        }
        await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
        await expect(page.getByTestId('pivot-sheet')).toBeVisible();
        expect(mutations).toEqual([]);
        await page.getByTestId('pivot-no-cooking').click();
        const savedPlan = dayAt(state, 0).plan as
          { kind?: string; notCooking?: { customLabel?: string | null } } | undefined;
        const savedLabel =
          savedPlan?.kind === 'notCooking' ? savedPlan.notCooking?.customLabel : null;
        if (!savedLabel) throw new Error('Expected saved customLabel');
        await expect(page.getByTestId('non-cooking-custom-label')).toHaveValue(savedLabel);
      });
    }
  });
}

test.beforeEach(async ({ page, baseURL }) => {
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: baseURL || 'http://127.0.0.1:3000',
    },
  ]);
});

function emptyWeek(): ScheduleDays {
  return {
    ...(builders.scheduleDays() as any),
    weekOffset: 0,
    status: 0,
    locked: false,
    days: Array.from({ length: 7 }, (_, index) => {
      const date = currentMonday();
      date.setUTCDate(date.getUTCDate() + index);
      return {
        day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][index],
        date: toDateStr(date),
        status: 0,
        plan: { kind: 'empty' },
      };
    }),
  };
}

for (const appLocale of ['en', 'fr'] as const) {
  test.describe(`Mystery to Take Out ${appLocale}`, () => {
    test.use({ appLocale });
    test('replaces persisted Mystery explicitly, recovers from failure and survives reload', async ({
      page,
    }) => {
      await setupCommonRoutes(page);
      const state = emptyWeek();
      dayAt(state, 0).status = 3;
      dayAt(state, 0).plan = { kind: 'mystery' };
      await mockNonCookingSchedule(page, state);
      let writes = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/api/schedule/day/*/validate', async (route) => {
        writes++;
        expect(route.request().postDataJSON()).toEqual({
          status: 3,
          nonCooking: { kind: 'order_in', customLabel: null },
        });
        if (writes === 1)
          return route.fulfill({
            status: 400,
            json: { status: 400, message: 'Synthetic save failure' },
          });
        await gate;
        return route.fallback();
      });
      await page.goto('/home');
      const mystery = appLocale === 'fr' ? 'Souper mystère' : 'Mystery night';
      const takeOut = appLocale === 'fr' ? 'À emporter' : 'Take Out';
      await expect(page.getByTestId('today-non-cooking-label')).toHaveText(mystery);
      await page.getByTestId('order-in-btn').click();
      await expect(page.getByTestId('take-out-save-error')).toBeVisible();
      expect(dayAt(state, 0).plan).toEqual({ kind: 'mystery' });
      await page
        .getByTestId('take-out-save-error')
        .getByRole('button', { name: appLocale === 'fr' ? 'Réessayer' : 'Try again' })
        .click();
      await expect(page.getByTestId('order-in-btn')).toBeDisabled();
      await expect(page.getByTestId('discover-btn')).toBeDisabled();
      await expect(page.getByTestId('today-non-cooking-label')).toHaveText(mystery);
      expect(writes).toBe(2);
      release();
      await expect(page.getByTestId('today-non-cooking-plan')).toBeVisible();
      await expect(page.getByTestId('today-non-cooking-label')).toHaveText(takeOut);
      expect(dayAt(state, 0).plan).toEqual({
        kind: 'notCooking',
        notCooking: { kind: 'order_in', customLabel: null },
      });
      await page.reload();
      await expect(page.getByTestId('today-non-cooking-label')).toHaveText(takeOut);
      expect(writes).toBe(2);
    });
  });
}

for (const [choice, label, message] of [
  ['non-cooking-order-in', 'Take Out', null],
  ['non-cooking-eating-out', 'Eating out', null],
  ['non-cooking-mystery', 'Mystery night', null],
  ['non-cooking-other-plans', 'Supper at Grandma’s', 'Supper at Grandma’s'],
  ['non-cooking-other-plans', 'Emma’s birthday supper', 'Emma’s birthday supper'],
] as const) {
  test(`${label} stays filled through voting, lock and reload`, async ({ page }) => {
    await setupCommonRoutes(page);
    const state = await mockNonCookingSchedule(page, emptyWeek());
    await page.goto('/planner');
    const day = page.getByTestId('day-card-0');
    await day.getByTestId('plan-meal-button').click();
    await page.getByTestId('pivot-no-cooking').click();
    await page.getByTestId(choice).click();
    if (message) await page.getByTestId('non-cooking-custom-label').fill(message);
    const write = page.waitForRequest(
      (request) => request.method() === 'POST' && request.url().includes('/day/2026-05-04/validate')
    );
    await page.getByTestId('non-cooking-save').click();
    expect((await write).postDataJSON().nonCooking.kind).toBe(
      message
        ? 'custom'
        : choice === 'non-cooking-order-in'
          ? 'order_in'
          : choice === 'non-cooking-mystery'
            ? 'mystery'
            : 'eating_out'
    );
    await expect(day.getByTestId('non-cooking-indicator')).toHaveText(label);
    await page.getByTestId('ask-family-cta').click();
    await page.getByTestId('close-voting-btn').click();
    await page.reload();
    await expect(page.getByTestId('day-card-0').getByTestId('non-cooking-indicator')).toHaveText(
      label
    );
    expect(dayAt(state, 0).status).toBe(3);
    await page.getByTestId('day-card-0').getByTestId('ordered-in-indicator').click();
    await page.getByTestId('pivot-no-cooking').click();
    await page.getByTestId('non-cooking-clear').click();
    await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
  });
}

for (const [choice, kind, heading] of [
  ['non-cooking-order-in', 'order_in', 'Take Out'],
  ['non-cooking-eating-out', 'eating_out', 'Eating out'],
] as const) {
  test(`${heading} note saves, reloads, edits and clears`, async ({ page }) => {
    await setupCommonRoutes(page);
    const state = await mockNonCookingSchedule(page, emptyWeek());
    await page.goto('/planner');
    const day = page.getByTestId('day-card-0');
    await day.getByTestId('plan-meal-button').click();
    await page.getByTestId('pivot-no-cooking').click();
    await page.getByTestId(choice).click();
    await expect(page.getByTestId('non-cooking-custom-label')).toHaveAccessibleName(
      'Tell the family the plan'
    );
    await page.getByTestId('non-cooking-custom-label').fill('  Luigi’s  ');
    await page.getByTestId('non-cooking-save').click();
    await expect(day.getByTestId('non-cooking-indicator')).toHaveText(heading);
    await expect(day.getByTestId('non-cooking-note')).toHaveText('Luigi’s');
    expect(dayAt(state, 0).plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind, customLabel: 'Luigi’s' },
    });
    await page.reload();
    await expect(day.getByTestId('non-cooking-note')).toHaveText('Luigi’s');
    await page.goto('/home');
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText(heading);
    await expect(page.getByTestId('today-non-cooking-note')).toHaveText('Luigi’s');
    await page.reload();
    await expect(page.getByTestId('today-non-cooking-note')).toHaveText('Luigi’s');
    await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
    await page.getByTestId('pivot-no-cooking').click();
    await expect(page.getByTestId('non-cooking-custom-label')).toHaveValue('Luigi’s');
    await page.getByTestId('non-cooking-custom-label').fill('Try the new café');
    await page.getByTestId('non-cooking-save').click();
    await expect(day.getByTestId('non-cooking-note')).toHaveText('Try the new café');
    await day.getByTestId('ordered-in-indicator').click();
    await page.getByTestId('pivot-no-cooking').click();
    await page.getByTestId('non-cooking-custom-label').fill('');
    await page.getByTestId('non-cooking-save').click();
    await expect(day.getByTestId('non-cooking-note')).toHaveCount(0);
    await expect(day.getByTestId('non-cooking-indicator')).toHaveText(heading);
    await expect(page.getByText('No cook tonight', { exact: true })).toHaveCount(0);
  });
}

test('close and failed save retain the empty day and editable message', async ({ page }) => {
  await setupCommonRoutes(page);
  await mockNonCookingSchedule(page, emptyWeek());
  await page.goto('/planner');
  await page.getByTestId('day-card-0').getByTestId('plan-meal-button').click();
  await page.getByTestId('pivot-no-cooking').click();
  await page.getByTestId('non-cooking-other-plans').click();
  await page.getByTestId('non-cooking-custom-label').fill('Birthday supper');
  await page.getByTestId('non-cooking-eating-out').click();
  await page.getByTestId('non-cooking-other-plans').click();
  await expect(page.getByTestId('non-cooking-custom-label')).toHaveValue('Birthday supper');
  await page.route('**/api/schedule/day/*/validate', (route) =>
    route.fulfill({ status: 500, json: { status: 500, message: 'Unavailable' } })
  );
  await page.getByTestId('non-cooking-save').click();
  await expect(page.getByTestId('non-cooking-sheet').getByRole('alert')).toBeVisible();
  await expect(page.getByTestId('non-cooking-custom-label')).toHaveValue('Birthday supper');
  await expect(
    page.getByTestId('non-cooking-sheet').getByRole('button', { name: 'Cancel', exact: true })
  ).toHaveCount(0);
  await page.getByTestId('non-cooking-close').click();
  await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
});

for (const [kind, label, customLabel] of [
  ['order_in', 'Take Out', null],
  ['eating_out', 'Eating out', null],
  ['custom', 'Emma’s birthday supper', 'Emma’s birthday supper'],
] as const) {
  test(`drag onto ${kind} swaps the skipped plan and survives reload`, async ({ page }) => {
    await page.clock.setSystemTime(new Date('2026-05-04T12:00:00Z'));
    await setupCommonRoutes(page);
    const state = emptyWeek();
    dayAt(state, 0).plan = builders.supperPlan({
      recipe: builders.scheduleRecipe({ name: 'Pasta' }),
      status: 0,
    });
    dayAt(state, 1).status = 3;
    dayAt(state, 1).plan = builders.supperPlan({ status: 3, nonCooking: { kind, customLabel } });
    await mockNonCookingSchedule(page, state);
    await page.goto('/planner');
    const source = page.getByTestId('day-card-0');
    const target = page.getByTestId('day-card-1');
    const handle = source.getByTestId('planner-drag-handle');
    await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('transform', 'none');
    await handle.hover();
    const from = await handle.boundingBox();
    if (!from) throw new Error('Missing planner drag handle');
    const move = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/move'
    );
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await expect(handle).toHaveAttribute('data-grabbed', 'true');
    const to = await target.boundingBox();
    if (!to) throw new Error('Missing planner drop target');
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
    await page.mouse.up();
    expect((await move).postDataJSON()).toMatchObject({ fromIndex: 0, toIndex: 1 });
    await expect(source.getByTestId('non-cooking-indicator')).toHaveText(label);
    await expect(target).toContainText('Pasta');
    await page.reload();
    await expect(page.getByTestId('day-card-0').getByTestId('non-cooking-indicator')).toHaveText(
      label
    );
    expect(dayAt(state, 1).plan?.kind).not.toBe('notCooking');
  });
}

test('Home reconciles and reloads a custom message saved in planner', async ({ page }) => {
  await setupCommonRoutes(page);
  const state = emptyWeek();
  await mockNonCookingSchedule(page, state);
  await page.goto('/planner');
  await page.getByTestId('day-card-0').getByTestId('plan-meal-button').click();
  await page.getByTestId('pivot-no-cooking').click();
  await page.getByTestId('non-cooking-other-plans').click();
  await page.getByTestId('non-cooking-custom-label').fill('Supper at Grandma’s');
  await page.getByTestId('non-cooking-save').click();
  await expect(page.getByTestId('day-card-0').getByTestId('non-cooking-indicator')).toHaveText(
    'Supper at Grandma’s'
  );
  await page.goto('/home');
  await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Supper at Grandma’s');
  await page.reload();
  await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Supper at Grandma’s');
  await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
  await expect(page.getByTestId('pivot-sheet')).toContainText('Change supper plans');
  await expect(page.getByTestId('non-cooking-sheet')).toBeHidden();
  await page.getByTestId('pivot-no-cooking').click();
  await expect(page.getByTestId('non-cooking-custom-label')).toHaveValue('Supper at Grandma’s');
  await page.getByTestId('non-cooking-close').click();
  await expect(page.getByTestId('non-cooking-sheet')).toBeHidden();
  await expect(page.getByTestId('day-card-0').getByTestId('non-cooking-indicator')).toHaveText(
    'Supper at Grandma’s'
  );
});

test('Other plans stays readable and reachable on a phone', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupCommonRoutes(page);
  await mockNonCookingSchedule(page, emptyWeek());
  await page.goto('/planner');
  await page.getByTestId('day-card-0').getByTestId('plan-meal-button').click();
  await expect(
    page.getByTestId('pivot-sheet').getByRole('heading', { name: 'Plan supper', exact: true })
  ).toBeVisible();
  await expect(page.getByTestId('pivot-no-cooking')).toContainText('Other plans');
  await expect(page.getByTestId('pivot-sheet')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: testInfo.outputPath('other-plans-menu.png') });
  await page.getByTestId('pivot-no-cooking').click();
  await expect(page.getByRole('dialog')).toHaveAccessibleName('What’s the plan? Monday, May 4');
  await expect(page.getByRole('button', { name: 'Mystery night', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(
    page.getByTestId('non-cooking-sheet').getByRole('group').getByRole('button').first()
  ).toHaveText('Mystery night');
  await expect(page.getByTestId('non-cooking-custom-label')).toBeHidden();
  await expect(
    page.getByTestId('non-cooking-sheet').getByRole('button', { name: 'Save', exact: true })
  ).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('other-plans-sheet.png') });
  await page.getByTestId('non-cooking-other-plans').click();
  await page.getByTestId('non-cooking-custom-label').fill('Supper at Grandma’s');
  await page.getByTestId('non-cooking-save').click();
  await expect(page.getByTestId('non-cooking-sheet')).toBeHidden();
  await page.goto('/home');
  await expect(page.getByTestId('today-non-cooking-plan')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('other-plans-home.png') });
});

test('PlanningPivotSheet and NonCookingDaySheet use opaque Era 3 shell, Back navigation, zero scroll on Pixel 10, AA/AAA, and 320px/200% reflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setupCommonRoutes(page);
  const state = emptyWeek();
  dayAt(state, 0).plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Grilled Cilantro Lime Chicken with Mango Avocado Salsa',
    }),
    status: 0,
  });
  await mockNonCookingSchedule(page, state);
  const mutations: string[] = [];
  page.on('request', (request) => {
    if (['POST', 'DELETE'].includes(request.method()) && /api\/schedule\//.test(request.url()))
      mutations.push(request.url());
  });

  await page.goto('/planner');

  // 1. PlanningPivotSheet on planned recipe day (terracotta-bar context + compact actions + zero scroll)
  await page.getByTestId('day-card-0').getByTestId('change-recipe-button').click();
  const pivotSheet = page.getByTestId('pivot-sheet');
  await expect(pivotSheet).toBeVisible();
  await expect(page.getByTestId('pivot-meal-context')).toContainText(
    'Grilled Cilantro Lime Chicken'
  );
  const pivotMetrics = await pivotSheet.evaluate((el) => {
    const body = el.lastElementChild as HTMLElement | null;
    return {
      panelScroll: el.scrollHeight <= el.clientHeight + 1,
      bodyScroll: body ? body.scrollHeight <= body.clientHeight + 1 : true,
      backdropFilter: getComputedStyle(el).backdropFilter,
    };
  });
  expect(pivotMetrics.panelScroll).toBe(true);
  expect(pivotMetrics.bodyScroll).toBe(true);
  expect(pivotMetrics.backdropFilter).toBe('none');
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="pivot-sheet"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await expect(pivotSheet.getByRole('heading').first()).toHaveCSS('color', 'rgb(123, 56, 41)');
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="pivot-sheet"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });
  await pivotSheet.getByRole('button', { name: 'Close' }).click();

  // 2. Open NonCookingDaySheet from PlanningPivotSheet -> verify opaque Era 3, 48px Back & Close, zero scroll with note input, Back returns without mutating
  await page.getByTestId('day-card-1').getByTestId('plan-meal-button').click();
  await page.getByTestId('pivot-no-cooking').click();
  const nonCookingSheet = page.getByTestId('non-cooking-sheet');
  await expect(nonCookingSheet).toBeVisible();
  await page.getByTestId('non-cooking-other-plans').click();
  await expect(page.getByTestId('non-cooking-custom-label')).toBeVisible();

  const ncMetrics = await nonCookingSheet.evaluate((el) => {
    const body = el.lastElementChild as HTMLElement | null;
    return {
      panelScroll: el.scrollHeight <= el.clientHeight + 1,
      bodyScroll: body ? body.scrollHeight <= body.clientHeight + 1 : true,
      backdropFilter: getComputedStyle(el).backdropFilter,
    };
  });
  expect(ncMetrics.panelScroll).toBe(true);
  expect(ncMetrics.bodyScroll).toBe(true);
  expect(ncMetrics.backdropFilter).toBe('none');

  const ncBackBox = await page.getByTestId('non-cooking-back').boundingBox();
  const ncCloseBox = await page.getByTestId('non-cooking-close').boundingBox();
  expect(ncBackBox!.height).toBeGreaterThanOrEqual(48);
  expect(ncCloseBox!.height).toBeGreaterThanOrEqual(48);
  expect(ncCloseBox!.width).toBeGreaterThanOrEqual(48);

  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="non-cooking-sheet"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await expect(page.getByTestId('non-cooking-back')).toHaveCSS('color', 'rgb(123, 56, 41)');
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="non-cooking-sheet"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });

  // Back returns cleanly to PlanningPivotSheet with zero mutations
  await page.getByTestId('non-cooking-back').click();
  await expect(nonCookingSheet).toBeHidden();
  await expect(pivotSheet).toBeVisible();
  expect(mutations).toEqual([]);

  // 320px / 200% text scaling reflow check
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  expect(await pivotSheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.getByTestId('pivot-no-cooking').click();
  await expect(nonCookingSheet).toBeVisible();
  expect(await nonCookingSheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test.describe('Home local calendar day', () => {
  test.use({ timezoneId: 'America/Toronto' });

  for (const [kind, customLabel, label] of [
    ['eating_out', null, 'Eating out'],
    ['mystery', null, 'Mystery night'],
    ['custom', "Supper at mom's", "Supper at mom's"],
  ] as const) {
    test(`shows ${kind} on deployment Sunday while the browser is Monday`, async ({
      page,
      baseURL,
    }) => {
      await page.clock.setFixedTime(new Date('2026-05-11T03:30:00Z'));
      await page.context().addCookies([
        {
          name: 'wfs-test-date',
          value: '2026-05-11T03:30:00Z',
          url: baseURL || 'http://127.0.0.1:3000',
        },
      ]);
      await setupCommonRoutes(page);
      const previous = emptyWeek();
      previous.weekOffset = 0;
      previous.calendar = builders.deploymentCalendar({
        timeZone: 'America/Toronto',
        capturedAtUtc: '2026-05-11T03:30:00Z',
        today: '2026-05-10',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-11T04:00:00Z',
      }) as any;
      dayAt(previous, 6).status = 3;
      dayAt(previous, 6).plan = builders.supperPlan({
        status: 3,
        nonCooking: { kind, customLabel },
      });
      const current = emptyWeek();
      current.days = (current.days ?? []).map((day) => {
        const date = new Date(`${day.date}T12:00:00Z`);
        date.setUTCDate(date.getUTCDate() + 7);
        return { ...day, date: toDateStr(date) };
      });
      dayAt(current, 0).status = 3;
      dayAt(current, 0).plan = builders.supperPlan({
        status: 3,
        nonCooking: { kind: 'order_in', customLabel: null },
      });
      await page.route(
        (url) => url.pathname === '/api/schedule',
        (route) => {
          const offset = new URL(route.request().url()).searchParams.get('weekOffset');
          return route.fulfill({ json: { data: offset === '0' ? previous : current } });
        }
      );
      await page.route('**/api/stream', (route) =>
        route.fulfill({
          contentType: 'text/event-stream',
          body: `event: connected\ndata: ${JSON.stringify({ schedule: previous, connectionId: 'local-calendar-test' })}\n\n`,
        })
      );
      const deploymentWeek = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/bootstrap' && response.status() === 200
      );
      await page.goto('/home');
      await deploymentWeek;
      for (const reload of [false, true]) {
        if (reload) await page.reload();
        if (kind === 'mystery') {
          await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
          await expect(page.getByTestId('discover-btn')).toBeVisible();
          await expect(page.getByTestId('order-in-btn')).toBeVisible();
          await expect(page.getByTestId('today-non-cooking-plan')).toBeHidden();
        } else {
          await expect(page.getByTestId('today-non-cooking-label')).toHaveText(label);
          await expect(page.getByTestId('order-in-btn')).toBeHidden();
        }
      }
    });
  }
});

test('Home Take Out opens the change menu with recipe and removal paths', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setupCommonRoutes(page);
  const state = emptyWeek();
  dayAt(state, 0).status = 3;
  dayAt(state, 0).plan = builders.supperPlan({
    status: 3,
    nonCooking: { kind: 'order_in', customLabel: null },
  });
  await mockNonCookingSchedule(page, state);
  await page.goto('/home');
  await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
  await expect(page.getByTestId('pivot-sheet')).toContainText('Change supper plans');
  await expect(page.getByTestId('non-cooking-sheet')).toBeHidden();
  await expect(page.getByTestId('pivot-quick-find')).toBeVisible();
  await expect(page.getByTestId('pivot-remove-recipe')).toContainText('Remove supper plan');
  await page.getByTestId('pivot-search-library').click();
  await expect(page).toHaveURL(/\/recipes\?addToDay=0&weekOffset=0/);
  await page.goto('/home');
  await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
  await page.getByTestId('pivot-remove-recipe').click();
  await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
  expect(dayAt(state, 0).plan).toEqual({ kind: 'empty' });
});

for (const removalPath of ['menu', 'editor'] as const) {
  test(`removing today's plan from the ${removalPath} updates Home without reload`, async ({
    page,
  }) => {
    await setupCommonRoutes(page);
    const state = emptyWeek();
    dayAt(state, 0).status = 3;
    dayAt(state, 0).plan = builders.supperPlan({
      status: 3,
      nonCooking: { kind: 'order_in', customLabel: null },
    });
    await mockNonCookingSchedule(page, state);
    await page.goto('/home');
    await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
    await expect(page.getByTestId('pivot-sheet')).toBeVisible();
    const removed = page.waitForResponse(
      (response) => response.request().method() === 'DELETE' && response.url().endsWith('/remove')
    );
    if (removalPath === 'editor') {
      await page.getByTestId('pivot-no-cooking').click();
      await page.getByTestId('non-cooking-clear').click();
    } else {
      await page.getByTestId('pivot-remove-recipe').click();
    }
    expect((await removed).status()).toBe(204);
    await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
    await page.getByTestId('nav-item-home').click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByTestId('today-non-cooking-plan')).toBeHidden();
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
    expect(state.days![0]).toMatchObject({ status: 0, plan: { kind: 'empty' } });
  });
}

test('recipe detail requires consent and captures the non-cooking token before guarded replacement', async ({
  page,
}) => {
  await setupCommonRoutes(page);
  await page.goto('/welcome');
  await page.evaluate(async () => {
    const r = await fetch('/api/schedule/day/2026-05-06/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: 3,
        nonCooking: { kind: 'custom', customLabel: 'Birthday dinner' },
      }),
    });
    if (!r.ok) throw new Error('seed');
  });
  const operations: string[] = [];
  page.on('request', (r) => {
    if (['POST', 'DELETE'].includes(r.method()) && r.url().includes('/api/schedule/'))
      operations.push(r.url());
  });
  await page.goto(
    `/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04&open=${MOCK_IDS.RECIPE_LASAGNA}`
  );
  await page.getByTestId('action-add-to-day').click();
  await expect(page.getByTestId('non-cooking-confirmation')).toContainText('Birthday dinner');
  await page.getByTestId('non-cooking-cancel').click();
  expect(operations).toEqual([]);
  await page.getByTestId('action-add-to-day').click();
  await page.getByTestId('non-cooking-confirm').click();
  await expect(page.getByTestId('toast')).toContainText('May 6');
  await expect(page.getByTestId('toast')).toContainText('Birthday dinner was removed');
  await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
  expect(operations).toHaveLength(2);
  expect(operations[0]).toContain('expectedPlanToken=');
  expect(operations[1]).toContain('/api/schedule/assign');
  const snapshot = await page.evaluate(
    async () =>
      (await (await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')).json())
        .data
  );
  expect(snapshot.days[2]).toMatchObject({
    plan: { kind: 'meal', dishes: [{ role: 'main', recipe: { id: MOCK_IDS.RECIPE_LASAGNA } }] },
  });
});
