import { test, expect, type Page } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  setupCommonRoutes,
  currentMonday,
  toDateStr,
  mockSseWithSlotUpdate,
  mockSseWithConnectedSchedule,
} from './mock-api';

test.describe('Home Command Center — Planner → todayStore propagation (Group C)', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([
        { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
      ]);

    await setupCommonRoutes(page);
  });

  // C7: Page reload after "Take Out" does not show pivot card (already covered in B5 reload test above)
  // This test confirms the same behaviour holds after the todayStore refactor.
  test('Page reload after "Take Out" (no recipe) does not show pivot card — post-todayStore refactor', async ({
    page,
  }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    let orderInDone = false;

    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const reqUrl = new URL(route.request().url());
        if (reqUrl.searchParams.get('weekOffset') === '0' && route.request().method() === 'GET') {
          if (!orderInDone) {
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                data: { ...builders.scheduleDays(), weekOffset: 0, days: [] },
              }),
            });
          } else {
            const days = Array.from({ length: 7 }, (_, i) => {
              const d = new Date(monday);
              d.setUTCDate(monday.getUTCDate() + i);
              const dateStr = toDateStr(d);
              return { date: dateStr, status: dateStr === today ? 3 : 0, recipe: null };
            });
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days } }),
            });
          }
        } else {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        }
      }
    );

    await page.route(
      (url) => url.pathname.includes('/api/schedule/day/') && url.pathname.endsWith('/validate'),
      async (route) => {
        orderInDone = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/home');
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();

    await page.getByTestId('order-in-btn').click();
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible({ timeout: 3000 });

    // Override the SSE route to send status:3 for today before reload.
    // Without this, the SSE `connected` event races against the GET schedule response,
    // and the status:0 from SSE can reset todayStore, causing the pivot card to reappear.
    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setUTCDate(monday.getUTCDate() + i);
        const dateStr = toDateStr(d);
        return {
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          date: dateStr,
          recipe: null,
          status: dateStr === today ? 3 : 0,
        };
      });
      const body = `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule: { ...builders.scheduleDays(), weekOffset: 0, locked: false, status: 0, days } })}\n\n`;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body,
      });
    });

    // Reload — server returns status:3 for today
    await page.reload();
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
  });
});

// The app-shell nav medallion owns the shared-session handoff; Home carries no voting UI.
test.describe('Home active voting handoff', () => {
  const round = (week = '2026-05-04', phase = 'collecting', revision = 1) => ({
    incarnationId: MOCK_IDS.MEMBER_TEST,
    revision,
    roundId: MOCK_IDS.VOTING_ROUND,
    weekStartDate: week,
    phase,
    requiredSlots: 3,
    coveredSlots: phase === 'converged' ? 3 : 1,
    candidateCount: 3,
    smartDefaults: {
      familySize: 2,
      consensusThreshold: 2,
      consensusRecipesCount: 3,
      weekOffset: 0,
      weekStartDate: week,
      preSelectedRecipes: [],
      openSlots: [{ dayIndex: 4 }, { dayIndex: 5 }, { dayIndex: 6 }],
    },
  });

  async function prepare(page: Page) {
    await page.context().addCookies([
      {
        name: 'x-family-member-id',
        value: MOCK_IDS.MEMBER_ALEX,
        url: process.env.BASE_URL || 'http://127.0.0.1:3000',
        httpOnly: true,
      },
    ]);
    await setupCommonRoutes(page);
    // Keep the real layout stream and store, with network delivery at the mock boundary.
    await mockSseWithConnectedSchedule(page, builders.scheduleDays(0) as unknown as ScheduleDays);
  }

  async function emit(page: Page, snapshot: ReturnType<typeof round>) {
    await expect.poll(() => page.evaluate(() => !!(window as any).__sseSource)).toBe(true);
    await page.evaluate((session) => {
      (window as any).__sseSource.dispatchEvent(
        new MessageEvent('voting_session_updated', { data: JSON.stringify({ session }) })
      );
    }, snapshot);
  }

  const medallion = (page: Page) =>
    page.locator('[data-testid="nav-item-discovery"]:visible').first();
  const homeVotingIds = [
    'voting-nudge-card',
    'voting-nudge-vote-now',
    'home-see-matches',
    'home-voting-status',
    'voting-nudge-dismiss',
  ];
  async function assertNavA11y(page: Page) {
    const rootSelector = '[data-testid="app-bottom-navigation"]';
    await assertCookbookVisualA11y(page, { rootSelector, contrastLevel: 'aa' });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, { rootSelector, contrastLevel: 'aaa' });
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
    });
  }

  async function expectNoHomeVoting(page: Page) {
    for (const id of homeVotingIds) await expect(page.getByTestId(id)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Vote Now|See your matches|Retry/ })).toHaveCount(
      0
    );
  }

  for (const week of ['2026-05-04', '2026-05-11', '2026-06-01']) {
    test(`Home stays voting-free while collecting round ${week}; the nav medallion enters Discovery`, async ({
      page,
    }) => {
      await prepare(page);
      await page.route('**/api/discovery/session', (route) =>
        route.fulfill({ json: { data: round(week) } })
      );
      await page.goto('/home');
      await expect(page.getByTestId('quick-capture-trigger')).toBeVisible();
      await expect(page.getByTestId('home-browse-all-trigger')).toHaveCount(0);
      await expectNoHomeVoting(page);
      await expect(medallion(page)).toHaveAttribute('href', '/discovery');
      await medallion(page).click();
      await expect(page).toHaveURL(/\/discovery$/);
    });
  }

  for (const target of [
    { name: 'iPad', width: 820, height: 1180 },
    { name: 'iPhone', width: 390, height: 844 },
    { name: 'Pixel', width: 412, height: 915 },
  ]) {
    test(`Converged nav medallion preserves absolute week and Planner tab on ${target.name}`, async ({
      page,
    }) => {
      await page.setViewportSize(target);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await prepare(page);
      const current = round('2026-06-01', 'converged');
      await page.route('**/api/discovery/session', (route) =>
        route.fulfill({ json: { data: current } })
      );
      await page.goto('/home');
      await expect(medallion(page)).toContainText("Menu's in");
      await expectNoHomeVoting(page);
      await expect(page.getByText('Your matches are ready to review and save.')).toHaveCount(0);
      await page.getByRole('link', { name: 'Planner', exact: true }).click();
      await page.getByTestId('next-week').click();
      await page.getByTestId('grocery-tab').click();
      // Mobile groceries cover shell links. Browser Back preserves the in-memory tab.
      await page.goBack();
      await expect(medallion(page)).toContainText("Menu's in");
      await assertNavA11y(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true
      );
      // Browser week rollover must not reinterpret the round's absolute Monday.
      await page.clock.setFixedTime(new Date('2026-06-08T12:00:00Z'));
      const mutations: string[] = [];
      const reads: string[] = [];
      page.on('request', (request) => {
        if (
          request.url().includes('/api/') &&
          !['GET', 'HEAD', 'OPTIONS'].includes(request.method())
        )
          mutations.push(request.url());
        if (new URL(request.url()).pathname === '/api/schedule') reads.push(request.url());
      });
      await medallion(page).focus();
      await expect(medallion(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/planner\?weekOffset=0&referenceWeekStartDate=2026-06-01$/);
      await expect(page.getByTestId('planner-tab')).toHaveClass(/bg-white/);
      await expect
        .poll(() =>
          reads.some(
            (url) => new URL(url).searchParams.get('referenceWeekStartDate') === '2026-06-01'
          )
        )
        .toBe(true);
      expect(mutations).toEqual([]);
    });
  }

  test('Nav medallion reconciles live convergence, stale frames, close, reopen and resume', async ({
    page,
  }) => {
    await prepare(page);
    let current = round();
    await page.route('**/api/discovery/session', (route) =>
      route.fulfill({ json: { data: current } })
    );
    await page.goto('/home');
    await expectNoHomeVoting(page);
    await expect(medallion(page)).toContainText('Discovery');
    current = round('2026-05-04', 'converged', 3);
    await emit(page, current);
    await expect(medallion(page)).toContainText("Menu's in");
    await emit(page, round('2026-05-04', 'collecting', 2));
    await expect(medallion(page)).toContainText("Menu's in");
    current = round('2026-05-04', 'unowned', 4);
    await emit(page, current);
    await expect(medallion(page)).toContainText('Discovery');
    await expectNoHomeVoting(page);
    current = { ...round('2026-05-11', 'collecting', 5), roundId: MOCK_IDS.MEMBER_JORDAN };
    // A missed reopen is recovered by the existing pageshow listener.
    await page.evaluate(() => dispatchEvent(new Event('pageshow')));
    await expect(medallion(page)).toContainText('Discovery');
    current = { ...current, phase: 'converged', revision: 6, coveredSlots: 3 };
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(medallion(page)).toContainText("Menu's in");
    await expectNoHomeVoting(page);
  });

  test('Home shows no voting status or retry while the session read fails; the medallion stays ochre', async ({
    page,
  }) => {
    await prepare(page);
    await page.route('**/api/discovery/session', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({ status: 400, json: { message: 'Unavailable' } });
    });
    await page.goto('/home');
    await expect(page.getByTestId('quick-capture-trigger')).toBeVisible();
    await expectNoHomeVoting(page);
    await expect(medallion(page)).toContainText('Discovery');
    await expect(medallion(page)).toHaveAttribute('href', '/discovery');
  });

  test.describe('French nav medallion', () => {
    test.use({ appLocale: 'fr' });
    for (const target of [
      { name: 'iPad', width: 820, height: 1180 },
      { name: 'iPhone', width: 390, height: 844 },
      { name: 'Pixel', width: 412, height: 915 },
    ]) {
      test(`communicates the converged menu on ${target.name} without a Home card`, async ({
        page,
      }) => {
        await page.setViewportSize(target);
        await prepare(page);
        await page.route('**/api/family', (route) =>
          route.request().method() === 'GET'
            ? route.fulfill({
                json: {
                  data: [
                    builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, preferredLanguage: 'fr' }),
                  ],
                },
              })
            : route.fallback()
        );
        await page.route('**/api/discovery/session', (route) =>
          route.fulfill({ json: { data: round('2026-05-11', 'converged') } })
        );
        await page.goto('/home');
        await expect(medallion(page)).toContainText('Menu prêt');
        await expect(medallion(page)).toHaveAttribute(
          'aria-label',
          'Menu prêt — voir les choix du menu'
        );
        await expect(page.getByText('Le menu est prêt', { exact: true })).toHaveCount(0);
        await assertNavA11y(page);
        await expectNoHomeVoting(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true
        );
      });
    }
  });
});

test('Home expanded assigned ingredients and captured Cook share six portions without writes', async ({
  page,
}) => {
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  await setupCommonRoutes(page, builders.deploymentCalendar({ today: '2026-05-04' }), {
    supperServings: {
      knownRecipe: {
        id: MOCK_IDS.RECIPE_SPAGHETTI,
        basis: 2,
        quantity: 200,
        ingredient: 'pasta',
        unit: 'g',
      },
    },
  });
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);
  await page.goto('/onboarding');
  await page.evaluate(
    async ({ id }) => {
      const state = (
        await (
          await fetch('/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-05-04')
        ).json()
      ).data;
      const defaults = await fetch('/api/schedule/servings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedVersion: state.version,
          weekOffset: 0,
          referenceWeekStartDate: '2026-05-04',
          defaultServings: 6,
          days: [],
        }),
      });
      if (!defaults.ok) throw new Error('Could not configure fixture portions');
      const assignment = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId: id }),
      });
      if (!assignment.ok) throw new Error('Could not seed captured supper');
    },
    { id: MOCK_IDS.RECIPE_SPAGHETTI }
  );
  const snapshot = () =>
    page.evaluate(async () => ({
      schedule: await (
        await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')
      ).json(),
      portions: await (
        await fetch('/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-05-04')
      ).json(),
    }));
  const before = await snapshot();
  const writes: string[] = [];
  const reads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['GET', 'HEAD'].includes(request.method()) && url.pathname.startsWith('/api/'))
      writes.push(request.method() + ' ' + url.pathname);
    if (url.pathname.endsWith('/ingredient-projection')) reads.push(url.search);
  });
  await page.goto('/home');
  await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
  await page.getByTestId('tonight-ingredients-toggle').click();
  await expect(page.getByTestId('tonight-menu-card')).toContainText('600 g pasta');
  await expect(page.getByTestId('ingredients-info-title')).toContainText('6 portions');
  await page.getByTestId('cook-mode-btn').click();
  await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
  await expect(page.getByTestId('cooks-mode-overlay')).toContainText('600 g pasta');
  expect(reads.length).toBeGreaterThanOrEqual(2);
  expect(new Set(reads).size).toBe(1);
  expect(writes).toEqual([]);
  expect(await snapshot()).toEqual(before);
});

for (const appLocale of ['en', 'fr'] as const) {
  for (const contrast of ['standard', 'high'] as const) {
    test.describe(`Plan B Go back chrome ${appLocale} ${contrast}`, () => {
      test.use({ appLocale });

      test('Go back meets target size, focus, contrast and hover requirements', async ({
        page,
      }) => {
        const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
        await page.context().addCookies([
          {
            name: 'x-family-member-id',
            value: MOCK_IDS.MEMBER_ALEX,
            url: baseUrl,
            httpOnly: true,
          },
        ]);
        await setupCommonRoutes(page);

        await page.setViewportSize({ width: 390, height: 844 });
        const today = toDateStr(currentMonday());
        if (!today) throw new Error('Expected today date string');
        const lasagnaRecipe = builders.scheduleRecipe({
          id: MOCK_IDS.RECIPE_LASAGNA,
          name: 'Test Lasagna',
          image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
        });
        await mockSseWithSlotUpdate(page, { date: today, recipe: lasagnaRecipe, status: 0 });
        await page.route(
          (url) => url.pathname.includes('/api/schedule'),
          async (route) => {
            const url = new URL(route.request().url());
            if (url.pathname.endsWith('/fill-the-gap')) {
              await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                  data: [
                    builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Test Chicken' }),
                  ],
                }),
              });
            } else if (
              url.pathname.endsWith('/api/schedule') &&
              route.request().method() === 'GET'
            ) {
              const monday = currentMonday();
              const days = Array.from({ length: 7 }, (_, i) => {
                const d = new Date(monday);
                d.setUTCDate(monday.getUTCDate() + i);
                const dateStr = toDateStr(d);
                return {
                  date: dateStr,
                  status: 0,
                  recipe: dateStr === today ? lasagnaRecipe : null,
                };
              });
              await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days } }),
              });
            } else {
              await route.fallback();
            }
          }
        );

        await page.goto('/home');
        await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
        if (contrast === 'high') {
          await page.evaluate(() => {
            document.documentElement.dataset.contrast = 'high';
          });
        }
        await page.getByTestId('skip-tonight-btn').click();
        await page.getByTestId('recovery-action-pick-else').click();
        await page.getByTestId('quick-find-select').click();
        await expect(page.getByTestId('recovery-action-tomorrow')).toBeVisible();

        const back = page.getByTestId('recovery-go-back');
        await expect(back).toBeVisible();
        const box = await back.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(48);
        expect(box!.width).toBeGreaterThanOrEqual(48);

        await back.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(back).toBeFocused();
        const outline = await back.evaluate((el) => {
          const s = getComputedStyle(el);
          return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
        });
        expect(outline.style).not.toBe('none');
        expect(outline.width).toBeGreaterThanOrEqual(2);

        await back.hover();
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="recovery-go-back"]',
          contrastLevel: contrast === 'high' ? 'aaa' : 'aa',
        });
      });
    });
  }
}
