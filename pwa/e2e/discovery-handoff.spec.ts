import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import { ORDERED_SIX_RECIPE_STACK } from './discovery-helpers';

test.describe('Pass the phone discovery handoff', () => {
  const THREE_MEMBERS = [
    builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, name: 'Alex' }),
    builders.familyMember({ id: MOCK_IDS.MEMBER_JORDAN, name: 'Jordan' }),
    builders.familyMember({ id: MOCK_IDS.MEMBER_TEST, name: 'Sam' }),
  ];

  async function setupPassThePhoneScenario(
    page: import('@playwright/test').Page,
    options: {
      stacks?: Record<string, ReturnType<typeof builders.recipe>[]>;
      sessionPhase?: 'collecting' | 'converged';
      voteDelayMs?: number;
      convergeOnVote?: boolean;
    } = {}
  ) {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);

    const members = THREE_MEMBERS.map((m) => ({
      ...m,
      contrastMode: 'standard' as const,
      preferredLanguage: 'en' as const,
    }));

    const memberStacks: Record<string, ReturnType<typeof builders.recipe>[]> = {
      [MOCK_IDS.MEMBER_ALEX]: [
        builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Weeknight Lasagna' }),
      ],
      [MOCK_IDS.MEMBER_JORDAN]: [
        builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Crispy Baked Tacos' }),
      ],
      [MOCK_IDS.MEMBER_TEST]: [
        builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Classic Carbonara' }),
      ],
      ...options.stacks,
    };

    const voteHeaders: Array<{ recipeId: string; memberId: string | undefined }> = [];
    const stackRequests: Array<{ memberId: string | undefined }> = [];
    const eventLog: string[] = [];
    const weekStartDate = builders.scheduleDays(1).weekStartDate;
    if (!weekStartDate) throw new Error('Expected weekStartDate');
    let sessionPhase: 'collecting' | 'converged' = options.sessionPhase ?? 'collecting';

    const buildSession = () => ({
      incarnationId: MOCK_IDS.MEMBER_TEST,
      revision: sessionPhase === 'converged' ? 2 : 1,
      roundId: MOCK_IDS.VOTING_ROUND,
      weekStartDate,
      phase: sessionPhase,
      requiredSlots: 3,
      coveredSlots: sessionPhase === 'converged' ? 3 : 1,
      candidateCount: sessionPhase === 'converged' ? 3 : 1,
      smartDefaults: {
        familySize: 3,
        consensusThreshold: 2,
        consensusRecipesCount: sessionPhase === 'converged' ? 3 : 1,
        weekOffset: 1,
        weekStartDate,
        preSelectedRecipes: [],
        openSlots: sessionPhase === 'converged' ? [] : [{ dayIndex: 5 }],
      },
    });

    await page.route('**/api/family', async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      await route.fulfill({ json: { data: members } });
    });

    await page.route('**/api/family/me', async (route) => {
      const cookies = await page.context().cookies();
      const memberId =
        cookies.find((c) => c.name === 'x-family-member-id')?.value || MOCK_IDS.MEMBER_ALEX;
      const member =
        members.find((m) => m.id?.toLowerCase() === memberId.toLowerCase()) ?? members[0];
      await route.fulfill({ json: { data: member } });
    });

    await page.route(
      (url) => url.pathname === '/api/discovery',
      async (route) => {
        const memberId = route.request().headers()['x-family-member-id'];
        stackRequests.push({ memberId });
        eventLog.push(`stack:${memberId}`);
        const stack = memberStacks[memberId ?? MOCK_IDS.MEMBER_ALEX] ?? [];
        await route.fulfill({ json: { data: stack } });
      }
    );

    await page.route(
      (url) => url.pathname === '/api/discovery/session',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        await route.fulfill({ json: { data: buildSession() } });
      }
    );

    await page.route('**/api/discovery/*/vote', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const memberId = route.request().headers()['x-family-member-id'];
      const recipeId = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
      voteHeaders.push({ recipeId, memberId });
      if (options.voteDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.voteDelayMs));
      }
      if (memberId && memberStacks[memberId]) {
        memberStacks[memberId] = memberStacks[memberId].filter((r) => r.id !== recipeId);
      }
      if (options.convergeOnVote && memberId === MOCK_IDS.MEMBER_JORDAN) {
        sessionPhase = 'converged';
      }
      eventLog.push(`vote:settled:${memberId}`);
      await route.fulfill({ json: { success: true } });
    });

    return { voteHeaders, stackRequests, eventLog };
  }

  test('Pass the phone from exhausted queue and hand back', async ({ page }) => {
    const { voteHeaders, stackRequests } = await setupPassThePhoneScenario(page);

    await page.goto('/profile');
    const optInSwitch = page.getByTestId('pass-the-phone-switch');
    await expect(optInSwitch).toHaveAttribute('aria-checked', 'false');
    await optInSwitch.click();
    await expect(optInSwitch).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId('nav-item-discovery').click();
    await expect(page).toHaveURL(/\/discovery$/);
    await expect(page.getByText('Weeknight Lasagna')).toBeVisible();
    await expect(page.getByTestId('discovery-pass-the-phone')).toHaveCount(0);

    await page.getByTestId('like-button').click();
    await expect(page.getByTestId('discovery-empty-state')).toBeVisible();
    await expect(page.getByTestId('discovery-pass-the-phone')).toBeVisible();

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();

    const curtain = page.getByTestId('discovery-handoff-curtain');
    await expect(curtain).toBeVisible();
    await expect(curtain.getByRole('heading', { name: 'Hand the phone to Jordan' })).toBeVisible();
    await expect(page.getByTestId('discovery-handoff-confirm')).toHaveText("Let's go, Jordan!");

    const jordanStackPromise = page.waitForRequest(
      (req) =>
        new URL(req.url()).pathname === '/api/discovery' &&
        req.headers()['x-family-member-id'] === MOCK_IDS.MEMBER_JORDAN
    );
    await page.getByTestId('discovery-handoff-confirm').click();
    await jordanStackPromise;

    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();
    await expect(page.getByTestId('discovery-pass-the-phone')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-home')).toHaveCount(0);
    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Jordan's turn");
    await expect(page.getByTestId('handoff-dock-return')).toHaveText('← Back to Alex');

    await page.getByTestId('like-button').click();
    await expect
      .poll(() =>
        voteHeaders.some(
          (v) => v.recipeId === MOCK_IDS.RECIPE_TACOS && v.memberId === MOCK_IDS.MEMBER_JORDAN
        )
      )
      .toBe(true);

    const kidWrapUp = page.getByTestId('discovery-kid-wrap-up');
    await expect(kidWrapUp).toBeVisible();
    await expect(kidWrapUp.getByRole('heading', { name: 'Nice picks, Jordan!' })).toBeVisible();
    await expect(kidWrapUp.locator('button')).toHaveCount(0);

    await page.getByTestId('handoff-dock-return').click();
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('discovery-empty-state')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText(
      "Welcome back, Alex — Jordan's votes are saved."
    );

    await page.reload();
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('discovery-empty-state')).toBeVisible();
    await expect(page.getByTestId('handoff-dock')).toHaveCount(0);
    expect(stackRequests.at(-1)?.memberId).toBe(MOCK_IDS.MEMBER_ALEX);
  });

  test('Pass the phone Escape, cancel curtain, mid-stack confirmation, and sibling turn', async ({
    page,
  }) => {
    await setupPassThePhoneScenario(page, {
      stacks: {
        [MOCK_IDS.MEMBER_ALEX]: [],
      },
    });

    await page.goto('/discovery');
    await page.evaluate(() => {
      localStorage.setItem('wfs.passThePhone.enabled', 'true');
      window.dispatchEvent(new StorageEvent('storage', { key: 'wfs.passThePhone.enabled' }));
    });

    const passTrigger = page.getByTestId('discovery-pass-the-phone');
    await expect(passTrigger).toBeVisible();

    await passTrigger.click();
    const firstOption = page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`);
    await firstOption.focus();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('discovery-pass-the-phone-menu')).toHaveCount(0);
    await expect(passTrigger).toBeFocused();

    await passTrigger.click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await expect(page.getByTestId('discovery-handoff-curtain')).toBeVisible();
    await expect(page.getByTestId('nav-item-home')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('discovery-handoff-curtain')).toBeVisible();
    await expect(page.getByTestId('nav-item-home')).toHaveCount(0);
    await page.getByTestId('discovery-handoff-cancel').click();
    await expect(page.getByTestId('discovery-handoff-curtain')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('discovery-empty-state')).toBeVisible();

    await passTrigger.click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();
    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();

    await page.getByTestId('handoff-dock-return').click();
    await expect(page.getByTestId('handoff-exit-modal')).toBeVisible();
    await page.getByTestId('handoff-exit-cancel').click();
    await expect(page.getByTestId('handoff-exit-modal')).toHaveCount(0);
    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Jordan's turn");

    await page.getByTestId('handoff-dock-return').click();
    await page.getByTestId('handoff-exit-confirm').click();
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText(
      "Welcome back, Alex — Jordan's votes are saved."
    );

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_TEST}`).click();
    await expect(page.getByTestId('discovery-handoff-confirm')).toHaveText("Let's go, Sam!");
    await page.getByTestId('discovery-handoff-confirm').click();
    await expect(page.getByText('Classic Carbonara')).toBeVisible();
    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Sam's turn");

    await page.getByTestId('like-button').click();
    await expect(page.getByTestId('discovery-kid-wrap-up')).toHaveText('Nice picks, Sam!');
    await page.getByTestId('handoff-dock-return').click();
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('discovery-empty-state')).toBeVisible();
  });

  test('Pass the phone converged return unlocks to origin before opening Planner', async ({
    page,
  }) => {
    await setupPassThePhoneScenario(page, {
      stacks: { [MOCK_IDS.MEMBER_ALEX]: [] },
      convergeOnVote: true,
    });

    await page.goto('/discovery');
    await page.evaluate(() => {
      localStorage.setItem('wfs.passThePhone.enabled', 'true');
      window.dispatchEvent(new StorageEvent('storage', { key: 'wfs.passThePhone.enabled' }));
    });

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();
    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();

    await page.getByTestId('like-button').click();
    const convergedAction = page.getByTestId('discovery-see-matches');
    await expect(convergedAction).toHaveText('Back to Alex & see matches');

    const plannerSchedulePromise = page.waitForRequest(
      (req) =>
        new URL(req.url()).pathname.includes('/api/schedule') &&
        req.headers()['x-family-member-id'] === MOCK_IDS.MEMBER_ALEX
    );
    await convergedAction.click();
    await plannerSchedulePromise;

    await expect(page).toHaveURL(/\/planner/);
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText(
      "Welcome back, Alex — Jordan's votes are saved."
    );
  });

  test('Pass the phone right after last swipe settles outgoing vote before incoming stack', async ({
    page,
  }) => {
    const { voteHeaders, eventLog } = await setupPassThePhoneScenario(page, {
      voteDelayMs: 500,
    });

    await page.goto('/discovery');
    await page.evaluate(() => {
      localStorage.setItem('wfs.passThePhone.enabled', 'true');
      window.dispatchEvent(new StorageEvent('storage', { key: 'wfs.passThePhone.enabled' }));
    });
    await expect(page.getByText('Weeknight Lasagna')).toBeVisible();

    await page.getByTestId('like-button').click();
    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();

    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();
    expect(voteHeaders).toEqual([
      { recipeId: MOCK_IDS.RECIPE_LASAGNA, memberId: MOCK_IDS.MEMBER_ALEX },
    ]);

    const settledIdx = eventLog.indexOf(`vote:settled:${MOCK_IDS.MEMBER_ALEX}`);
    const jordanStackIdx = eventLog.indexOf(`stack:${MOCK_IDS.MEMBER_JORDAN}`);
    expect(settledIdx).toBeGreaterThan(-1);
    expect(jordanStackIdx).toBeGreaterThan(settledIdx);
  });

  test('Reload preserves locked Handoff Dock and redirects stray routes back to /discovery', async ({
    page,
  }) => {
    await setupPassThePhoneScenario(page, {
      stacks: { [MOCK_IDS.MEMBER_ALEX]: [] },
    });

    await page.goto('/discovery');
    await page.evaluate(() => {
      localStorage.setItem('wfs.passThePhone.enabled', 'true');
      window.dispatchEvent(new StorageEvent('storage', { key: 'wfs.passThePhone.enabled' }));
    });

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();
    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/discovery$/);
    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Jordan's turn");
    await expect(page.getByTestId('nav-item-home')).toHaveCount(0);
    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();

    await page.goto('/planner');
    await expect(page).toHaveURL(/\/discovery$/);
    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Jordan's turn");
    await expect(page.getByTestId('nav-item-home')).toHaveCount(0);
  });

  const QUICK_VOTES_STACKS = {
    [MOCK_IDS.MEMBER_ALEX]: [...ORDERED_SIX_RECIPE_STACK],
    [MOCK_IDS.MEMBER_JORDAN]: [
      builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Crispy Baked Tacos' }),
      builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Classic Carbonara' }),
      builders.recipe({ id: MOCK_IDS.RECIPE_GNOCCHI, name: 'Herb Butter Gnocchi' }),
      builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Weeknight Stir Fry' }),
    ],
  };

  test('persists family-wide Quick Votes in Settings, repeats calm check-in, and starts fresh on return', async ({
    page,
  }) => {
    await setupPassThePhoneScenario(page, { stacks: QUICK_VOTES_STACKS });

    await page.goto('/profile/settings');
    const quickVotesSwitch = page.getByTestId('quick-votes-switch');
    await expect(quickVotesSwitch).toHaveAttribute('aria-checked', 'false');

    const saveSwitchReq = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().endsWith('/api/settings/quick_votes')
    );
    await quickVotesSwitch.click();
    await saveSwitchReq;
    await expect(quickVotesSwitch).toHaveAttribute('aria-checked', 'true');

    const targetInput = page.getByTestId('quick-votes-target-input');
    await expect(targetInput).toHaveValue('16');

    const saveTargetReq = page.waitForRequest(
      (req) =>
        req.method() === 'POST' &&
        req.url().endsWith('/api/settings/quick_votes') &&
        req.postDataJSON()?.value?.targetLikes === 2
    );
    await targetInput.fill('2');
    await targetInput.blur();
    await saveTargetReq;

    await page.reload();
    await expect(page.getByTestId('quick-votes-switch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('quick-votes-target-input')).toHaveValue('2');

    await page.getByTestId('nav-item-discovery').click();
    await expect(page).toHaveURL(/\/discovery$/);
    await expect(page.getByText('Oldest ranked recipe')).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveCount(0);

    await page.getByTestId('dislike-button').click();
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toHaveCount(0);

    await page.getByTestId('like-button').click();
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toHaveCount(0);
    await page.getByTestId('like-button').click();

    const checkIn = page.getByTestId('discovery-quick-votes-checkin');
    await expect(checkIn).toBeVisible();
    await expect(checkIn).toContainText('Your picks are in!');
    expect(await checkIn.textContent()).not.toMatch(/\d/);
    await expect(page.getByTestId('discovery-nudge-family')).toBeVisible();

    await page.getByTestId('discovery-quick-votes-keep-voting').click();
    await expect(checkIn).toHaveCount(0);
    await expect(page.getByText('Fourth ranked recipe')).toBeVisible();

    await page.getByTestId('like-button').click();
    await expect(checkIn).toHaveCount(0);
    await page.getByTestId('like-button').click();
    await expect(checkIn).toBeVisible();

    await page.getByTestId('nav-item-home').click();
    await expect(page).toHaveURL(/\/home$/);
    await page.getByTestId('nav-item-discovery').click();
    await expect(page).toHaveURL(/\/discovery$/);
    await expect(page.getByText('Recently cooked recipe')).toBeVisible();
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toHaveCount(0);
  });

  test('completes locked Pass the phone turn on Quick Votes target with direct Handoff Dock return', async ({
    page,
  }) => {
    await setupPassThePhoneScenario(page, { stacks: QUICK_VOTES_STACKS });

    await page.goto('/profile');
    await page.getByTestId('pass-the-phone-switch').click();

    await page.goto('/profile/settings');

    const saveSwitchReq = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().endsWith('/api/settings/quick_votes')
    );
    await page.getByTestId('quick-votes-switch').click();
    await saveSwitchReq;

    const targetInput = page.getByTestId('quick-votes-target-input');
    const saveTargetReq = page.waitForRequest(
      (req) =>
        req.method() === 'POST' &&
        req.url().endsWith('/api/settings/quick_votes') &&
        req.postDataJSON()?.value?.targetLikes === 2
    );
    await targetInput.fill('2');
    await targetInput.blur();
    await saveTargetReq;

    await page.getByTestId('nav-item-discovery').click();
    await expect(page.getByText('Oldest ranked recipe')).toBeVisible();

    await page.getByTestId('like-button').click();
    await page.getByTestId('like-button').click();
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toBeVisible();

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();

    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Jordan's turn");
    await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();

    await page.getByTestId('like-button').click();
    await expect(page.getByTestId('discovery-kid-wrap-up')).toHaveCount(0);
    await page.getByTestId('like-button').click();

    const wrapUp = page.getByTestId('discovery-kid-wrap-up');
    await expect(wrapUp).toBeVisible();
    await expect(wrapUp).toContainText('Nice picks, Jordan!');
    await expect(wrapUp.locator('button')).toHaveCount(0);
    await expect(page.getByTestId('like-button')).toHaveCount(0);

    await page.getByTestId('handoff-dock-return').click();
    await expect(page.getByTestId('handoff-exit-modal')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText(
      "Welcome back, Alex — Jordan's votes are saved."
    );
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toBeVisible();
    await expect(page.getByTestId('discovery-pass-the-phone')).toBeVisible();
  });

  test('chains directly from kid wrap-up to sibling and returns to origin immediately via dropdown', async ({
    page,
  }) => {
    await setupPassThePhoneScenario(page, {
      stacks: {
        [MOCK_IDS.MEMBER_ALEX]: [],
        [MOCK_IDS.MEMBER_JORDAN]: [
          builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Crispy Baked Tacos' }),
        ],
        [MOCK_IDS.MEMBER_TEST]: [
          builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Classic Carbonara' }),
        ],
      },
    });

    await page.goto('/profile');
    await page.getByTestId('pass-the-phone-switch').click();

    await page.goto('/discovery');
    await expect(page.getByTestId('discovery-pass-the-phone')).toBeVisible();

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();

    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Jordan's turn");
    await page.getByTestId('like-button').click();

    const jordanWrapUp = page.getByTestId('discovery-kid-wrap-up');
    await expect(jordanWrapUp).toContainText('Nice picks, Jordan!');
    await expect(jordanWrapUp.locator('button')).toHaveCount(0);
    await expect(page.getByTestId('discovery-pass-the-phone')).toBeVisible();

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_TEST}`).click();
    await expect(page.getByTestId('discovery-handoff-confirm')).toHaveText("Let's go, Sam!");
    await page.getByTestId('discovery-handoff-cancel').click();
    await expect(page.getByTestId('discovery-kid-wrap-up')).toContainText('Nice picks, Jordan!');
    await expect(page.getByTestId('handoff-dock-return')).toHaveText('← Back to Alex');

    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_TEST}`).click();
    await page.getByTestId('discovery-handoff-confirm').click();

    await expect(page.getByTestId('handoff-dock-turn')).toHaveText("Sam's turn");
    await expect(page.getByTestId('handoff-dock-return')).toHaveText('← Back to Alex');
    await page.getByTestId('like-button').click();

    await expect(page.getByTestId('discovery-kid-wrap-up')).toContainText('Nice picks, Sam!');
    await page.getByTestId('discovery-pass-the-phone').click();
    await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_ALEX}`).click();

    await expect(page.getByTestId('discovery-handoff-curtain')).toHaveCount(0);
    await expect(page.getByTestId('nav-item-home')).toBeVisible();
    await expect(page.getByTestId('toast')).toContainText(
      "Welcome back, Alex — Sam's votes are saved."
    );
  });
});
