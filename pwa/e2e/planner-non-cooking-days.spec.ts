import { test, expect } from './fixtures';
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

test.describe('Mystery to Take Out en', () => {
  test.use({ appLocale: 'en' });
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
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Mystery night');
    await page.getByTestId('order-in-btn').click();
    await expect(page.getByTestId('take-out-save-error')).toBeVisible();
    expect(dayAt(state, 0).plan).toEqual({ kind: 'mystery' });
    await page
      .getByTestId('take-out-save-error')
      .getByRole('button', { name: 'Try again' })
      .click();
    await expect(page.getByTestId('order-in-btn')).toBeDisabled();
    await expect(page.getByTestId('discover-btn')).toBeDisabled();
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Mystery night');
    expect(writes).toBe(2);
    release();
    await expect(page.getByTestId('today-non-cooking-plan')).toBeVisible();
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Take Out');
    expect(dayAt(state, 0).plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'order_in', customLabel: null },
    });
    await page.reload();
    await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Take Out');
    expect(writes).toBe(2);
  });
});

test('Supper at Grandma’s stays filled through voting, lock and reload', async ({ page }) => {
  await setupCommonRoutes(page);
  const state = await mockNonCookingSchedule(page, emptyWeek());
  await page.goto('/planner');
  const day = page.getByTestId('day-card-0');
  await day.getByTestId('plan-meal-button').click();
  await page.getByTestId('pivot-no-cooking').click();
  await page.getByTestId('non-cooking-other-plans').click();
  await page.getByTestId('non-cooking-custom-label').fill('Supper at Grandma’s');
  const write = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().includes('/day/2026-05-04/validate')
  );
  await page.getByTestId('non-cooking-save').click();
  expect((await write).postDataJSON().nonCooking.kind).toBe('custom');
  await expect(day.getByTestId('non-cooking-indicator')).toHaveText('Supper at Grandma’s');
  await page.getByTestId('ask-family-cta').click();
  await page.getByTestId('close-voting-btn').click();
  await page.reload();
  await expect(page.getByTestId('day-card-0').getByTestId('non-cooking-indicator')).toHaveText(
    'Supper at Grandma’s'
  );
  expect(dayAt(state, 0).status).toBe(3);
  await page.getByTestId('day-card-0').getByTestId('ordered-in-indicator').click();
  await page.getByTestId('pivot-no-cooking').click();
  await page.getByTestId('non-cooking-clear').click();
  await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
});

test('Take Out note saves, reloads, edits and clears', async ({ page }) => {
  await setupCommonRoutes(page);
  const state = await mockNonCookingSchedule(page, emptyWeek());
  await page.goto('/planner');
  const day = page.getByTestId('day-card-0');
  await day.getByTestId('plan-meal-button').click();
  await page.getByTestId('pivot-no-cooking').click();
  await page.getByTestId('non-cooking-order-in').click();
  await expect(page.getByTestId('non-cooking-custom-label')).toHaveAccessibleName(
    'Tell the family the plan'
  );
  await page.getByTestId('non-cooking-custom-label').fill('  Luigi’s  ');
  await page.getByTestId('non-cooking-save').click();
  await expect(day.getByTestId('non-cooking-indicator')).toHaveText('Take Out');
  await expect(day.getByTestId('non-cooking-note')).toHaveText('Luigi’s');
  expect(dayAt(state, 0).plan).toEqual({
    kind: 'notCooking',
    notCooking: { kind: 'order_in', customLabel: 'Luigi’s' },
  });
  await page.reload();
  await expect(day.getByTestId('non-cooking-note')).toHaveText('Luigi’s');
  await page.goto('/home');
  await expect(page.getByTestId('today-non-cooking-label')).toHaveText('Take Out');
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
  await expect(day.getByTestId('non-cooking-indicator')).toHaveText('Take Out');
  await expect(page.getByText('No cook tonight', { exact: true })).toHaveCount(0);
});

test.describe('Home local calendar day', () => {
  test.use({ timezoneId: 'America/Toronto' });

  for (const [kind, customLabel, label] of [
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

test(`removing today's plan from the menu updates Home without reload`, async ({ page }) => {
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
  await page.getByTestId('pivot-remove-recipe').click();
  expect((await removed).status()).toBe(204);
  await expect(page.getByTestId('day-card-0').getByTestId('plan-meal-button')).toBeVisible();
  await page.getByTestId('nav-item-home').click();
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByTestId('today-non-cooking-plan')).toBeHidden();
  await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
  expect(state.days![0]).toMatchObject({ status: 0, plan: { kind: 'empty' } });
});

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
