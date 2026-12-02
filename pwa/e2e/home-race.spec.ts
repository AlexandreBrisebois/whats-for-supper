import { test, expect } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import { MOCK_IDS, builders, setupCommonRoutes, mockSseWithRecipeReady } from './mock-api';

test.describe('Home Command Center — Optimistic UI Race Fix', () => {
  test.beforeEach(async ({ page }) => {
    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);

    await setupCommonRoutes(page);

    // Mock active family GOTO
    await page.route(
      (url) => url.pathname.includes('/api/goto/active'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              description: 'Mock Recipe',
              recipeId: MOCK_IDS.RECIPE_LASAGNA,
              status: 'ready',
            },
          }),
        });
      }
    );

    // Mock SSE to emit recipe_ready for the GOTO recipe — this is what makes
    // confirm-goto-btn appear (replaces the old polling-based status check).
    await mockSseWithRecipeReady(page, MOCK_IDS.RECIPE_LASAGNA);

    // Mock initial schedule: Today is empty (shows pivot card)
    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const url = new URL(route.request().url());
        const weekOffset = url.searchParams.get('weekOffset');

        if (weekOffset === '0') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 0,
                calendar: builders.deploymentCalendar() as any,
                weekStartDate: '2026-05-04' as any,
                days: [],
              },
            }),
          });
        } else {
          await route.continue();
        }
      }
    );

    await page.goto('/home');

    // Wait for the pivot card to be visible - this ensures sync is done
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible({ timeout: 10000 });
  });

  test('Confirming GOTO shows the menu card immediately (optimistic)', async ({ page }) => {
    // 1. Mock assign API to NEVER resolve
    let assignCalled = false;
    await page.route(
      (url) => url.pathname.includes('/api/schedule/assign'),
      async () => {
        assignCalled = true;
      }
    );

    // 2. Ensure Pivot Card is visible with GOTO ready — button appears only when ready
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
    const confirmBtn = page.getByTestId('confirm-goto-btn');
    await expect(confirmBtn).toBeVisible({ timeout: 10000 });
    await expect(confirmBtn).toBeEnabled();

    // 3. Click Confirm GOTO
    await confirmBtn.click();

    // 4. VERIFY: TonightMenuCard should appear IMMEDIATELY
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible({ timeout: 2000 });
    await expect(page.getByText('Mock Recipe').first()).toBeVisible();

    // Also verify Pivot Card is gone
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();

    expect(assignCalled).toBe(true);
  });

  test('Pending GOTO transitions to ready via SSE recipe_ready event', async ({ page }) => {
    // Override the GOTO mock to start as pending
    let activeCallCount = 0;
    await page.route(
      (url) => url.pathname.includes('/api/goto/active'),
      async (route) => {
        activeCallCount++;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              description: 'Mock Recipe',
              recipeId: MOCK_IDS.RECIPE_LASAGNA,
              status: activeCallCount === 1 ? 'pending' : 'ready',
            },
          }),
        });
      }
    );

    // Reload to pick up the new mock (beforeEach already set mockSseWithRecipeReady)
    await page.goto('/home');

    // confirm-goto-btn must appear driven by the SSE recipe_ready event
    const confirmBtn = page.getByTestId('confirm-goto-btn');
    await expect(confirmBtn).toBeVisible({ timeout: 20000 });
    await expect(confirmBtn).toBeEnabled();
    await expect(page.getByText('Mock Recipe').first()).toBeVisible();
  });
});

test('ready Go-To shows tonight’s recipe before assignment responds and retains it after reload', async ({
  page,
}) => {
  const calendar = builders.deploymentCalendar();
  const recipe = builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CHICKEN });
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);

  // Keep this assignment fixture independent of GOTO and unrelated live events.
  await setupCommonRoutes(page, calendar);
  await page.route('**/api/goto/active', (route) =>
    route.fulfill({
      json: { data: { recipeId: recipe.id, description: recipe.name, status: 'ready' } },
    })
  );
  let committed = false;
  const readSchedule = () => {
    const schedule = builders.scheduleDays(0, calendar);
    if (committed) {
      const firstDay = schedule.days[0];
      if (!firstDay) throw new Error('Expected first schedule day');
      firstDay.recipe = recipe;
    }
    return schedule;
  };
  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ json: { data: readSchedule() } });
    }
  );
  await page.route('**/api/stream', async (route) => {
    // HTTP 204 stops EventSource reconnects; a finite SSE body would replay an
    // empty snapshot while the assignment is deliberately held below.
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/schedule/fill-the-gap**', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({ json: { data: [recipe] } });
  });

  let releaseAssignment!: () => void;
  const assignmentGate = new Promise<void>((resolve) => {
    releaseAssignment = resolve;
  });
  let assignmentReleased = false;
  await page.route('**/api/schedule/assign**', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await assignmentGate;
    assignmentReleased = true;
    // Publish the same committed state to schedule reads and subsequent document loads.
    committed = true;
    await route.fulfill({ json: { data: { message: 'Recipe assigned', displacedRecipe: null } } });
  });

  try {
    await page.goto('/home');
    await expect(page.getByTestId('tonight-pivot-card')).toBeVisible();
    const assignmentRequest = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === '/api/schedule/assign' && request.method() === 'POST'
    );
    await page.getByTestId('confirm-goto-btn').click();
    const request = await assignmentRequest;
    expect(request.postDataJSON()).toMatchObject({
      recipeId: recipe.id,
      weekOffset: 0,
      dayIndex: 0,
    });
    expect(new URL(request.url()).searchParams.get('referenceWeekStartDate')).toBe(
      calendar.referenceWeekStartDate
    );

    const menu = page.getByTestId('tonight-menu-card');
    await expect(page.getByTestId('quick-find-modal')).not.toBeVisible();
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole('heading', { name: recipe.name!, exact: true }).first()
    ).toBeVisible();
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
    expect(assignmentReleased).toBe(false);

    const assignmentResponse = page.waitForResponse((response) => response.request() === request);
    releaseAssignment();
    expect((await assignmentResponse).ok()).toBe(true);

    // A new document must recover the committed recipe, not the old optimistic store.
    await page.reload();
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole('heading', { name: recipe.name!, exact: true }).first()
    ).toBeVisible();
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
  } finally {
    releaseAssignment();
    await page.unrouteAll({ behavior: 'wait' });
  }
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
      'GET /api/discovery/categories',
      'GET /api/goto/active',
      'GET /api/schedule',
    ];
    for (const forbidden of forbiddenStartup) {
      expect(apiPaths).not.toContain(forbidden);
    }

    // Navigating to /planner at offset 0 renders loaded week-zero bootstrap state immediately
    // without waiting on weekStore.init(0) / ensureCalendar().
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
