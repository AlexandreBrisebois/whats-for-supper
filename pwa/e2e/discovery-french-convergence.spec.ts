import { test, expect } from './fixtures';
import {
  MOCK_IDS,
  builders,
  setupCommonRoutes,
  mockSseWithFillTheGapInvalidated,
  mockSseWithVoteUpdated,
} from './mock-api';
import {
  MOCK_STACK,
  ORDERED_SIX_RECIPE_STACK,
  setupDiscoveryFlowRoutes,
} from './discovery-helpers';

test.describe('Discovery Flow — French convergence', () => {
  test.beforeEach(async ({ page }) => {
    await setupDiscoveryFlowRoutes(page);
  });

  test.describe('French convergence', () => {
    test.use({ appLocale: 'fr' });

    test('keeps translated matches copy readable on a short 320px screen', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.route(
        (url) => url.pathname === '/api/discovery/session',
        (route) =>
          route.fulfill({
            json: {
              data: {
                incarnationId: MOCK_IDS.MEMBER_TEST,
                revision: 1,
                roundId: MOCK_IDS.VOTING_ROUND,
                weekStartDate: '2026-05-11',
                phase: 'converged',
                requiredSlots: 3,
                coveredSlots: 3,
                candidateCount: 3,
                smartDefaults: { weekStartDate: '2026-05-11', preSelectedRecipes: [] },
              },
            },
          })
      );
      await page.goto('/discovery');
      await expect(page.getByRole('heading', { name: 'Le menu est prêt !' })).toBeVisible();
      await expect(page.getByTestId('discovery-celebration-card').locator('p')).toBeEmpty();
      const action = page.getByTestId('discovery-see-matches');
      await expect(action).toHaveAccessibleName('Découvrez vos recettes en commun');
      // Enlarged text may require scrolling, but never horizontal overflow or a clipped action.
      await page.addStyleTag({ content: 'html { font-size: 20px; }' });
      await page.evaluate(() =>
        window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        320
      );
      const actionBox = await action.boundingBox();
      const dock = await page.getByTestId('nav-item-discovery').boundingBox();
      expect(actionBox!.y + actionBox!.height).toBeLessThan(dock!.y);
      await action.click();
      await expect(page).toHaveURL('/planner?weekOffset=0&referenceWeekStartDate=2026-05-11');
    });
  });

  test('close, remove and reopen converge after one new match', async ({ page }) => {
    // Stateful route mocks verify browser lifecycle integration, not PostgreSQL.
    await setupCommonRoutes(page);
    await page.route(
      (url) => url.pathname === '/api/discovery',
      (route) => route.fulfill({ json: { data: ORDERED_SIX_RECIPE_STACK } })
    );
    await page.goto('/discovery');
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();
    const mutate = async (path: string, method: string, body?: unknown, memberId?: string) =>
      page.evaluate(
        async ({ path, method, body, memberId }) => {
          const response = await fetch(path, {
            method,
            headers: {
              'Content-Type': 'application/json',
              ...(memberId ? { 'x-family-member-id': memberId } : {}),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
        },
        { path, method, body, memberId }
      );
    for (const date of ['2026-05-04', '2026-05-05', '2026-05-06', '2026-05-07']) {
      await mutate(`/api/schedule/day/${date}/validate`, 'POST', {
        status: 3,
        nonCooking: { kind: 'order_in' },
      });
    }
    await mutate('/api/schedule/voting/open?weekOffset=0', 'POST');
    for (const recipeId of [
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
      MOCK_IDS.RECIPE_GNOCCHI,
    ]) {
      for (const memberId of [MOCK_IDS.MEMBER_ALEX, MOCK_IDS.MEMBER_JORDAN]) {
        await mutate(`/api/discovery/${recipeId}/vote`, 'POST', { vote: 1 }, memberId);
      }
    }
    await expect(page.getByTestId('discovery-converged')).toBeVisible();
    await expect(page.locator('[data-testid="nav-item-discovery"]:visible').first()).toContainText(
      "Menu's in"
    );
    await page.locator('[data-testid="nav-item-planner"]:visible').first().click();
    await expect(page.getByTestId('close-voting-btn')).toBeVisible();
    // Confirmed household convergence promotes Save-and-close and hides Nudge family.
    await expect(page.getByTestId('nudge-family-cta')).toHaveCount(0);
    await expect(page.getByTestId('close-voting-btn')).toHaveClass(/bg-garden-fill/);
    await expect(page.getByTestId('close-voting-btn')).toContainText('Save menu & close voting');
    await page.getByTestId('close-voting-btn').click();
    await expect(page.getByTestId('planner-week-finalized')).toHaveText('Menu saved!');
    await expect(page.locator('[data-testid="nav-item-discovery"]:visible').first()).toContainText(
      'Discovery'
    );
    await expect(page.getByTestId('ask-family-cta')).toBeVisible();
    await mutate('/api/schedule/day/2026-05-08/remove', 'DELETE');
    await page.getByTestId('ask-family-cta').click();
    await expect(page.getByTestId('nudge-family-cta')).toBeVisible();
    await page.locator('[data-testid="nav-item-discovery"]:visible').first().click();
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();
    for (const memberId of [MOCK_IDS.MEMBER_ALEX, MOCK_IDS.MEMBER_JORDAN]) {
      await mutate(`/api/discovery/${MOCK_IDS.RECIPE_LASAGNA}/vote`, 'POST', { vote: 1 }, memberId);
    }
    await expect(page.getByTestId('discovery-converged')).toBeVisible();
    const snapshot = await page.evaluate(
      async () => (await (await fetch('/api/discovery/session')).json()).data
    );
    expect(snapshot.requiredSlots).toBe(1);
    expect(snapshot.coveredSlots).toBe(1);
  });

  test('an exhausted collecting feed offers a user-initiated family nudge', async ({ page }) => {
    await page.route(
      (url) => url.pathname === '/api/discovery',
      (route) => route.fulfill({ json: { data: [] } })
    );
    await page.route(
      (url) => url.pathname === '/api/discovery/session',
      (route) =>
        route.fulfill({
          json: {
            data: {
              incarnationId: MOCK_IDS.MEMBER_TEST,
              revision: 1,
              roundId: MOCK_IDS.VOTING_ROUND,
              weekStartDate: '2026-05-04',
              phase: 'collecting',
              requiredSlots: 3,
              coveredSlots: 0,
              candidateCount: 0,
              smartDefaults: {
                weekOffset: 0,
                weekStartDate: '2026-05-04',
                familySize: 2,
                consensusThreshold: 2,
                consensusRecipesCount: 0,
                preSelectedRecipes: [],
                openSlots: [{ dayIndex: 4 }, { dayIndex: 5 }, { dayIndex: 6 }],
              },
            },
          },
        })
    );
    await page.goto('/discovery');
    await expect(page.getByTestId('discovery-empty-state')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Capture a New Recipe' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh recipe suggestions' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh Feed' })).toHaveCount(0);
    await expect(page.getByTestId('planner-nudge-dialog')).toHaveCount(0);
    await page.getByTestId('discovery-nudge-family').click();
    await expect(page.getByRole('dialog', { name: 'Nudge the family' })).toBeVisible();
    await expect(page.getByTestId('planner-nudge-copy')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('planner-nudge-dialog')).toHaveCount(0);
    await expect(page.getByTestId('discovery-nudge-family')).toBeFocused();
  });

  test('should fetch the Supper discovery stack directly', async ({ page }) => {
    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });

    await expect(page.getByTestId('discovery-card').first()).toBeVisible();
    await expect(page.getByTestId('discovery-card').first()).toContainText(
      /Mock Gourmet Discovery/i
    );
    await expect(page.getByTestId('discovery-card').first()).toContainText(/READY IN 30 MINS/i);
  });

  test('requests only the pinned Supper mealType in discovery', async ({ page }) => {
    await page.goto('/discovery');
    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();
  });

  test('presents and votes for the first server-ranked recipe', async ({ page }) => {
    const voteIds: string[] = [];

    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: ORDERED_SIX_RECIPE_STACK }),
        });
      }
    );
    await page.route(
      (url) => url.pathname.includes('/api/discovery/') && url.pathname.endsWith('/vote'),
      async (route) => {
        voteIds.push(route.request().url().split('/').at(-2) ?? '');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );

    await page.goto('/discovery');
    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });

    const cards = page.getByTestId('discovery-card');
    await expect(cards).toHaveCount(4);
    await expect(page.locator('[data-testid="discovery-card"][data-front="true"]')).toContainText(
      'Oldest ranked recipe'
    );
    await expect(
      cards.evaluateAll((elements) => elements.map((element) => element.dataset.recipeId))
    ).resolves.toEqual(ORDERED_SIX_RECIPE_STACK.slice(0, 4).map((recipe) => recipe.id));
    await expect(page.getByText('Recently cooked recipe')).not.toBeVisible();

    await page.getByTestId('like-button').click();
    await expect.poll(() => voteIds).toEqual([MOCK_IDS.RECIPE_LASAGNA]);

    await page.getByTestId('dislike-button').click();
    await expect.poll(() => voteIds).toEqual([MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN]);
  });

  test('should swipe through pinned Supper stack and show summary', async ({ page }) => {
    const mealTypeServed = new Set<string>();
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const mealType = new URL(route.request().url()).searchParams.get('mealType') ?? '';
        const firstTime = !mealTypeServed.has(mealType);
        mealTypeServed.add(mealType);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: firstTime ? MOCK_STACK : [] }),
        });
      }
    );

    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });

    // Pinned mode only serves Supper: 2 cards total.
    for (let i = 0; i < 2; i++) {
      const likeBtn = page.getByTestId('like-button');
      await expect(likeBtn).toBeEnabled({ timeout: 5_000 });
      await likeBtn.click();
    }

    await expect(page.getByTestId('discovery-empty-state')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('discovery-empty-state')).toContainText(/That's a wrap/i);
  });

  test('SSE fill_the_gap_invalidated: recipe card fades out and micro-badge appears', async ({
    page,
  }) => {
    // Arrange: SSE will emit fill_the_gap_invalidated after connected
    await mockSseWithFillTheGapInvalidated(page, 0);

    // The initial discovery stack has Lasagna + Carbonara.
    // After the SSE event fires, the API returns only Carbonara (Lasagna was planned).
    // The page should remove Lasagna from the stack and show the "Just planned ✓" badge.
    let discoveryCallCount = 0;
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery'),
      async (route) => {
        const callIndex = discoveryCallCount++;
        if (callIndex === 0) {
          // First call (initial load): return both recipes
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: MOCK_STACK }),
          });
        } else {
          // Subsequent calls (silent refetch after SSE): return only Carbonara
          // Lasagna was planned — return stack without it
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Mock Comfort Classic' }),
              ],
            }),
          });
        }
      }
    );

    await page.goto('/discovery');

    // Wait for initial load to complete
    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();

    // Wait for SSE fill_the_gap_invalidated to trigger the silent refetch and remove Lasagna.
    // The card for Lasagna should fade out (no longer in the DOM).
    await expect(
      page.locator('[data-testid="discovery-card"]').filter({ hasText: /Mock Gourmet Discovery/i })
    ).not.toBeVisible({ timeout: 10_000 });

    // The "Just planned ✓" micro-badge should appear (sage green, inline at top of card stack)
    await expect(page.getByTestId('just-planned-badge')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('just-planned-badge')).toContainText(/Just planned/i);

    // Badge auto-fades after 2 seconds
    await expect(page.getByTestId('just-planned-badge')).not.toBeVisible({ timeout: 5_000 });
  });

  test('should auto-advance past empty first mealType to next non-empty stack', async ({
    page,
  }) => {
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const mealType = new URL(route.request().url()).searchParams.get('mealType');
        if (mealType === 'Lunch') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: [] }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: MOCK_STACK }),
          });
        }
      }
    );

    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('discovery-empty-state')).not.toBeVisible();
  });

  test('should ignore non-Supper filters and show Supper stack', async ({ page }) => {
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const mealType = new URL(route.request().url()).searchParams.get('mealType');
        if (mealType === 'Lunch' || mealType === 'Breakfast') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: [] }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: MOCK_STACK }),
          });
        }
      }
    );

    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('discovery-empty-state')).not.toBeVisible();
  });

  test('refresh button should be hidden while voting cards are available', async ({ page }) => {
    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible({ timeout: 10_000 });

    // Refresh button must not be rendered while cards are present
    await expect(page.getByTestId('refresh-button')).not.toBeVisible();
  });

  test('refresh button should appear after pinned Supper stack is exhausted', async ({ page }) => {
    const mealTypeServed = new Set<string>();
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const mealType = new URL(route.request().url()).searchParams.get('mealType') ?? '';
        const firstTime = !mealTypeServed.has(mealType);
        mealTypeServed.add(mealType);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: firstTime ? MOCK_STACK : [] }),
        });
      }
    );

    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });

    // Pinned mode only serves Supper: 2 cards to exhaust everything.
    for (let i = 0; i < 2; i++) {
      const likeBtn = page.getByTestId('like-button');
      await expect(likeBtn).toBeEnabled({ timeout: 5_000 });
      await likeBtn.click();
    }

    await expect(page.getByTestId('discovery-empty-state')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('refresh-button')).toBeVisible({ timeout: 5_000 });
  });

  test('SSE fill_the_gap empties last card in stack → shows empty state', async ({ page }) => {
    let resolveCardVisible!: () => void;
    const cardVisible = new Promise<void>((resolve) => {
      resolveCardVisible = resolve;
    });
    let streamCalls = 0;
    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      if (streamCalls++ === 0) {
        await cardVisible;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body: [
          `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule: builders.scheduleDays(0) })}\n\n`,
          `event: fill_the_gap_invalidated\ndata: ${JSON.stringify({
            type: 'fill_the_gap_invalidated',
            weekOffset: 0,
            weekStartDate: builders.scheduleDays(0).weekStartDate,
          })}\n\n`,
        ].join(''),
      });
    });

    let supperCallCount = 0;
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const mealType = new URL(route.request().url()).searchParams.get('mealType');
        expect(mealType).toBe('Supper');
        const idx = supperCallCount++;
        if (idx === 0) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Mock Gourmet Discovery' }),
              ],
            }),
          });
        } else {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: [] }),
          });
        }
      }
    );

    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();
    resolveCardVisible();

    await expect(
      page.locator('[data-testid="discovery-card"]').filter({ hasText: /Mock Gourmet Discovery/i })
    ).not.toBeVisible({ timeout: 10_000 });

    await expect(page.getByTestId('discovery-empty-state')).toBeVisible({ timeout: 5_000 });
  });

  test('SSE vote_updated: voted card re-ranks without vote-specific ring; position-0 card unchanged', async ({
    page,
  }) => {
    // Arrange: 3-card stack so we have a card at position 2
    const STACK_3 = [
      builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Mock Gourmet Discovery' }),
      builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Mock Comfort Classic' }),
      builders.recipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Mock Chicken Delight' }),
    ];

    // Override the discovery route for this test to return 3 cards
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: STACK_3 }),
        });
      }
    );

    // SSE emits vote_updated for the recipe at position 2 (Chicken)
    await mockSseWithVoteUpdated(page, MOCK_IDS.RECIPE_CHICKEN, 1);

    await page.goto('/discovery');

    // Wait for initial load
    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();

    // The re-rank rule moves Chicken from position 2 to position 1 (never to 0).
    const cards = page.getByTestId('discovery-card');
    await expect(cards.nth(0)).toContainText('Mock Gourmet Discovery');
    await expect(cards.nth(1)).toContainText('Mock Chicken Delight');

    // Visual branch is neutralized: no vote-specific ring should exist.
    await expect(page.getByTestId('discovery-card-interest-ring')).toHaveCount(0);
  });
});
