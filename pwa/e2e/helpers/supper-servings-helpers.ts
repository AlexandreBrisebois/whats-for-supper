import fs from 'node:fs';
import path from 'node:path';
import { expect } from '../fixtures';
import {
  setupCommonRoutes,
  builders,
  MOCK_IDS,
  mockNonCookingSchedule,
  mockSupperServings,
} from '../mock-api';
import type { Page } from '@playwright/test';
import { createGroceryRowState } from '../grocery-row-state';

export async function settingsFixture(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  const control = await setupCommonRoutes(page);
  await page.goto('/profile/settings');
  const section = page.getByTestId('usual-portions-section');
  await expect(section.getByTestId('usual-portions-automatic')).toBeEnabled();
  const read = () =>
    page.evaluate(async () => {
      const response = await fetch('/api/schedule/servings?weekOffset=0');
      if (!response.ok) throw new Error(`read portions ${response.status}`);
      return (await response.json()).data as {
        version: string;
        defaultServings: number | null;
        defaultServingsSource: 'family' | 'explicit';
      };
    });
  return { control, section, read };
}

export async function configureUsualInSettings(page: Page, count: number) {
  await page.goto('/profile/settings');
  await page.getByTestId('usual-portions-automatic').uncheck();
  await page.getByTestId('usual-portions-input').fill(String(count));
  const savedPortions = page.waitForResponse(
    (response) =>
      response.request().method() === 'PUT' &&
      new URL(response.url()).pathname === '/api/schedule/servings' &&
      response.ok()
  );
  await page.getByTestId('usual-portions-input').blur();
  await savedPortions;
}

export async function fixture(
  page: Page,
  fail = false,
  completeness: 'true' | 'absent' | 'null' | 'false' = 'true',
  transport: 'stream' | 'polling' = 'stream'
) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  const common = await setupCommonRoutes(page);
  const schedule = builders.scheduleDays() as any;
  schedule.days = schedule.days.map((day: any, index: number) => ({
    ...day,
    recipe:
      index === 2
        ? builders.scheduleRecipe({
            id: MOCK_IDS.RECIPE_CARBONARA,
            name: 'Original pasta for two',
            image: '',
          })
        : null,
    status: 0,
  }));
  schedule.groceryItems = [
    {
      displayName: 'pasta',
      normalizedKey: 'pasta',
      section: 'Pantry',
      quantity: 200,
      ...(completeness === 'absent'
        ? {}
        : { quantityComplete: completeness === 'null' ? null : completeness === 'true' }),
      unitText: 'g',
      recipeIds: [MOCK_IDS.RECIPE_CARBONARA],
    },
  ];
  schedule.groceryItems.push({
    ...builders.groceryItems(['unrelated'], { unrelated: 'Other' })[0],
    quantity: null,
    quantityComplete: true,
  });
  const rowState = createGroceryRowState();
  rowState.decorate(schedule);
  for (const row of schedule.groceryItems) {
    expect(
      rowState.mutate(schedule.weekStartDate, 'item', {
        rowId: row.rowId,
        expectedRowVersion: row.rowVersion,
        weekStartDate: schedule.weekStartDate,
        checked: true,
        clientMutationId: crypto.randomUUID(),
      }).status
    ).toBe(200);
  }
  rowState.decorate(schedule);
  await mockNonCookingSchedule(page, schedule);
  if (transport === 'polling') {
    // HTTP retry acceptance uses polling; a fulfilled SSE body would reconnect/replay.
    await page.route(
      (url) => url.pathname === '/api/stream',
      (route) => route.fulfill({ status: 204 })
    );
  }
  const control = await mockSupperServings(page, () => schedule, {
    rowState,
    checkState: {
      read: () => schedule.groceryState,
      write: (_week, checks) => {
        schedule.groceryState = checks;
      },
    },
    readFamilyCount: common.readFamilyCount,
    delayed: true,
    knownRecipe: {
      id: MOCK_IDS.RECIPE_CARBONARA,
      basis: 2,
      quantity: 200,
      ingredient: 'pasta',
      unit: 'g',
    },
  });
  const finish = control.finishRefresh;
  control.finishRefresh = (fail = false) => {
    finish(fail);
    control.decorateSchedule(schedule);
  };
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      control.decorateSchedule(schedule);
      return route.fulfill({ json: { data: schedule } });
    }
  );
  let writes = 0;
  page.on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/schedule/servings')
      writes++;
  });
  await page.goto('/planner');
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  await page.getByTestId('at-the-table-mode').click();
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await expect(page.getByTestId('portions-editor')).not.toContainText('Original pasta for two');
  await expect(page.getByTestId('ask-family-cta')).toBeVisible();
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(writes).toBe(1);
  await page.getByTestId('grocery-tab').click();
  await expect(page.getByTestId('grocery-portions-updating')).toBeVisible();
  control.finishRefresh(fail);
  return { schedule, writes: () => writes, control };
}

export async function draftFixture(
  page: Page,
  options: {
    width?: number;
    height?: number;
    status?: number;
    photo?: boolean;
    usual?: number;
  } = {}
) {
  await page.setViewportSize({ width: options.width ?? 390, height: options.height ?? 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  const common = await setupCommonRoutes(page);
  const schedule = builders.scheduleDays() as any;
  schedule.days = schedule.days.map((day: any, i: number) => ({
    ...day,
    recipe:
      i === 2
        ? builders.scheduleRecipe({
            name: 'A very long recipe name that never belongs in portions mode',
            image: options.photo ? `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero` : '',
          })
        : null,
    status: i === 4 ? 3 : 0,
    nonCooking: i === 4 ? { kind: 'EatingOut' } : null,
  }));
  schedule.status = options.status ?? 0;
  if (options.photo)
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`, (route) =>
      route.fulfill({
        body: fs.readFileSync(path.resolve('e2e/fixtures/recipe-photos/original.webp')),
        contentType: 'image/webp',
      })
    );
  await mockNonCookingSchedule(page, schedule);
  const control = await mockSupperServings(page, () => schedule, {
    readFamilyCount: common.readFamilyCount,
  });
  if (options.usual !== undefined)
    control.restoreSnapshot({ ...control.captureSnapshot(), savedUsual: options.usual });
  const bodies: any[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname === '/api/schedule/servings')
      bodies.push(request.postDataJSON());
  });
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = 'nextjs-portal{display:none}';
    document.addEventListener('DOMContentLoaded', () => document.head.append(style), {
      once: true,
    });
  });
  await page.goto('/recipes');
  await page.getByTestId('nav-item-planner').click();
  await page.getByTestId('at-the-table-mode').click();
  await expect(page.getByTestId('portion-input-2026-05-06')).toBeVisible();
  return { bodies, control, schedule };
}
