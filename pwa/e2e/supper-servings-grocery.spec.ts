import { test, expect } from './fixtures';
import {
  setupCommonRoutes,
  builders,
  MOCK_IDS,
  mockNonCookingSchedule,
  mockSseWithConnectedSchedule,
} from './mock-api';
import { createGroceryRowState } from './grocery-row-state';
import { scalarQuantity } from '../src/testing/grocery-fixtures';
import { groceryChecked } from './supper-grocery';
import { fixture, draftFixture } from './helpers/supper-servings-helpers';
import fs from 'node:fs';

test('grocery quantities identify incomplete known subtotals without warning on to-taste content', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = 'nextjs-portal{display:none}';
    document.addEventListener('DOMContentLoaded', () => document.head.append(style), {
      once: true,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await setupCommonRoutes(page);
  const schedule = builders.scheduleDays() as any;
  schedule.groceryItems = [
    {
      displayName: 'pasta',
      normalizedKey: 'pasta',
      section: 'Pantry',
      quantity: scalarQuantity(400),
      unitText: 'g',
      quantityComplete: false,
      recipeIds: [MOCK_IDS.RECIPE_CARBONARA],
    },
    {
      displayName: 'current sauce',
      normalizedKey: 'current sauce',
      section: 'Pantry',
      quantity: null,
      unitText: null,
      quantityComplete: false,
      recipeIds: [MOCK_IDS.RECIPE_CARBONARA],
    },
    {
      displayName: 'salt to taste',
      normalizedKey: 'salt to taste',
      section: 'Pantry',
      quantity: null,
      unitText: null,
      quantityComplete: true,
      recipeIds: [MOCK_IDS.RECIPE_CARBONARA],
    },
  ];
  schedule.groceryItems = schedule.groceryItems.map((item: any) => ({
    ...builders.groceryItems([item.displayName])[0],
    ...item,
  }));
  await mockNonCookingSchedule(page, schedule);
  await page.goto('/planner');
  await page.getByTestId('grocery-tab').click();
  const section = page.getByRole('button', { name: /Pantry/ });
  if ((await section.getAttribute('aria-expanded')) === 'false') await section.click();
  await expect(
    page.getByTestId('grocery-item-quantity-hint').filter({ hasText: '400 g known' })
  ).toHaveText('400 g known');
  await expect(page.getByText('Review amounts', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('grocery-amount-review')).toHaveCount(0);
  await expect(
    page.getByTestId('grocery-item-checkbox').filter({ hasText: 'salt to taste' })
  ).not.toContainText('Review amounts');
  await expect(page.getByTestId('at-the-table-mode')).toHaveCount(0);
  await expect(page.getByTestId('grocery-checklist')).toBeInViewport();
  await expect(page.getByTestId('grocery-checklist').locator('..')).toHaveCSS('opacity', '1');
  const contrast = await page
    .getByTestId('grocery-item-quantity-hint')
    .first()
    .evaluate((el) => {
      const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
      const over = (front: number[], back: number[]) =>
        front
          .slice(0, 3)
          .map((v, i) => v * (front[3] ?? 1) + (back[i] ?? 0) * (1 - (front[3] ?? 1)));
      let background = [255, 255, 255];
      const chain: Element[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) chain.unshift(node);
      for (const node of chain)
        background = over(channels(getComputedStyle(node).backgroundColor), background);
      const foreground = over(channels(getComputedStyle(el).color), background);
      const lum = (rgb: number[]) =>
        rgb
          .map((v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          })
          .reduce((n, v, i) => n + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
      const a = lum(foreground),
        b = lum(background);
      return { foreground, background, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
    });
  expect(contrast.ratio).toBeGreaterThanOrEqual(4.5);
  fs.writeFileSync(
    test.info().outputPath('dated-review-contrast.json'),
    JSON.stringify(contrast, null, 2)
  );
  await page.getByRole('button', { name: 'Source recipes for pasta', exact: true }).click();
  const sourceLink = page.getByTestId('grocery-recipe-sources-region').getByRole('link');
  await expect(sourceLink).not.toContainText('Review recipe');
  await expect(sourceLink).toHaveAttribute(
    'href',
    `/recipes?open=${MOCK_IDS.RECIPE_CARBONARA}&reviewAmounts=true&sourceGroceryWeekOffset=0&sourceGroceryReferenceWeekStartDate=2026-05-04`
  );
  await page.screenshot({
    path: test.info().outputPath('dated-grocery-phone.png'),
  });
  await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`, (route) =>
    route.fulfill({
      json: {
        recipe: builders.recipe({
          id: MOCK_IDS.RECIPE_CARBONARA,
          servings: 2,
          sourceType: 'url' as any,
          sourceUrl: 'https://example.com/pasta',
        }),
        updatedAt: '2026-05-04T12:00:00Z',
      },
    })
  );
  await sourceLink.click();
  await expect(page.getByTestId('recipe-detail-sheet')).toBeVisible();
  await expect(page.getByTestId('recipe-ingredient-projection')).toHaveCount(0);
  await expect(page.getByTestId('action-view-original')).toBeVisible();
});

test('lost portions reply survives reload and reconciles committed intent automatically without another PUT', async ({
  page,
}) => {
  const { bodies, control } = await draftFixture(page, { usual: 4 });
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  let blockReads = true;
  await page.route('**/api/schedule/servings*', async (route) => {
    if (route.request().method() === 'GET' && blockReads) {
      return route.fulfill({ status: 503, json: { error: 'read temporarily unavailable' } });
    }
    return route.fallback();
  });
  control.loseNextSaveReply();
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('portions-retry-review')).toBeVisible();
  expect(bodies).toHaveLength(1);
  blockReads = false;
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(1);
  const saved = await page.evaluate(
    async () =>
      (
        await (
          await fetch('/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-05-04')
        ).json()
      ).data
  );
  expect(saved.days[2]).toMatchObject({ servings: 6, overrideServings: 6 });
  expect(saved.defaultServings).toBe(4);
  await page.getByTestId('at-the-table-mode').click();
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  await page.getByTestId('save-portions').click();
  expect(bodies).toHaveLength(1);
});

for (const completeness of ['absent', 'null', 'false'] as const) {
  test(`unknown prior checked amount (${completeness}) stays checked without a review cue through reload and unchanged refresh`, async ({
    page,
  }) => {
    const { schedule, control, writes } = await fixture(page, false, completeness);
    await expect(page.getByTestId('grocery-portions-updating')).not.toBeVisible({ timeout: 10000 });
    expect(groceryChecked(schedule)).toBe(true);
    expect(schedule.groceryItems.find((row: any) => row.normalizedKey === 'pasta')).toMatchObject({
      quantity: scalarQuantity(600),
      quantityComplete: true,
    });
    await expect(
      page.getByTestId('toast').filter({ hasText: /Shopping list updated/ })
    ).toHaveCount(0);
    const show = async () => {
      const aisle = page.getByRole('button', { name: /Pantry/ });
      if ((await aisle.getAttribute('aria-expanded')) === 'false') await aisle.click();
      await expect(page.getByTestId('grocery-item-quantity-hint')).toContainText('600');
      await expect(page.getByTestId('grocery-check-review')).toHaveCount(0);
      await expect(page.getByTestId('grocery-amount-review')).toHaveCount(0);
      await expect(page.getByText(/600.*known/)).toHaveCount(0);
    };
    await show();
    control.finishRefresh();
    await page.reload();
    await page.getByTestId('grocery-tab').click();
    await show();
    await page.getByRole('button', { name: 'Source recipes for pasta', exact: true }).click();
    await expect(page.getByTestId('grocery-recipe-sources-region').getByRole('link')).toBeVisible();
    const checkBox = await page
      .getByTestId('grocery-item-checkbox')
      .filter({ hasText: 'pasta' })
      .boundingBox();
    expect(checkBox!.width).toBeGreaterThanOrEqual(48);
    expect(checkBox!.height).toBeGreaterThanOrEqual(48);
    await page.getByTestId('grocery-item-checkbox').filter({ hasText: 'pasta' }).click();
    await expect(page.getByTestId('grocery-amount-review')).toHaveCount(0);
    await page.getByTestId('grocery-item-checkbox').filter({ hasText: 'pasta' }).click();
    await expect(page.getByTestId('grocery-amount-review')).toHaveCount(0);
    control.finishRefresh();
    expect(groceryChecked(schedule)).toBe(true);
    expect(groceryChecked(schedule, 'unrelated')).toBe(true);
    expect(writes()).toBe(1);
  });
}

test('dismissed grocery notices stay quiet across two absolute weeks and remounts', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await setupCommonRoutes(page);
  const schedules = [0, 1].map((offset) => ({
    ...builders.scheduleDays(offset),
    groceryItems: [
      {
        displayName: 'pasta',
        normalizedKey: 'pasta',
        section: 'Pantry',
        quantity: 600,
        quantityComplete: true,
        unitText: 'g',
        recipeIds: [MOCK_IDS.RECIPE_CARBONARA],
      },
    ],
    groceryState: { pasta: false },
    groceryRefresh: {
      status: 'current',
      version: `week-${offset}`,
      appliedVersion: `week-${offset}`,
      resetSummaryVersion: `reset-${offset}`,
    },
  }));
  const rowState = createGroceryRowState();
  for (const schedule of schedules) {
    const reset = schedule.groceryRefresh.resetSummaryVersion;
    rowState.decorate(schedule);
    schedule.groceryRefresh.resetSummaryVersion = reset;
  }
  await mockSseWithConnectedSchedule(page, schedules[0] as any);
  const requestedWeeks: string[] = [];
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const offset = Number(new URL(route.request().url()).searchParams.get('weekOffset') ?? 0);
      const schedule = schedules[offset];
      if (!schedule) throw new Error(`Expected schedule for weekOffset ${offset}`);
      requestedWeeks.push(schedule.weekStartDate);
      await route.fulfill({ json: { data: schedule } });
    }
  );
  const summary = page.getByTestId('toast').filter({ hasText: /Shopping list updated/ });
  const open = async () => {
    await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
    await page.getByTestId('grocery-tab').click();
  };
  const dismiss = async () => {
    await expect(summary).toBeVisible();
    await summary.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(summary).toHaveCount(0);
  };
  await page.goto('/planner');
  await open();
  await dismiss();
  await page.getByRole('button', { name: 'Close grocery list', exact: true }).click();
  await page.getByTestId('next-week').click();
  await expect(page).toHaveURL(/weekOffset=1/);
  await open();
  await dismiss();
  await page.getByRole('button', { name: 'Close grocery list', exact: true }).click();
  await page.getByTestId('prev-week').click();
  await expect(page).toHaveURL(/\/planner$/);
  await expect(page.getByRole('heading', { name: 'May 4 — 10', exact: true })).toBeVisible();
  await open();
  await expect(summary).toHaveCount(0);
  await page.reload();
  await open();
  await expect(summary).toHaveCount(0);
  const firstSchedule = schedules[0];
  if (!firstSchedule) throw new Error('Expected schedule 0');
  firstSchedule.groceryRefresh.resetSummaryVersion = 'reset-0-new';
  await page.reload();
  await open();
  await dismiss();
  await page.reload();
  await open();
  await expect(summary).toHaveCount(0);
  expect(requestedWeeks).toEqual(expect.arrayContaining(['2026-05-04', '2026-05-11']));
});

test('actual reset events stay quiet on replay and return after a repeated input cycle', async ({
  page,
}) => {
  const { schedule, control } = await fixture(page);
  const summary = page.getByTestId('toast').filter({ hasText: /Shopping list updated/ });
  await expect(summary).toBeVisible();
  const first = schedule.groceryRefresh.resetSummaryVersion;
  await summary.getByRole('button', { name: 'Dismiss notification' }).click();
  await expect(summary).toHaveCount(0);
  const aisle = page.getByRole('button', { name: /Pantry/ });
  if ((await aisle.getAttribute('aria-expanded')) === 'false') await aisle.click();
  await page.getByTestId('grocery-item-checkbox').filter({ hasText: 'pasta' }).click();
  await expect.poll(() => groceryChecked(schedule)).toBe(true);
  control.finishRefresh();
  await expect(summary).toHaveCount(0);
  const change = async (count: string) => {
    await page.getByRole('button', { name: 'Close grocery list' }).click();
    await page.getByTestId('at-the-table-mode').click();
    await page.getByTestId('portion-input-2026-05-06').fill(count);
    await page.getByTestId('save-portions').click();
    await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
    await page.getByTestId('grocery-tab').click();
    control.finishRefresh();
    await expect(page.getByTestId('grocery-portions-updating')).not.toBeVisible({ timeout: 10000 });
  };
  await change('2');
  expect(groceryChecked(schedule)).toBe(true);
  expect(schedule.groceryRefresh.resetSummaryVersion).toBeNull();
  await expect(summary).toHaveCount(0);
  await change('6');
  expect(groceryChecked(schedule)).toBe(true);
  await expect(summary).toHaveCount(0);
  await change('8');
  expect(groceryChecked(schedule)).toBe(false);
  expect(schedule.groceryRefresh.resetSummaryVersion).not.toBe(first);
  await expect(summary).toBeVisible();
});
