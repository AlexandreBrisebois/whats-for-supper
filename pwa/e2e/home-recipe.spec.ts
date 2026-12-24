import { test, expect } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import type { NonCookingPlanDto, ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockSseWithConnectedSchedule,
} from './mock-api';
import {
  setupHomeProjection,
  prepareAdaptiveTonight,
  setupHomeRecipeBeforeEach,
} from './helpers/home-recipe-helpers';

test.describe('Home Command Center — Planned Recipe Flow', () => {
  test.beforeEach(async ({ page }) => {
    await setupHomeRecipeBeforeEach(page);
  });

  test('Suggestions retains the deck and Search carries the planned day without mutation', async ({
    page,
  }) => {
    const mutations: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET' && /\/api\/schedule/.test(request.url()))
        mutations.push(request.url());
    });
    await prepareAdaptiveTonight(page, 'Home supper');
    await page.getByTestId('skip-tonight-btn').click();
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();
    await expect(page.getByTestId('recovery-action-order-in')).toBeVisible();
    await expect(page.getByTestId('recovery-action-pick-else')).toContainText('Suggestions');
    await expect(page.getByTestId('recovery-action-search')).toHaveAccessibleName(/Search/);
    await page.getByTestId('recovery-action-pick-else').click();
    await expect(page.getByTestId('quick-find-modal')).toBeVisible();
    await page.getByTestId('quick-find-close').click();
    await page.getByTestId('skip-tonight-btn').click();
    await page.getByTestId('recovery-action-search').click();
    await expect(page).toHaveURL(
      /\/recipes\?focus=search&addToDay=0&weekOffset=0&referenceWeekStartDate=/
    );
    await expect(page.getByTestId('recipe-search-input')).toBeVisible();
    expect(mutations).toEqual([]);
  });

  test('Tonight pivot choices: saved non-Mystery context hands off to Planner without mutation', async ({
    page,
  }) => {
    const schedule = builders.scheduleDays();
    const day = schedule.days.find((day) => day.date === toDateStr(currentMonday()))!;
    day.status = 3;
    day.plan = builders.supperPlan({
      status: 3,
      nonCooking: { kind: 'eating_out', customLabel: 'Try Luigi’s' } satisfies NonCookingPlanDto,
    });
    await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
    await page.route(
      (url) => url.pathname.endsWith('/api/schedule'),
      async (route) => {
        if (route.request().method() === 'GET') await route.fulfill({ json: { data: schedule } });
        else await route.fallback();
      }
    );
    const mutations: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/schedule/.test(request.url()) && request.method() !== 'GET')
        mutations.push(request.method());
    });
    await page.goto('/home');
    await expect(page.getByTestId('today-non-cooking-note')).toHaveText('Try Luigi’s');
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
    await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
    await expect(page).toHaveURL(/\/planner/);
    expect(mutations).toEqual([]);
  });

  test('Tonight direct actions: keyboard disclosure, SSE replacement reset, and Cook Mode launch do not mutate', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const schedule = builders.scheduleDays();
    const recipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Direct garden supper',
      description: 'Garden vegetables',
      ingredients: ['Carrot'],
      image: '',
    });
    schedule.days.find((day) => day.date === toDateStr(currentMonday()))!.plan =
      builders.supperPlan({
        recipe,
        status: 0,
      });
    await setupHomeProjection(page, schedule);
    await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
    let scheduleGetCount = 0;
    await page.route(
      (url) => url.pathname.endsWith('/api/schedule') && url.searchParams.get('weekOffset') === '0',
      async (route) => {
        if (route.request().method() === 'GET') {
          scheduleGetCount++;
          await route.fulfill({ json: { data: schedule } });
        } else {
          await route.fallback();
        }
      }
    );
    await page.route(
      (url) => url.pathname.endsWith(`/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`),
      async (route) => {
        await route.fulfill({
          json: {
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: recipe.name!,
              description: 'Garden vegetables',
              ingredients: ['Carrot'],
            }),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    );
    const mutations: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/schedule/.test(request.url()) && request.method() !== 'GET')
        mutations.push(request.method() + ' ' + request.url());
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');
    const card = page.getByTestId('tonight-menu-card');
    await expect(card.getByRole('heading', { name: recipe.name! })).toBeVisible();
    await expect(page.getByTestId('cook-mode-btn')).toBeVisible();
    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    const toggle = page.getByTestId('tonight-ingredients-toggle');
    await expect(toggle).toHaveAccessibleName('View ingredients');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.getByTestId('cook-mode-btn').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('skip-tonight-btn')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(toggle).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByText('Carrot', { exact: true })).toBeVisible();
    await page.keyboard.press('Space');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText('Carrot', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(toggle).not.toBeFocused();
    expect(await card.locator(':focus').count()).toBe(0);

    await toggle.click();
    const replacement = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_TACOS,
      name: 'Replacement supper',
      ingredients: ['Peas'],
    });
    await page.evaluate(
      (slot) => {
        (window as any).__sseSource.dispatchEvent(
          new MessageEvent('slot_updated', { data: JSON.stringify(slot) })
        );
      },
      {
        date: toDateStr(currentMonday()),
        plan: builders.supperPlan({ recipe: replacement, status: 0 }),
        status: 0,
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      }
    );
    await expect(card.getByRole('heading', { name: 'Replacement supper' })).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText('Carrot', { exact: true })).toHaveCount(0);

    await page.evaluate(
      (slot) => {
        (window as any).__sseSource.dispatchEvent(
          new MessageEvent('slot_updated', { data: JSON.stringify(slot) })
        );
      },
      {
        date: toDateStr(currentMonday()),
        plan: builders.supperPlan({ recipe, status: 0 }),
        status: 0,
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
      }
    );
    await expect(card.getByRole('heading', { name: recipe.name! })).toBeVisible();
    await page.getByTestId('cook-mode-btn').click();
    await expect(page.getByTestId('cooks-mode-step-next')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-recipe-name')).toHaveText(recipe.name!);
    expect(scheduleGetCount).toBeLessThanOrEqual(1);
    expect(mutations).toEqual([]);
  });
});

test.describe('Shell bootstrap network budget', () => {
  test('/home load issues 1 GET /api/bootstrap + 1 /api/stream with 0 redundant startup calls, and /planner reuses week 0', async ({
    page,
  }) => {
    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
    await setupCommonRoutes(page, undefined, { sseMode: 'connected-once' });

    const apiPaths: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith('/api/')) {
        apiPaths.push(`${request.method()} ${url.pathname}`);
      }
    });

    await page.goto('/home');
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible({ timeout: 10000 });
    await expect.poll(() => apiPaths.filter((entry) => entry === 'GET /api/stream').length).toBe(1);

    expect(apiPaths.filter((entry) => entry === 'GET /api/bootstrap')).toHaveLength(1);
    expect(apiPaths.filter((entry) => entry === 'GET /api/stream')).toHaveLength(1);

    const forbiddenStartup = [
      'GET /api/health',
      'GET /api/family',
      'GET /api/family/me',
      'GET /api/feature-flags',
      'GET /api/captures/activity',
      'GET /api/discovery/session',
      'GET /api/goto/active',
      'GET /api/schedule',
    ];
    for (const forbidden of forbiddenStartup) {
      expect(apiPaths).not.toContain(forbidden);
    }

    let releaseSchedule!: () => void;
    const scheduleGate = new Promise<void>((resolve) => {
      releaseSchedule = resolve;
    });
    const initScheduleRequests: string[] = [];
    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        const url = new URL(route.request().url());
        if (!url.searchParams.has('referenceWeekStartDate')) {
          initScheduleRequests.push(route.request().url());
        }
        await scheduleGate;
        await route.fallback();
      }
    );
    try {
      await page.getByTestId('nav-item-planner').first().click();
      await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10000 });
      expect(initScheduleRequests).toEqual([]);
    } finally {
      releaseSchedule();
    }
  });
});
