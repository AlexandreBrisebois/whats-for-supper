import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

test.describe('Hosting occasion voting — Host journeys', () => {
  test('host creates occasion, adds 2 dishes via recipe search, copies invite link, and guest votes blind without household access', async ({
    page,
    browser,
    context,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await context.addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! },
    ]);

    await setupCommonRoutes(page);

    const lasagnaRecipe = builders.recipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Homemade Lasagna',
      description: 'Classic baked pasta',
    });
    const chickenRecipe = builders.recipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Herb Roast Chicken',
      description: 'Crispy lemon herb chicken',
    });
    await page.route(
      (url) => url.pathname === '/api/recipes',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipes: [lasagnaRecipe, chickenRecipe],
            pagination: {
              page: 1,
              limit: 20,
              total: 2,
              hasMore: false,
            },
          }),
        });
      }
    );
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipe: lasagnaRecipe,
          updatedAt: '2026-05-04T12:00:00Z',
        }),
      });
    });
    await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_CHICKEN}`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipe: chickenRecipe,
          updatedAt: '2026-05-04T12:00:00Z',
        }),
      });
    });

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-5')).toBeVisible();

    // 1. Open + Plan supper on empty future Saturday (day-card-5, 2026-05-09)
    const saturdayCard = page.getByTestId('day-card-5');
    await saturdayCard.getByTestId('plan-meal-button').click();

    const hostingBtn = page.getByTestId('pivot-hosting');
    await expect(hostingBtn).toBeVisible();

    // 2. Open Setup sheet
    await hostingBtn.click();
    await expect(page.getByTestId('hosting-setup-name')).toBeVisible();
    // Setup must have no invite/copy/share actions
    await expect(page.getByTestId('hosting-invite-dialog')).toHaveCount(0);

    await page.getByTestId('hosting-setup-name').fill("Grandma's Birthday");
    await page.getByTestId('hosting-setup-guest-input').fill('Grandma');
    await page.getByTestId('hosting-setup-guest-add').click();
    await expect(page.getByTestId('hosting-setup-guest-list')).toContainText('Grandma');

    await expect(page.getByTestId('hosting-setup-sheet')).toBeVisible();
    await expect(page.getByTestId('hosting-setup-header')).toBeVisible();
    await expect(page.getByTestId('hosting-setup-footer')).toBeVisible();

    // 3. Save Setup -> Overview opens with share gating
    await page.getByTestId('hosting-setup-save').click();
    await expect(page.getByTestId('hosting-at-the-table')).toBeVisible();
    await expect(page.getByTestId('hosting-share-gate-hint')).toContainText(
      'Add at least 2 menu ideas to share invites'
    );
    const grandmaInviteBtn = page.getByTestId(
      `hosting-invite-button-${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`
    );
    const inviteButtons = page.locator('[data-testid^="hosting-invite-button-"]');
    expect(await inviteButtons.count()).toBeGreaterThanOrEqual(2);
    await expect(inviteButtons.first()).toBeDisabled();
    await expect(grandmaInviteBtn).toBeDisabled();

    await expect(page.getByTestId('hosting-overview-sheet')).toBeVisible();
    await expect(page.getByTestId('hosting-overview-header')).toBeVisible();

    // 4. Add 2 dishes via recipe search (intent=addDish)
    await page.getByTestId('hosting-overview-add-dish').click();
    await expect(page).toHaveURL(/\/recipes\?.*intent=addDish.*returnTo=overview/);
    await expect(page.getByTestId('hosting-add-dish-banner')).toContainText(
      "Adding to Grandma's Birthday"
    );
    await page.getByTestId('stack-card-front').click();
    await page.getByTestId('action-add-to-day').click();
    await expect(page).toHaveURL(/\/planner/);
    await expect(page.getByTestId('hosting-at-the-table')).toBeVisible();

    // Still 1 dish -> share still gated
    await expect(page.getByTestId('hosting-share-gate-hint')).toBeVisible();

    // Add 2nd dish via list view
    await page.getByTestId('hosting-overview-add-dish').click();
    await expect(page.getByTestId('hosting-add-dish-banner')).toBeVisible();
    await page.getByTestId('browse-view-list').click();
    await page.getByText('Herb Roast Chicken').first().click();
    await page.getByTestId('action-add-to-day').click();
    await expect(page).toHaveURL(/\/planner/);
    await expect(page.getByTestId('hosting-at-the-table')).toBeVisible();

    // Now >= 2 dishes -> Invite buttons enabled
    await expect(page.getByTestId('hosting-share-gate-hint')).toHaveCount(0);
    const enabledInvite = page
      .locator('[data-testid="hosting-at-the-table"] button[data-testid^="hosting-invite-button-"]')
      .last();
    await expect(enabledInvite).toBeEnabled();

    // 5. Open Invite dialog -> copy scoped link
    await enabledInvite.click();
    await expect(page.getByTestId('hosting-invite-dialog')).toBeVisible();
    await expect(page.getByTestId('hosting-invite-link')).toContainText(/\/hosting\/t_mock_/);
    const inviteLinkText = (await page.getByTestId('hosting-invite-link').innerText()).trim();
    const guestPath = new URL(inviteLinkText).pathname;

    // 6. Open guest link in fresh unauthenticated context (zero household cookies)
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guestPage = await guestContext.newPage();
    await guestPage.emulateMedia({ reducedMotion: 'reduce' });

    const forbiddenRequests: string[] = [];
    guestPage.on('request', (req) => {
      const path = new URL(req.url()).pathname;
      if (
        path.startsWith('/api/bootstrap') ||
        path.startsWith('/api/stream') ||
        path.startsWith('/api/family')
      ) {
        forbiddenRequests.push(path);
      }
    });

    await setupCommonRoutes(guestPage);
    const votes = new Map<string, 'like' | 'pass'>();
    const dishes = [
      {
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        title: 'Homemade Lasagna',
        description: 'Classic baked pasta',
        heroUrl: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
        ingredientLines: ['Pasta sheets', 'Tomato sauce'],
        myVote: null as 'like' | 'pass' | null,
      },
      {
        recipeId: MOCK_IDS.RECIPE_CHICKEN,
        title: 'Herb Roast Chicken',
        description: 'Crispy lemon herb chicken',
        heroUrl: `/api/recipes/${MOCK_IDS.RECIPE_CHICKEN}/hero`,
        ingredientLines: ['Whole chicken', 'Thyme'],
        myVote: null as 'like' | 'pass' | null,
      },
    ];

    await guestPage.route('**/api/hosting/guest/*', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: builders.hostingGuestView({
            occasion: {
              title: "Grandma's Birthday",
              supperDate: '2026-05-09' as any,
              dateChanged: false,
            },
            me: {
              name: 'Grandma',
              dietaryRestrictions: null,
              hasVoted: votes.size > 0,
              hasCompletedOnce: votes.size === dishes.length,
            },
            dishes: dishes.map((d) => ({ ...d, myVote: votes.get(d.recipeId) ?? null })),
          }),
        }),
      });
    });

    await guestPage.route('**/api/hosting/guest/*/votes/*', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      const parts = new URL(route.request().url()).pathname.split('/');
      const recipeId = parts[parts.length - 1]!;
      const body = route.request().postDataJSON() as { vote: 'like' | 'pass' };
      votes.set(recipeId, body.vote);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            recipeId,
            vote: body.vote,
            hasCompletedOnce: votes.size === dishes.length,
          },
        }),
      });
    });

    const navResponse = await guestPage.goto(guestPath);
    expect(navResponse?.headers()['referrer-policy']).toBe('no-referrer');

    // Text-only welcome card
    await expect(guestPage.getByTestId('hosting-welcome-card')).toBeVisible();
    await expect(guestPage.getByTestId('hosting-welcome-card')).toContainText('Hi Grandma!');
    await expect(guestPage.getByTestId('hosting-welcome-card')).toContainText(
      '2 dishes · only you see your picks'
    );

    // Start blind voting
    await guestPage.getByTestId('hosting-welcome-start').click();
    const frontVoteCard = guestPage.locator('[data-testid="hosting-vote-card"][data-front="true"]');
    await expect(frontVoteCard).toBeVisible();
    await expect(guestPage.getByTestId('hosting-vote-counter')).toHaveText('1 of 2');
    await expect(frontVoteCard).not.toContainText('Ready in');

    // Vote Like then Pass
    await guestPage.getByTestId('hosting-vote-like').click();
    await expect(guestPage.getByTestId('hosting-vote-counter')).toHaveText('2 of 2');
    await guestPage.getByTestId('hosting-vote-pass').click();
    await expect(guestPage.getByTestId('hosting-vote-complete')).toContainText('Thanks, Grandma!');

    expect(forbiddenRequests).toEqual([]);
    await guestContext.close();
  });

  test('host votes in-app, picks winner (Menu is in!), adds late guest, changes dish, and cancels keeping dish', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await context.addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! },
    ]);

    const lasagnaRecipe = builders.recipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Homemade Lasagna',
      description: 'Classic baked pasta',
    });
    const chickenRecipe = builders.recipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      name: 'Herb Roast Chicken',
      description: 'Crispy lemon herb chicken',
    });

    await setupCommonRoutes(page, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'open',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_ALEX,
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              included: true,
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
              dietaryRestrictions: 'no peanuts',
              votes: {
                [MOCK_IDS.RECIPE_LASAGNA]: 'like',
                [MOCK_IDS.RECIPE_CHICKEN]: 'pass',
              },
              completedAt: '2026-05-04T12:00:00Z',
            },
          ],
        },
      ],
    });

    await page.route(
      (url) => url.pathname === '/api/recipes',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipes: [lasagnaRecipe, chickenRecipe],
            pagination: { page: 1, limit: 20, total: 2, hasMore: false },
          }),
        });
      }
    );

    await page.goto('/planner');
    const saturday = page.getByTestId('day-card-5');
    await expect(saturday).toContainText("Grandma's Birthday");
    await expect(saturday.getByTestId('hosting-open-pill')).toContainText('1/2 voted');

    // Open Overview from Open card
    await saturday.getByTestId('hosting-open-card-button').click();
    await expect(page.getByTestId('hosting-dietary-section')).toContainText('Grandma — no peanuts');
    await expect(page.getByTestId('hosting-overview-sheet')).toBeVisible();
    await expect(page.getByTestId('hosting-overview-header')).toBeVisible();

    // In-app Family Vote
    await page.getByTestId('hosting-overview-vote-cta').click();
    await expect(page.getByTestId('hosting-family-vote-sheet')).toBeVisible();
    await expect(page.getByTestId('hosting-family-vote-header')).toBeVisible();

    await page.getByTestId('hosting-vote-like').click();
    await page.getByTestId('hosting-vote-pass').click();
    await expect(page.getByTestId('hosting-family-vote-footer')).toBeVisible();
    await page.getByTestId('hosting-family-vote-done').click();

    // Pick winner -> Set the menu? -> Menu's in!
    await expect(page.getByTestId(`hosting-choose-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();
    await page.getByTestId(`hosting-choose-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(page.getByTestId('hosting-choose-dialog')).toContainText('Set the menu?');

    await page.getByTestId('hosting-choose-confirm').click();
    await expect(page.getByTestId('hosting-choose-dialog')).toContainText("Menu's in!");
    await page.getByTestId('hosting-choose-done').click();

    // Chosen Overview + Add a late guest
    await expect(page.getByTestId('hosting-late-guest-toggle')).toBeVisible();
    await page.getByTestId('hosting-late-guest-toggle').click();
    const lateGuestForm = page.getByTestId('hosting-late-guest-form');
    await lateGuestForm.getByLabel('Guest name').fill('Aunt May');
    await page.getByTestId('hosting-late-guest-dietary').fill('no dairy');
    await page.getByTestId('hosting-late-guest-submit').click();
    await expect(page.getByTestId('hosting-at-the-table')).toContainText('Aunt May');
    await expect(page.getByTestId('hosting-dietary-section')).toContainText('Aunt May — no dairy');
    await page.getByTestId('hosting-overview-close').click();

    // Planner Chosen day card: headline + Users + title (no Open pill)
    await expect(saturday).toContainText('Mock Recipe');
    await expect(saturday.getByTestId('hosting-chosen-subtitle')).toContainText(
      "Grandma's Birthday"
    );
    await expect(saturday.getByTestId('hosting-open-pill')).toHaveCount(0);

    // Hosting-day pivot -> Change dish -> Herb Roast Chicken
    await saturday.getByTestId('change-recipe-button').click();
    await expect(page.getByTestId('pivot-add-dish')).toBeVisible();
    await expect(page.getByTestId('pivot-hosting-manage')).toBeVisible();
    await expect(page.getByTestId('pivot-hosting-change-dish')).toBeVisible();
    await expect(page.getByTestId('pivot-hosting-cancel')).toBeVisible();
    await page.getByTestId('pivot-hosting-change-dish').click();
    await expect(page.getByTestId('hosting-change-dish-sheet')).toBeVisible();
    const changeDishReq = page.waitForRequest(
      (req) =>
        req.method() === 'PUT' &&
        req.url().endsWith(`/api/hosting/${MOCK_IDS.HOSTING_OCCASION}/dish`) &&
        req.postDataJSON()?.recipeId === MOCK_IDS.RECIPE_CHICKEN
    );
    await page.getByTestId(`hosting-change-dish-option-${MOCK_IDS.RECIPE_CHICKEN}`).click();
    await changeDishReq;
    await expect(saturday).toContainText('Grilled Thai Coconut Chicken Skewers');
    await expect(saturday.getByTestId('hosting-chosen-subtitle')).toContainText(
      "Grandma's Birthday"
    );

    // Cancel Chosen -> Cancel hosting, keep dish
    await saturday.getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-hosting-cancel').click();
    await expect(page.getByTestId('hosting-cancel-dialog')).toBeVisible();

    await page.getByTestId('hosting-cancel-keep-dish').click();
    await expect(saturday).toContainText('Grilled Thai Coconut Chicken Skewers');
    await expect(saturday.getByTestId('hosting-chosen-subtitle')).toHaveCount(0);
  });

  test('Find a new date renders month grid at 390px and atomically resolves displaced supper', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await context.addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! },
    ]);

    await setupCommonRoutes(page, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'open',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_ALEX,
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              included: true,
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
            },
          ],
        },
        {
          id: MOCK_IDS.HOSTING_OCCASION_SECOND,
          supperDate: '2026-05-10',
          status: 'open',
          title: 'Sunday Brunch',
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_ALEX,
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              included: true,
            },
          ],
        },
      ],
    });

    await page.goto('/planner');

    // Seed Thursday 2026-05-07 (dayIndex 3) with a supper so targeting Thursday hits displaced supper flow.
    await page.evaluate(async (recipeId) => {
      await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 3, recipeId }),
      });
    }, MOCK_IDS.RECIPE_CHICKEN);

    await page.reload();
    const thursday = page.getByTestId('day-card-3');
    const friday = page.getByTestId('day-card-4');
    const saturday = page.getByTestId('day-card-5');
    await expect(thursday).toContainText('Grilled Thai Coconut Chicken Skewers');
    await expect(saturday).toContainText("Grandma's Birthday");

    // Open Find a new date from Saturday's hosting-day pivot
    await saturday.getByTestId('hosting-open-card-button').click();
    await page.getByTestId('hosting-overview-find-date').click();
    await expect(page.getByTestId('hosting-find-date-sheet')).toBeVisible();
    await expect(page.getByTestId('hosting-find-date-grid')).toBeVisible();
    await expect(page.getByTestId('hosting-find-date-day-2026-05-10')).toBeDisabled();

    // Move Grandma's Birthday onto occupied Thursday (Tomorrow displaced)
    await page.getByTestId('hosting-find-date-day-2026-05-07').click();
    await expect(page.getByTestId('hosting-find-date-displaced')).toBeVisible();
    await page.getByTestId('hosting-find-date-displaced-tomorrow').click();
    await page.getByTestId('hosting-find-date-confirm').click();

    await expect(thursday).toContainText("Grandma's Birthday");
    await expect(friday).toContainText('Grilled Thai Coconut Chicken Skewers');
    await expect(saturday).not.toContainText("Grandma's Birthday");
  });
});
