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

test.describe('Discovery Flow', () => {
  let discoveryRequests: Array<{ mealType: string | null; hasCategory: boolean }> = [];

  test.beforeEach(async ({ page }) => {
    ({ discoveryRequests } = await setupDiscoveryFlowRoutes(page));
  });

  test.afterEach(() => {
    for (const req of discoveryRequests) {
      expect(req).toEqual({ mealType: 'Supper', hasCategory: false });
    }
  });

  test('both members stop on three confirmed matches while cards remain', async ({
    page,
    browser,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // This exercises browser/store delivery only. The real PostgreSQL/SSE boundary
    // is covered separately by VotingSessionPostgresTests.
    const otherContext = await browser.newContext();
    await otherContext.addCookies(await page.context().cookies());
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await otherContext.addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_JORDAN, url: baseUrl, httpOnly: true },
    ]);
    await otherContext.addInitScript(() => {
      localStorage.setItem('locale', 'en');
    });
    const otherPage = await otherContext.newPage();
    await otherPage.clock.setFixedTime(new Date('2026-05-04T12:00:00Z'));
    await setupCommonRoutes(otherPage);

    const weekStartDate = builders.scheduleDays(1).weekStartDate;
    if (!weekStartDate) throw new Error('Expected weekStartDate');
    let session = {
      incarnationId: MOCK_IDS.MEMBER_TEST,
      revision: 1,
      roundId: MOCK_IDS.VOTING_ROUND,
      weekStartDate,
      phase: 'collecting',
      requiredSlots: 3,
      coveredSlots: 2,
      candidateCount: 2,
      smartDefaults: {
        familySize: 2,
        consensusThreshold: 2,
        consensusRecipesCount: 2,
        weekOffset: 1,
        weekStartDate,
        preSelectedRecipes: ORDERED_SIX_RECIPE_STACK.slice(0, 2).map((recipe, index) => ({
          dayIndex: index + 4,
          recipeId: recipe.id,
          name: recipe.name,
          voteCount: 2,
          unanimousVote: false,
          isLocked: false,
        })),
        openSlots: [{ dayIndex: 6 }],
      },
    };
    let submittedVotes = 0;
    for (const memberPage of [page, otherPage]) {
      await memberPage.route(
        (url) => url.pathname === '/api/discovery',
        (route) => route.fulfill({ json: { data: ORDERED_SIX_RECIPE_STACK } })
      );
      await memberPage.route(
        (url) => url.pathname === '/api/discovery/session',
        async (route) => {
          if (route.request().method() !== 'GET') return route.fallback();
          await route.fulfill({ json: { data: session } });
        }
      );
      await memberPage.route('**/api/discovery/*/vote', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        submittedVotes++;
        session = {
          ...session,
          revision: 2,
          phase: 'converged',
          coveredSlots: 3,
          candidateCount: 3,
          smartDefaults: {
            ...session.smartDefaults,
            consensusRecipesCount: 3,
            preSelectedRecipes: ORDERED_SIX_RECIPE_STACK.slice(0, 3).map((recipe, index) => ({
              dayIndex: index + 4,
              recipeId: recipe.id,
              name: recipe.name,
              voteCount: 2,
              unanimousVote: false,
              isLocked: false,
            })),
            openSlots: [],
          },
        };
        await route.fulfill({ json: { success: true } });
        for (const recipient of [page, otherPage]) {
          await recipient.evaluate((snapshot) => {
            const source = (window as unknown as Record<string, EventSource>).__sseSource;
            if (!source) throw new Error('Existing household stream is not mounted');
            source.dispatchEvent(
              new MessageEvent('voting_session_updated', {
                data: JSON.stringify({ type: 'voting_session_updated', session: snapshot }),
              })
            );
          }, session);
        }
      });
    }

    try {
      await Promise.all([page.goto('/discovery'), otherPage.goto('/discovery')]);
      for (const memberPage of [page, otherPage]) {
        await expect(memberPage.getByTestId('discovery-card').first()).toBeVisible();
      }
      const front = await page.getByTestId('discovery-card').first().boundingBox();
      if (!front) throw new Error('Front card has no drag target');
      await page.mouse.move(front.x + front.width / 2, front.y + front.height / 2);
      await page.mouse.down();
      await page.mouse.move(front.x + front.width / 2 + 30, front.y + front.height / 2);
      await otherPage.getByTestId('like-button').click();
      for (const memberPage of [page, otherPage]) {
        await expect(
          memberPage.getByRole('heading', { name: "Menu's in!", exact: true })
        ).toBeVisible();
        await expect(memberPage.getByTestId('like-button')).not.toBeVisible();
        await expect(memberPage.getByTestId('discovery-card')).toHaveCount(0);
        await expect(memberPage).toHaveURL(/\/discovery$/);
      }
      await page.mouse.up();
      const celebration = page.getByTestId('discovery-converged');
      await celebration.evaluate((element) => element.setAttribute('data-stable-check', 'same'));
      await page.evaluate((snapshot) => {
        const source = (window as unknown as Record<string, EventSource | undefined>).__sseSource;
        if (!source) throw new Error('Existing household stream is not mounted');
        source.dispatchEvent(
          new MessageEvent('voting_session_updated', {
            data: JSON.stringify({
              type: 'voting_session_updated',
              session: { ...snapshot, revision: 3, candidateCount: 4 },
            }),
          })
        );
      }, session);
      await expect(celebration).toHaveAttribute('data-stable-check', 'same');
      await expect(celebration).toHaveAttribute('role', 'status');
      await expect(celebration).toHaveAttribute('aria-live', 'polite');
      await expect(celebration.locator('img')).toHaveCount(0);
      await expect(celebration.locator('p')).toBeEmpty();
      // A previous grocery-tab visit must not intercept the converged medallion handoff.
      await otherPage.setViewportSize({ width: 390, height: 844 });
      await otherPage.goto('/planner');
      await otherPage.getByTestId('grocery-tab').click();
      const mutations: string[] = [];
      otherPage.on('request', (request) => {
        if (new URL(request.url()).pathname.startsWith('/api/') && request.method() !== 'GET')
          mutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
      });
      const converged = otherPage.locator('[data-testid="nav-item-discovery"]:visible').first();
      await expect(converged).toContainText("Menu's in");
      const anchoredRead = otherPage.waitForRequest((request) => {
        const url = new URL(request.url());
        return (
          request.method() === 'GET' &&
          url.pathname === '/api/schedule' &&
          url.searchParams.get('weekOffset') === '0' &&
          url.searchParams.get('referenceWeekStartDate') === weekStartDate
        );
      });
      await converged.focus();
      await expect(converged).toBeFocused();
      await otherPage.keyboard.press('Enter');
      await anchoredRead;
      await expect(otherPage).toHaveURL(
        `/planner?weekOffset=0&referenceWeekStartDate=${encodeURIComponent(weekStartDate)}`
      );
      await expect(otherPage.getByTestId('day-card-0')).toBeVisible();
      expect(mutations).toEqual([]);
      // Direct /discovery keeps the celebration card and its matches handoff.
      await otherPage.goto('/discovery');
      await expect(otherPage.getByTestId('discovery-see-matches')).toBeVisible();
      await otherPage.getByTestId('discovery-see-matches').focus();
      await otherPage.keyboard.press('Space');
      await expect(otherPage).toHaveURL(/\/planner\?weekOffset=0&referenceWeekStartDate=/);
      expect(submittedVotes).toBe(1);
    } finally {
      await otherContext.close();
    }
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

  // Four members need three likes, so the card must already have two before this one.
  for (const { otherLikes, primary } of [
    { otherLikes: 2, primary: 'Go to Planner' },
    { otherLikes: 1, primary: 'Capture a New Recipe' },
  ]) {
    test(`liking a card with ${otherLikes} of 4 likes leads to ${primary}`, async ({ page }) => {
      await page.route(
        (url) => url.pathname === '/api/discovery',
        (route) =>
          route.fulfill({
            json: {
              data: [
                builders.recipe({
                  id: MOCK_IDS.RECIPE_LASAGNA,
                  name: 'Majority candidate',
                  voteCount: otherLikes,
                }),
              ],
            },
          })
      );
      await page.route(
        (url) => url.pathname === '/api/discovery/session',
        (route) =>
          route.fulfill({ json: { data: builders.votingSession({ consensusThreshold: 3 }) } })
      );

      await page.goto('/discovery');
      await page.getByTestId('like-button').click();

      await expect(page.getByTestId('discovery-empty-primary')).toHaveAccessibleName(primary);
    });
  }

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

  test('should swipe through pinned Supper stack, hide refresh while voting, and show summary with refresh after exhaustion', async ({
    page,
  }) => {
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
    await expect(page.getByTestId('discovery-card').first()).toBeVisible({ timeout: 10_000 });

    // Refresh button must not be rendered while cards are present
    await expect(page.getByTestId('refresh-button')).not.toBeVisible();

    // Pinned mode only serves Supper: 2 cards total.
    for (let i = 0; i < 2; i++) {
      const likeBtn = page.getByTestId('like-button');
      await expect(likeBtn).toBeEnabled({ timeout: 5_000 });
      await likeBtn.click();
    }

    await expect(page.getByTestId('discovery-empty-state')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('discovery-empty-state')).toContainText(/That's a wrap/i);
    await expect(page.getByTestId('refresh-button')).toBeVisible({ timeout: 5_000 });
  });

  test('SSE fill_the_gap_invalidated: removes planned card and shows next card', async ({
    page,
  }) => {
    // Arrange: SSE will emit fill_the_gap_invalidated after connected
    await mockSseWithFillTheGapInvalidated(page, 0);

    // The initial discovery stack has Lasagna + Carbonara.
    // After the SSE event fires, the API returns only Carbonara (Lasagna was planned).
    // The page should remove Lasagna from the stack and show Carbonara next.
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

    // The remaining card (Carbonara) should be visible as the next card
    await expect(
      page.locator('[data-testid="discovery-card"]').filter({ hasText: /Mock Comfort Classic/i })
    ).toBeVisible({ timeout: 5_000 });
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
    const requestedMealTypes: Array<string | null> = [];
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        requestedMealTypes.push(new URL(route.request().url()).searchParams.get('mealType'));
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
    expect(requestedMealTypes.length).toBeGreaterThan(0);
    expect(requestedMealTypes.every((mealType) => mealType === 'Supper')).toBe(true);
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
  });
});
