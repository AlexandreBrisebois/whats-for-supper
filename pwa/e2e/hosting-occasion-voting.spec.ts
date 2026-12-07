import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

async function checkAaAndAaa(
  page: import('@playwright/test').Page,
  rootSelector: string
): Promise<void> {
  await assertCookbookVisualA11y(page, { rootSelector, contrastLevel: 'aa' });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
    document.getAnimations().forEach((anim) => anim.finish());
  });
  await assertCookbookVisualA11y(page, { rootSelector, contrastLevel: 'aaa' });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
    document.getAnimations().forEach((anim) => anim.finish());
  });
}

test.describe('Hosting occasion voting — Slice 1 tracer bullet', () => {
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

    const searchBtn = page.getByTestId('pivot-search-library');
    const hostingBtn = page.getByTestId('pivot-hosting');
    const otherPlansBtn = page.getByTestId('pivot-no-cooking');
    await expect(hostingBtn).toBeVisible();

    // Verify order: Search library -> We're hosting -> Other plans
    const [searchBox, hostingBox, otherBox] = await Promise.all([
      searchBtn.boundingBox(),
      hostingBtn.boundingBox(),
      otherPlansBtn.boundingBox(),
    ]);
    expect(hostingBox!.y).toBeGreaterThan(searchBox!.y);
    expect(otherBox!.y).toBeGreaterThan(hostingBox!.y);

    // 2. Open Setup sheet
    await hostingBtn.click();
    await expect(page.getByTestId('hosting-setup-name')).toBeVisible();
    // Setup must have no invite/copy/share actions
    await expect(page.getByTestId('hosting-invite-dialog')).toHaveCount(0);

    await page.getByTestId('hosting-setup-name').fill("Grandma's Birthday");
    await page.getByTestId('hosting-setup-guest-input').fill('Grandma');
    await page.getByTestId('hosting-setup-guest-add').click();
    await expect(page.getByTestId('hosting-setup-guest-list')).toContainText('Grandma');

    // Full-viewport check on Setup (390x844 mobile)
    const setupBox = await page.getByTestId('hosting-setup-sheet').boundingBox();
    expect(setupBox).not.toBeNull();
    expect(setupBox!.width).toBe(390);
    expect(setupBox!.height).toBe(844);
    await expect(page.getByTestId('hosting-setup-header')).toBeVisible();
    await expect(page.getByTestId('hosting-setup-footer')).toBeVisible();

    // AA/AAA on Setup sheet
    await checkAaAndAaa(page, '[data-testid="hosting-setup-sheet"]');

    // 320px reflow check on Setup
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.setViewportSize({ width: 390, height: 844 });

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

    const overviewBox = await page.getByTestId('hosting-overview-sheet').boundingBox();
    expect(overviewBox).not.toBeNull();
    expect(overviewBox!.width).toBe(390);
    expect(overviewBox!.height).toBe(844);
    await expect(page.getByTestId('hosting-overview-header')).toBeVisible();

    await checkAaAndAaa(page, '[data-testid="hosting-overview-sheet"]');

    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.setViewportSize({ width: 390, height: 844 });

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

    // Now >= 2 dishes -> Invite buttons enabled & >= 48x48
    await expect(page.getByTestId('hosting-share-gate-hint')).toHaveCount(0);
    const enabledInvite = page
      .locator('[data-testid="hosting-at-the-table"] button[data-testid^="hosting-invite-button-"]')
      .last();
    await expect(enabledInvite).toBeEnabled();
    const inviteBox = await enabledInvite.boundingBox();
    expect(inviteBox!.width).toBeGreaterThanOrEqual(48);
    expect(inviteBox!.height).toBeGreaterThanOrEqual(48);

    // 5. Open Invite dialog -> copy scoped link
    await enabledInvite.click();
    await expect(page.getByTestId('hosting-invite-dialog')).toBeVisible();
    await expect(page.getByTestId('hosting-invite-link')).toContainText(/\/hosting\/t_mock_/);
    const inviteLinkText = (await page.getByTestId('hosting-invite-link').innerText()).trim();
    const guestPath = new URL(inviteLinkText).pathname;

    await checkAaAndAaa(page, '[data-testid="hosting-invite-dialog"]');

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
    await checkAaAndAaa(guestPage, 'main');

    // 320px reflow on Welcome
    await guestPage.setViewportSize({ width: 320, height: 568 });
    expect(await guestPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await guestPage.setViewportSize({ width: 390, height: 844 });

    // Start blind voting
    await guestPage.getByTestId('hosting-welcome-start').click();
    const frontVoteCard = guestPage.locator('[data-testid="hosting-vote-card"][data-front="true"]');
    await expect(frontVoteCard).toBeVisible();
    await expect(guestPage.getByTestId('hosting-vote-counter')).toHaveText('1 of 2');
    await expect(frontVoteCard).not.toContainText('Ready in');
    await checkAaAndAaa(guestPage, 'main');

    // 320px reflow on Vote card
    await guestPage.setViewportSize({ width: 320, height: 568 });
    expect(await guestPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await guestPage.setViewportSize({ width: 390, height: 844 });

    // Vote Like then Pass
    await guestPage.getByTestId('hosting-vote-like').click();
    await expect(guestPage.getByTestId('hosting-vote-counter')).toHaveText('2 of 2');
    await guestPage.getByTestId('hosting-vote-pass').click();
    await expect(guestPage.getByTestId('hosting-vote-complete')).toContainText('Thanks, Grandma!');

    expect(forbiddenRequests).toEqual([]);
    await guestContext.close();
  });
});

test.describe('Hosting occasion voting — Slice 2 journeys', () => {
  test('host recalls past guests, edits dietary prefill, and sees read-only headcount portions', async ({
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
          id: MOCK_IDS.HOSTING_OCCASION_SECOND,
          supperDate: '2026-04-18',
          status: 'chosen',
          title: 'Christmas Eve',
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_ALEX,
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              name: 'Alex',
              included: true,
              dietaryRestrictions: 'no peanuts',
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Uncle Sam',
              dietaryRestrictions: 'no dairy',
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA,
              kind: 'guest',
              name: 'Aunt May',
              dietaryRestrictions: 'no shellfish',
            },
          ],
        },
      ],
    });

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-5')).toBeVisible();

    await page.getByTestId('day-card-5').getByTestId('plan-meal-button').click();
    await page.getByTestId('pivot-hosting').click();
    await expect(page.getByTestId('hosting-setup-name')).toBeVisible();

    // Family member dietary prefill from past occasion
    await expect(page.getByTestId(`hosting-dietary-member-${MOCK_IDS.MEMBER_ALEX}`)).toHaveValue(
      'no peanuts'
    );
    await expect(
      page.getByTestId(`hosting-dietary-member-${MOCK_IDS.MEMBER_ALEX}-from`)
    ).toContainText('From Christmas Eve');

    await page.getByTestId('hosting-setup-name').fill("Grandma's Birthday");

    // Bring back past guests
    await page.getByTestId('hosting-setup-bring-back-guests').click();
    await expect(page.getByTestId('hosting-past-guests-search')).toBeVisible();
    await checkAaAndAaa(page, '[data-testid="hosting-past-guests-sheet"]');

    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByTestId('hosting-past-guests-search').fill('Christmas');
    await page.getByTestId(`past-hosting-row-${MOCK_IDS.HOSTING_OCCASION_SECOND}`).click();
    await expect(page.getByTestId('past-guest-checkbox-Uncle Sam')).toBeChecked();
    await page.getByTestId('past-guest-checkbox-Uncle Sam').uncheck();
    await page.getByTestId('hosting-past-guests-confirm').click();

    await expect(page.getByTestId('hosting-setup-guest-list')).toContainText('Aunt May');
    await expect(page.getByTestId('hosting-setup-guest-list')).not.toContainText('Uncle Sam');

    // Save Setup -> Overview
    await page.getByTestId('hosting-setup-save').click();
    await expect(page.getByTestId('hosting-at-the-table')).toBeVisible();
    await page.getByTestId('hosting-overview-close').click();

    // Switch to Portions mode -> read-only headcount From <Title> (no stepper)
    await page.getByTestId('at-the-table-mode').click();
    await expect(page.getByTestId('portion-hosting-status-2026-05-09')).toContainText(
      "From Grandma's Birthday"
    );
    await expect(page.getByTestId('portion-controls-2026-05-09')).toHaveCount(0);
    await checkAaAndAaa(page, '[data-testid="portions-editor"]');

    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
  });

  test('guest wrap-up dietary restrictions, review/edit with ingredients, pass the phone, and plus-one', async ({
    browser,
  }) => {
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

    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'open',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          issueLinks: true,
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
              votes: {
                [MOCK_IDS.RECIPE_LASAGNA]: 'like',
                [MOCK_IDS.RECIPE_CHICKEN]: 'pass',
              },
              completedAt: '2026-05-04T12:00:00Z',
            },
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA,
              kind: 'guest',
              name: 'Grandpa',
            },
          ],
        },
      ],
    });

    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`);

    // 1. Wrap-up & dietary restrictions
    await expect(guestPage.getByTestId('hosting-vote-complete')).toContainText('Thanks, Grandma!');
    await expect(guestPage.getByTestId('hosting-guest-dietary-section')).toContainText(
      'Any dietary restrictions?'
    );
    await guestPage.getByTestId('hosting-wrapup-dietary-field').fill('no peanuts');
    await guestPage.getByTestId('hosting-wrapup-dietary-save').click();
    await expect(guestPage.getByTestId('hosting-wrapup-dietary-summary')).toContainText(
      'Dietary restrictions: no peanuts'
    );
    await checkAaAndAaa(guestPage, 'main');

    // 2. Review & edit + ingredients
    await guestPage.getByTestId('hosting-review-votes-btn').click();
    await expect(guestPage.getByTestId('hosting-vote-review-list')).toBeVisible();
    await guestPage.getByTestId(`review-ingredients-toggle-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(
      guestPage.getByTestId(`review-ingredients-list-${MOCK_IDS.RECIPE_LASAGNA}`)
    ).toBeVisible();
    await guestPage.getByTestId(`review-pass-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(guestPage.getByTestId(`review-pass-${MOCK_IDS.RECIPE_LASAGNA}`)).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await checkAaAndAaa(guestPage, 'main');
    await guestPage.getByTestId('hosting-review-done').click();

    // 3. Pass the phone chooser (external guests only, never Alex) & plus-one
    await guestPage.getByTestId('hosting-pass-the-phone-btn').click();
    await expect(guestPage.getByTestId('hosting-pass-the-phone-chooser')).toBeVisible();
    await expect(guestPage.getByTestId('hosting-pass-guest-list')).not.toContainText('Alex');
    await expect(
      guestPage.getByTestId(`hosting-pass-guest-${MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA}`)
    ).toBeEnabled();
    await checkAaAndAaa(guestPage, 'main');

    // 4. Add plus-one -> Curtain -> Escape cancels back -> Select Grandpa -> Curtain with dietary field -> Borrowed turn
    await guestPage.getByTestId('hosting-plus-one-name-input').fill('Cousin Alex');
    await guestPage.getByTestId('hosting-plus-one-dietary-field').fill('no sesame');
    await guestPage.getByTestId('hosting-plus-one-submit').click();
    await expect(guestPage.getByTestId('hosting-handoff-curtain')).toContainText(
      'Hand the phone to Cousin Alex'
    );
    // Cousin Alex already recorded dietary restrictions -> curtain hides field
    await expect(guestPage.getByTestId('hosting-curtain-dietary-field')).toHaveCount(0);
    await checkAaAndAaa(guestPage, '[data-testid="hosting-handoff-curtain"]');

    // Press Escape to dismiss curtain cleanly, then pass to Grandpa
    await guestPage.keyboard.press('Escape');
    await expect(guestPage.getByTestId('hosting-pass-the-phone-chooser')).toBeVisible();

    await guestPage
      .getByTestId(`hosting-pass-guest-${MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA}`)
      .click();
    await expect(guestPage.getByTestId('hosting-handoff-curtain')).toContainText(
      'Hand the phone to Grandpa'
    );
    await expect(guestPage.getByTestId('hosting-curtain-dietary-field')).toBeVisible();
    await guestPage.getByTestId('hosting-curtain-dietary-field').fill('no walnuts');
    await guestPage.getByTestId('hosting-handoff-confirm').click();

    // 5. Borrowed turn dock, early-exit confirm, completion, and Welcome back toast
    await expect(guestPage.getByTestId('hosting-borrowed-dock')).toContainText("Grandpa's turn");
    await guestPage.getByTestId('hosting-vote-like').click();
    await guestPage.getByTestId('hosting-borrowed-dock-return').click();
    await expect(guestPage.getByTestId('hosting-borrowed-exit-modal')).toContainText(
      'Return to Grandma?'
    );
    await guestPage.getByTestId('hosting-borrowed-exit-keep-voting').click();
    await guestPage.getByTestId('hosting-vote-pass').click();
    await expect(guestPage.getByTestId('hosting-borrowed-complete')).toContainText(
      'Nice picks, Grandpa!'
    );

    await guestPage.setViewportSize({ width: 320, height: 568 });
    expect(await guestPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await guestPage.setViewportSize({ width: 390, height: 844 });

    await guestPage.getByTestId('hosting-borrowed-dock-return').click();
    await expect(guestPage.getByTestId('hosting-vote-complete')).toContainText('Thanks, Grandma!');
    await expect(guestPage.getByRole('status')).toContainText(
      "Welcome back, Grandma — Grandpa's votes are saved."
    );

    expect(forbiddenRequests).toEqual([]);
    await guestContext.close();
  });
});

test.describe('Hosting occasion voting — Slice 3 journeys', () => {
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
    const overviewBox = await page.getByTestId('hosting-overview-sheet').boundingBox();
    expect(overviewBox).not.toBeNull();
    expect(overviewBox!.width).toBe(390);
    expect(overviewBox!.height).toBe(844);
    await expect(page.getByTestId('hosting-overview-header')).toBeVisible();

    await checkAaAndAaa(page, '[data-testid="hosting-overview-sheet"]');

    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.setViewportSize({ width: 390, height: 844 });

    // In-app Family Vote
    await page.getByTestId('hosting-overview-vote-cta').click();
    await expect(page.getByTestId('hosting-family-vote-sheet')).toBeVisible();
    const voteBox = await page.getByTestId('hosting-family-vote-sheet').boundingBox();
    expect(voteBox).not.toBeNull();
    expect(voteBox!.width).toBe(390);
    expect(voteBox!.height).toBe(844);
    await expect(page.getByTestId('hosting-family-vote-header')).toBeVisible();

    await checkAaAndAaa(page, '[data-testid="hosting-family-vote-sheet"]');

    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByTestId('hosting-vote-like').click();
    await page.getByTestId('hosting-vote-pass').click();
    await expect(page.getByTestId('hosting-family-vote-footer')).toBeVisible();
    await page.getByTestId('hosting-family-vote-done').click();

    // Pick winner -> Set the menu? -> Menu's in!
    await expect(page.getByTestId(`hosting-choose-${MOCK_IDS.RECIPE_LASAGNA}`)).toBeVisible();
    await page.getByTestId(`hosting-choose-${MOCK_IDS.RECIPE_LASAGNA}`).click();
    await expect(page.getByTestId('hosting-choose-dialog')).toContainText('Set the menu?');
    await checkAaAndAaa(page, '[data-testid="hosting-choose-dialog"]');

    await page.getByTestId('hosting-choose-confirm').click();
    await expect(page.getByTestId('hosting-choose-dialog')).toContainText("Menu's in!");
    await checkAaAndAaa(page, '[data-testid="hosting-choose-dialog"]');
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
    await checkAaAndAaa(page, '[data-testid="hosting-cancel-dialog"]');
    await page.setViewportSize({ width: 320, height: 568 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.setViewportSize({ width: 390, height: 844 });

    await page.getByTestId('hosting-cancel-keep-dish').click();
    await expect(saturday).toContainText('Grilled Thai Coconut Chicken Skewers');
    await expect(saturday.getByTestId('hosting-chosen-subtitle')).toHaveCount(0);
  });

  test('Home Tonight renders Open TonightPivotCard and Chosen Hosting badge', async ({
    page,
    context,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await context.addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! },
    ]);

    // 1. Open Today (2026-05-04)
    await setupCommonRoutes(page, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-04',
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
              votes: {
                [MOCK_IDS.RECIPE_LASAGNA]: 'like',
                [MOCK_IDS.RECIPE_CHICKEN]: 'like',
              },
              completedAt: '2026-05-04T12:00:00Z',
            },
          ],
        },
      ],
    });

    await page.goto('/home');
    await expect(page.getByTestId('tonight-pivot-card')).toContainText("Grandma's Birthday");
    await expect(page.getByTestId('tonight-pivot-card')).toContainText('Voting open · 1/2 voted');
    await expect(page.getByTestId('pick-tonight-menu-btn')).toBeVisible();
    await checkAaAndAaa(page, '[data-testid="tonight-pivot-card"]');

    // 2. Chosen Today (2026-05-04)
    await setupCommonRoutes(page, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-04',
          status: 'chosen',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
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
      ],
    });

    await page.goto('/home');
    await expect(page.getByTestId('tonight-hosting-badge')).toContainText(
      "Hosting · Grandma's Birthday"
    );
    await checkAaAndAaa(page, '[data-testid="tonight-menu-card"]');
  });

  test('guest Menu Reveal shows headline dish + editable dietary, and Expired handles all 3 reasons', async ({
    browser,
  }) => {
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guestPage = await guestContext.newPage();
    await guestPage.emulateMedia({ reducedMotion: 'reduce' });

    // 1. Multi-dish Menu Reveal
    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'chosen',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
          dishes: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          issueLinks: true,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
            },
          ],
        },
      ],
    });

    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`);
    await expect(guestPage.getByTestId('hosting-menu-reveal')).toBeVisible();
    await expect(guestPage.getByTestId('hosting-menu-reveal-badge')).toContainText("Menu's in!");
    await expect(guestPage.getByTestId('hosting-menu-reveal')).toContainText(
      "We're having Mock Recipe!"
    );
    await guestPage.getByTestId('hosting-menu-reveal-ingredients-toggle').click();
    await expect(guestPage.getByTestId('hosting-menu-reveal-ingredients-list')).toBeVisible();

    const otherDishes = guestPage.getByTestId('hosting-menu-reveal-other-dishes');
    await expect(otherDishes).toContainText('Also on the menu');
    await expect(otherDishes).toContainText('Grilled Thai Coconut Chicken Skewers');
    await guestPage
      .getByTestId(`hosting-menu-reveal-dish-ingredients-toggle-${MOCK_IDS.RECIPE_CHICKEN}`)
      .click();
    await expect(
      guestPage.getByTestId(`hosting-menu-reveal-dish-ingredients-list-${MOCK_IDS.RECIPE_CHICKEN}`)
    ).toBeVisible();

    await guestPage.getByTestId('hosting-menu-reveal-dietary-add').click();
    await guestPage.getByTestId('hosting-menu-reveal-dietary-field').fill('no dairy');
    await guestPage.getByTestId('hosting-menu-reveal-dietary-save').click();
    await expect(guestPage.getByTestId('hosting-menu-reveal-dietary-summary')).toContainText(
      'Dietary restrictions: no dairy'
    );
    await checkAaAndAaa(guestPage, 'main');
    await guestPage.setViewportSize({ width: 320, height: 568 });
    expect(await guestPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await guestPage.setViewportSize({ width: 390, height: 844 });

    // 2. Cancelled expired state
    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'cancelled',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          issueLinks: true,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
            },
          ],
        },
      ],
    });
    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`);
    await expect(guestPage.getByTestId('hosting-guest-expired')).toContainText(
      'Plans changed for this evening'
    );
    await checkAaAndAaa(guestPage, 'main');

    // 3. Supper passed expired state
    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION_SECOND,
          supperDate: '2026-05-01',
          status: 'open',
          title: 'Past Dinner',
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          issueLinks: true,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA,
              kind: 'guest',
              name: 'Grandpa',
            },
          ],
        },
      ],
    });
    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA}`);
    await expect(guestPage.getByTestId('hosting-guest-expired')).toContainText(
      'This supper invite has ended'
    );

    // 4. Unknown token -> notActive
    await guestPage.goto('/hosting/t_unknown_token');
    await expect(guestPage.getByTestId('hosting-guest-expired')).toContainText(
      "This invite link isn't active"
    );

    await guestContext.close();
  });
});

test.describe('Hosting occasion voting — Slice 4 journeys', () => {
  test('Find a new date renders month grid at 390px, week list with 48x48 controls at 320px, and atomically resolves displaced supper', async ({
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
    const findDateSheetBox = await page.getByTestId('hosting-find-date-sheet').boundingBox();
    const findDateGridBox = await page.getByTestId('hosting-find-date-grid').boundingBox();
    expect(findDateSheetBox).not.toBeNull();
    expect(findDateGridBox).not.toBeNull();
    expect(findDateSheetBox!.width).toBe(390);
    expect(findDateSheetBox!.height).toBe(844);
    expect(findDateGridBox!.x).toBeGreaterThanOrEqual(findDateSheetBox!.x);
    expect(findDateGridBox!.x + findDateGridBox!.width).toBeLessThanOrEqual(
      findDateSheetBox!.x + findDateSheetBox!.width
    );
    expect(
      await page
        .getByTestId('hosting-find-date-grid')
        .evaluate((el) => el.scrollWidth <= el.clientWidth)
    ).toBe(true);
    await expect(page.getByTestId('hosting-find-date-day-2026-05-10')).toBeDisabled();
    await checkAaAndAaa(page, '[data-testid="hosting-find-date-sheet"]');

    // Check 320px responsive week list layout & 48x48 controls & no horizontal overflow
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(page.getByTestId('hosting-find-date-week-list')).toBeVisible();
    const prevWeekBox = await page.getByTestId('hosting-find-date-prev-week').boundingBox();
    expect(prevWeekBox).not.toBeNull();
    expect(prevWeekBox!.width).toBeGreaterThanOrEqual(48);
    expect(prevWeekBox!.height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await checkAaAndAaa(page, '[data-testid="hosting-find-date-sheet"]');

    // Switch back to 390px and move Grandma's Birthday onto occupied Thursday (Tomorrow displaced)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('hosting-find-date-day-2026-05-07').click();
    await expect(page.getByTestId('hosting-find-date-displaced')).toBeVisible();
    await page.getByTestId('hosting-find-date-displaced-tomorrow').click();
    await page.getByTestId('hosting-find-date-confirm').click();

    await expect(thursday).toContainText("Grandma's Birthday");
    await expect(friday).toContainText('Grilled Thai Coconut Chicken Skewers');
    await expect(saturday).not.toContainText("Grandma's Birthday");
  });

  test('Home Chosen hosting recovery offers only Cook something else and Find a new date', async ({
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
          supperDate: '2026-05-04',
          status: 'chosen',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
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

    await page.goto('/home');
    await expect(page.getByTestId('tonight-hosting-badge')).toContainText(
      "Hosting · Grandma's Birthday"
    );

    await page.getByTestId('skip-tonight-btn').click();
    await expect(page.getByTestId('hosting-recovery-choices')).toBeVisible();
    await expect(page.getByTestId('recovery-action-hosting-cook-else')).toBeVisible();
    await expect(page.getByTestId('recovery-action-hosting-find-date')).toBeVisible();
    await expect(page.getByTestId('recovery-action-order-in')).toHaveCount(0);
    await expect(page.getByTestId('recovery-action-tomorrow')).toHaveCount(0);
    await expect(page.getByTestId('recovery-action-next-week')).toHaveCount(0);
    await checkAaAndAaa(page, '[data-testid="hosting-recovery-choices"]');

    // Cook something else updates headline while keeping Hosting badge on Today
    await page.getByTestId('recovery-action-hosting-cook-else').click();
    await expect(page.getByTestId('home-hosting-change-dish-sheet')).toBeVisible();
    await page.getByTestId(`home-hosting-change-dish-option-${MOCK_IDS.RECIPE_CHICKEN}`).click();
    await expect(page.getByTestId('tonight-menu-card')).toContainText(
      'Grilled Thai Coconut Chicken Skewers'
    );
    await expect(page.getByTestId('tonight-hosting-badge')).toContainText(
      "Hosting · Grandma's Birthday"
    );
  });

  test('guest sees Date changed badge after post-share date move on Welcome, Voting, and Menu Reveal', async ({
    browser,
  }) => {
    const guestContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guestPage = await guestContext.newPage();
    await guestPage.emulateMedia({ reducedMotion: 'reduce' });

    // Open occasion moved from 2026-05-08 -> 2026-05-09 after link issued
    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'open',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          issueLinks: true,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
              issuedForDate: '2026-05-08',
            },
          ],
        },
      ],
    });

    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`);
    await expect(guestPage.getByTestId('hosting-welcome-card')).toBeVisible();
    await expect(guestPage.getByTestId('hosting-date-changed-badge')).toHaveText('Date changed');
    await checkAaAndAaa(guestPage, 'main');

    await guestPage.getByTestId('hosting-welcome-start').click();
    const frontCard = guestPage.locator('[data-testid="hosting-vote-card"][data-front="true"]');
    await expect(frontCard).toBeVisible();
    await expect(guestPage.getByTestId('hosting-date-changed-badge')).toHaveText('Date changed');
    await checkAaAndAaa(guestPage, 'main');

    // Chosen occasion -> Menu Reveal with Date changed badge
    await setupCommonRoutes(guestPage, undefined, {
      hostingOccasions: [
        {
          id: MOCK_IDS.HOSTING_OCCASION,
          supperDate: '2026-05-09',
          status: 'chosen',
          title: "Grandma's Birthday",
          shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
          chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
          issueLinks: true,
          participants: [
            {
              id: MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA,
              kind: 'guest',
              name: 'Grandma',
              issuedForDate: '2026-05-08',
            },
          ],
        },
      ],
    });

    await guestPage.goto(`/hosting/t_mock_${MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA}`);
    await expect(guestPage.getByTestId('hosting-menu-reveal')).toBeVisible();
    await expect(guestPage.getByTestId('hosting-date-changed-badge')).toHaveText('Date changed');
    await checkAaAndAaa(guestPage, 'main');

    await guestPage.setViewportSize({ width: 320, height: 568 });
    expect(await guestPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );

    await guestContext.close();
  });
});
