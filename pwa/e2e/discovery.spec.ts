import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import {
  MOCK_IDS,
  builders,
  setupCommonRoutes,
  mockSseWithFillTheGapInvalidated,
  mockSseWithVoteUpdated,
} from './mock-api';

const MOCK_CATEGORIES = ['Italian', 'Asian', 'Mexican'];

const MOCK_STACK = [
  builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Mock Gourmet Discovery' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Mock Comfort Classic' }),
];

const ORDERED_SIX_RECIPE_STACK = [
  builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Oldest ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Second ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_GNOCCHI, name: 'Third ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Fourth ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Fifth ranked recipe' }),
  builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Recently cooked recipe' }),
];

test.describe('Discovery Flow', () => {
  test.beforeEach(async ({ page }) => {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await page.addInitScript((id) => {
      localStorage.setItem(
        'family-storage',
        JSON.stringify({
          state: { selectedFamilyMemberId: id },
          version: 0,
        })
      );
    }, MOCK_IDS.MEMBER_ALEX);

    await setupCommonRoutes(page);

    await page.route(
      (url) => url.pathname.includes('/api/discovery/categories'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: MOCK_CATEGORIES }),
        });
      }
    );

    await page.route(
      (url) => url.pathname.endsWith('/api/discovery'),
      async (route) => {
        const requestedCategory = new URL(route.request().url()).searchParams.get('category');
        expect(requestedCategory).toBe('Supper');
        // The app might call /api/discovery or /api/discovery?category=...
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: MOCK_STACK }),
        });
      }
    );

    await page.route(
      (url) => url.pathname.includes('/api/discovery/') && url.pathname.endsWith('/vote'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true }),
        });
      }
    );
  });

  test('both members stop on three confirmed matches while cards remain', async ({
    page,
    browser,
  }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // This exercises browser/store delivery only. The real PostgreSQL/SSE boundary
    // is covered separately by VotingSessionPostgresTests and the live suite.
    const otherContext = await browser.newContext();
    await otherContext.addCookies(await page.context().cookies());
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await otherContext.addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_JORDAN, url: baseUrl },
    ]);
    await otherContext.addInitScript((memberId) => {
      localStorage.setItem('locale', 'en');
      localStorage.setItem(
        'family-storage',
        JSON.stringify({ state: { selectedFamilyMemberId: memberId }, version: 0 })
      );
    }, MOCK_IDS.MEMBER_JORDAN);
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
        (url) => url.pathname === '/api/discovery/categories',
        (route) => route.fulfill({ json: { data: ['Supper'] } })
      );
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
      for (const viewport of [
        { width: 320, height: 740, name: 'small-phone' },
        { width: 390, height: 844, name: 'phone' },
        { width: 768, height: 1024, name: 'tablet' },
        { width: 1280, height: 900, name: 'desktop' },
      ]) {
        await page.setViewportSize(viewport);
        const geometry = await page.getByTestId('discovery-celebration-card').evaluate((card) => {
          const rect = card.getBoundingClientRect();
          const main = document.querySelector('main')!;
          const mainRect = main.getBoundingClientRect();
          const style = getComputedStyle(main);
          const top = mainRect.top + parseFloat(style.paddingTop);
          const bottom = mainRect.bottom - parseFloat(style.paddingBottom);
          const dock = document
            .querySelector('[data-testid="nav-item-discovery"]')!
            .getBoundingClientRect();
          return {
            centerError: Math.abs((rect.top + rect.bottom) / 2 - (top + bottom) / 2),
            dockClearance: dock.top - rect.bottom,
            horizontalOverflow: document.documentElement.scrollWidth - innerWidth,
            animations: card.getAnimations({ subtree: true }).length,
          };
        });
        expect(geometry.centerError).toBeLessThanOrEqual(2);
        expect(geometry.dockClearance).toBeGreaterThan(0);
        expect(geometry.horizontalOverflow).toBeLessThanOrEqual(0);
        expect(geometry.animations).toBe(0);
        const measureContrast = () =>
          page.getByTestId('discovery-celebration-card').evaluate((card) => {
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d')!;
            const rgba = (color: string) => {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = color;
              context.fillRect(0, 0, 1, 1);
              return [...context.getImageData(0, 0, 1, 1).data].map((value) => value / 255);
            };
            const over = (foreground: number[], background: number[]) => {
              const alpha = foreground[3] ?? 1;
              return foreground
                .slice(0, 3)
                .map((value, index) => value * alpha + (background[index] ?? 0) * (1 - alpha));
            };
            const luminance = (color: number[]) => {
              const weights = [0.2126, 0.7152, 0.0722] as const;
              return color
                .slice(0, 3)
                .reduce(
                  (sum, value, index) =>
                    sum +
                    (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) *
                      (weights[index] ?? 0),
                  0
                );
            };
            const ratio = (first: number[], second: number[]) => {
              const a = luminance(first);
              const b = luminance(second);
              return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            };
            const background = rgba(getComputedStyle(card).backgroundColor);
            const button = card.querySelector('button')!;
            const buttonStyle = getComputedStyle(button);
            const buttonBackground = over(rgba(buttonStyle.backgroundColor), background);
            const action = rgba(buttonStyle.color);
            return {
              action: ratio(over(action, [...buttonBackground, 1]), buttonBackground),
              buttonAlpha: rgba(buttonStyle.backgroundColor)[3],
              colors: {
                background: getComputedStyle(card).backgroundColor,
                action: buttonStyle.color,
                button: buttonStyle.backgroundColor,
              },
            };
          });
        await page.mouse.move(0, 0);
        await expect.poll(async () => (await measureContrast()).buttonAlpha).toBeCloseTo(1, 2);
        const contrast = await measureContrast();
        console.log('Discovery rendered contrast', viewport.name, JSON.stringify(contrast));
        expect(contrast.action).toBeGreaterThanOrEqual(4.5);
        await page.getByTestId('discovery-see-matches').hover();
        await expect.poll(async () => (await measureContrast()).buttonAlpha).toBeCloseTo(0.9, 2);
        const hoverContrast = await measureContrast();
        console.log('Discovery hover contrast', viewport.name, JSON.stringify(hoverContrast));
        expect(hoverContrast.action).toBeGreaterThanOrEqual(4.5);
        await page.mouse.move(0, 0);
        await expect
          .poll(() =>
            page
              .getByTestId('discovery-celebration-card')
              .evaluate((card) => card.getAnimations({ subtree: true }).length)
          )
          .toBe(0);
        const screenshot = testInfo.outputPath(`convergence-${viewport.name}.png`);
        await page.screenshot({
          path: screenshot,
          fullPage: true,
          style: 'nextjs-portal { display: none !important; }',
        });
        await testInfo.attach(`convergence-${viewport.name}`, {
          path: screenshot,
          contentType: 'image/png',
        });
      }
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
      await expect(otherPage.getByTestId('planner-tab')).toHaveClass(/bg-white/);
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

  test('should fetch categories and then fetch the first category stack', async ({ page }) => {
    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });

    await expect(page.getByTestId('discovery-card').first()).toBeVisible();
    await expect(page.getByTestId('discovery-card').first()).toContainText(
      /Mock Gourmet Discovery/i
    );
    await expect(page.getByTestId('discovery-card').first()).toContainText(/READY IN 30 MINS/i);
  });

  test('requests only the pinned Supper category in discovery', async ({ page }) => {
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
    // Each category returns MOCK_STACK on the first fetch (initial load / loadNextCategory),
    // then [] on subsequent fetches — simulating that all recipes in that category were voted.
    // Without this, the wrap-around in loadNextCategory would re-serve already-visited categories.
    const categoryServed = new Set<string>();
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const category = new URL(route.request().url()).searchParams.get('category') ?? '';
        const firstTime = !categoryServed.has(category);
        categoryServed.add(category);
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

  test('should auto-advance past empty first category to next non-empty category', async ({
    page,
  }) => {
    // Italian is empty (all voted), Asian has cards — page should land on Asian, not empty state
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const category = new URL(route.request().url()).searchParams.get('category');
        if (category === 'Italian') {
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

  test('should skip multiple empty categories before showing first non-empty category', async ({
    page,
  }) => {
    // Italian and Asian are empty, Mexican has cards
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const category = new URL(route.request().url()).searchParams.get('category');
        if (category === 'Italian' || category === 'Asian') {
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

  test('refresh button should be hidden while voting categories are available', async ({
    page,
  }) => {
    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible({ timeout: 10_000 });

    // Refresh button must not be rendered while cards are present
    await expect(page.getByTestId('refresh-button')).not.toBeVisible();
  });

  test('refresh button should appear after pinned Supper stack is exhausted', async ({ page }) => {
    // Same "first-serve only" mock as the summary test — wrap-around must not
    // re-serve already-voted categories and prevent the empty state from appearing.
    const categoryServed = new Set<string>();
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const category = new URL(route.request().url()).searchParams.get('category') ?? '';
        const firstTime = !categoryServed.has(category);
        categoryServed.add(category);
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

  test('SSE fill_the_gap empties last card in category → auto-advances to next category', async ({
    page,
  }) => {
    await mockSseWithFillTheGapInvalidated(page, 0);

    // Italian has 1 card (Lasagna). After SSE, Italian refetch returns [] — Lasagna was planned.
    // The next category (Asian/Mexican) uses a DISTINCT stack with no "Mock Gourmet Discovery"
    // so the assertion that Lasagna disappears is reliable even across SSE reconnects.
    const NEXT_STACK = [
      builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Mock Comfort Classic' }),
      builders.recipe({ id: MOCK_IDS.RECIPE_CHICKEN, name: 'Mock Chicken Delight' }),
    ];

    let italianCallCount = 0;
    await page.route(
      (url) => url.pathname.endsWith('/api/discovery') && !url.pathname.includes('/vote'),
      async (route) => {
        const category = new URL(route.request().url()).searchParams.get('category');
        if (category === 'Italian') {
          const idx = italianCallCount++;
          if (idx === 0) {
            // Initial load: 1 card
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
            // Silent refetch after SSE: Lasagna was planned
            await route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({ data: [] }),
            });
          }
        } else {
          // Asian / Mexican — always return the distinct next-category stack
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: NEXT_STACK }),
          });
        }
      }
    );

    await page.goto('/discovery');

    await expect(page.getByTestId('discovery-loader')).not.toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('discovery-card').first()).toBeVisible();

    // After SSE fires and the refetch empties Italian, the page auto-advances.
    // Lasagna should disappear and be replaced by next-category cards.
    await expect(
      page.locator('[data-testid="discovery-card"]').filter({ hasText: /Mock Gourmet Discovery/i })
    ).not.toBeVisible({ timeout: 10_000 });

    // Empty state must NOT appear — we cycled to the next category
    await expect(page.getByTestId('discovery-empty-state')).not.toBeVisible({ timeout: 5_000 });

    // A card from the next category should be visible
    await expect(page.getByTestId('discovery-card').first()).toBeVisible({ timeout: 10_000 });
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

for (const locale of ['en', 'fr'] as const) {
  test.describe(`Discovery image metadata ${locale}`, () => {
    test.use({ appLocale: locale });
    test.beforeEach(async ({ page }) => {
      await page
        .context()
        .addCookies([
          { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: 'http://127.0.0.1:3000' },
        ]);
      await page.addInitScript(
        (id) =>
          localStorage.setItem(
            'family-storage',
            JSON.stringify({ state: { selectedFamilyMemberId: id }, version: 0 })
          ),
        MOCK_IDS.MEMBER_ALEX
      );
      await setupCommonRoutes(page);
      await page.route(
        (url) => url.pathname === '/api/discovery',
        (route) =>
          route.fulfill({
            json: {
              data: [
                builders.recipe({
                  id: MOCK_IDS.RECIPE_LASAGNA,
                  name: 'Roasted vegetables with rice and fresh garden herbs',
                  totalTime: 'PT1H30M',
                  cuisineType: 'Italian',
                  mealTypes: ['Supper'],
                }),
                builders.recipe({
                  id: MOCK_IDS.RECIPE_CHICKEN,
                  name: 'Second recipe',
                  totalTime: '',
                }),
                builders.recipe({
                  id: MOCK_IDS.RECIPE_GNOCCHI,
                  name: 'Third recipe',
                  totalTime: 'PT45M',
                }),
                builders.recipe({
                  id: MOCK_IDS.RECIPE_CARBONARA,
                  name: 'Fourth recipe',
                  totalTime: 'PT30M',
                }),
              ],
            },
          })
      );
      // Deterministic loaded image: no external photography or production data.
      await page.route('**/api/recipes/*/hero', (route) =>
        route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#e9b46a"/><circle cx="400" cy="300" r="180" fill="#608447"/></svg>',
        })
      );
    });

    test('badge-origin drags preserve votes and feedback with zoomed layout', async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto('/discovery');
      for (const [id, direction, value] of [
        [MOCK_IDS.RECIPE_LASAGNA, 1, 1],
        [MOCK_IDS.RECIPE_CHICKEN, -1, 2],
      ] as const) {
        const front = page.locator('[data-testid="discovery-card"][data-front="true"]');
        await expect(front).toHaveAttribute('data-recipe-id', id);
        // First drag begins on the badge; the second has no time and starts on the hero.
        const start =
          direction === 1
            ? front.getByTestId('discovery-time-badge')
            : front.getByTestId('discovery-card-image');
        await start.scrollIntoViewIfNeeded();
        const box = await start.boundingBox();
        const x = box!.x + box!.width / 2,
          y = box!.y + box!.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + direction * 100, y, { steps: 10 });
        await expect(
          front.getByText(
            locale === 'fr'
              ? direction === 1
                ? "J'adore"
                : 'Passer'
              : direction === 1
                ? 'LOVE'
                : 'PASS',
            { exact: true }
          )
        ).toBeVisible();
        if (direction === 1) {
          const badgeBox = await front.getByTestId('discovery-time-badge').boundingBox();
          const feedbackBox = await front
            .getByText(locale === 'en' ? 'LOVE' : "J'adore", { exact: true })
            .boundingBox();
          const overlap =
            badgeBox!.x < feedbackBox!.x + feedbackBox!.width &&
            badgeBox!.x + badgeBox!.width > feedbackBox!.x &&
            badgeBox!.y < feedbackBox!.y + feedbackBox!.height &&
            badgeBox!.y + badgeBox!.height > feedbackBox!.y;
          if (overlap) {
            const badgeZ = await front
              .getByTestId('discovery-time-badge')
              .evaluate((el) => Number(getComputedStyle(el).zIndex));
            const feedbackZ = await front
              .getByText(locale === 'en' ? 'LOVE' : "J'adore", { exact: true })
              .evaluate((el) => Number(getComputedStyle(el.parentElement!.parentElement!).zIndex));
            expect(feedbackZ, 'swipe feedback must paint above the time badge').toBeGreaterThan(
              badgeZ
            );
          }
        }
        await page.screenshot({ path: testInfo.outputPath(`drag-${direction}.png`) });
        const request = page.waitForRequest(
          (r) => r.method() === 'POST' && r.url().endsWith(`/${id}/vote`)
        );
        await page.mouse.up();
        expect((await request).postDataJSON().vote).toBe(value);
      }
      await page.evaluate(() => {
        document.documentElement.style.zoom = '2';
      });
      const like = page.getByRole('button', { name: 'Like recipe', exact: true });
      await like.scrollIntoViewIfNeeded();
      await expect(like).toBeInViewport();
      await expect(
        page.locator('[data-front="true"]').getByTestId('discovery-time-badge')
      ).toBeVisible();
    });

    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [768, 1024],
      [1440, 900],
    ] as const) {
      test(`readable passive badge at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/discovery');
        const front = page.locator('[data-testid="discovery-card"][data-front="true"]');
        const badge = front.getByTestId('discovery-time-badge');
        await expect(badge).toHaveText(
          new RegExp(`${locale === 'en' ? 'READY IN' : 'PRÊT EN'} 1H 30 MINS`)
        );
        await expect(front.getByTestId('discovery-card-cuisine-badge')).toHaveCount(0);
        await expect(front.locator('[data-testid^="discovery-card-meal-type"]')).toHaveCount(0);
        const img = front.getByRole('img');
        await expect
          .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
          .toBe(true);
        const bounds = await badge.boundingBox();
        const hero = await front.getByTestId('discovery-card-image').boundingBox();
        expect(bounds!.x).toBeGreaterThanOrEqual(hero!.x);
        expect(bounds!.y).toBeGreaterThanOrEqual(hero!.y);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(hero!.x + hero!.width);
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(hero!.y + hero!.height);
        await expect(badge).not.toHaveAttribute('tabindex');
        if (width === 320) {
          await page.mouse.move(bounds!.x + 20, bounds!.y + 10);
          await page.mouse.wheel(0, 150);
          await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
          await page.evaluate(() => scrollTo(0, 0));
        }

        const contrast = await badge.evaluate((el) => {
          const style = getComputedStyle(el);
          const luminance = (value: string) => {
            const [r = 0, g = 0, b = 0] = value
              .match(/[\d.]+/g)!
              .slice(0, 3)
              .map(Number)
              .map((v) => v / 255)
              .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
            return r * 0.2126 + g * 0.7152 + b * 0.0722;
          };
          const a = luminance(style.color),
            b = luminance(style.backgroundColor);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
        expect(contrast).toBeGreaterThanOrEqual(4.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true
        );
        await page.screenshot({ path: testInfo.outputPath('loaded-hero.png'), fullPage: true });
        const vote = page.getByRole('button', { name: 'Like recipe', exact: true });
        await vote.scrollIntoViewIfNeeded();
        await vote.focus();
        await expect(vote).toBeFocused();
        const request = page.waitForRequest(
          (r) => r.method() === 'POST' && r.url().endsWith(`/${MOCK_IDS.RECIPE_LASAGNA}/vote`)
        );
        await page.keyboard.press('Enter');
        expect((await request).postDataJSON().vote).toBe(1);
        await expect(front).toHaveAttribute('data-recipe-id', MOCK_IDS.RECIPE_CHICKEN);
        await expect(front.getByTestId('discovery-time-badge')).toHaveCount(0);
        await page.getByRole('button', { name: 'Dislike recipe', exact: true }).click();
        await expect(front).toHaveAttribute('data-recipe-id', MOCK_IDS.RECIPE_GNOCCHI);
        // Missing photography still leaves readable text and usable voting.
        await front.getByRole('img').evaluate((el: HTMLImageElement) => {
          el.src = '/missing-fixture-image.png';
        });
        await expect(front.getByTestId('discovery-time-badge')).toBeVisible();
      });
    }
  });
}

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
      contrastMode?: 'standard' | 'high';
      preferredLanguage?: 'en' | 'fr';
    } = {}
  ) {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);

    const members = THREE_MEMBERS.map((m) => ({
      ...m,
      contrastMode: options.contrastMode ?? 'standard',
      preferredLanguage: options.preferredLanguage ?? 'en',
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
      (url) => url.pathname === '/api/discovery/categories',
      (route) => route.fulfill({ json: { data: ['Supper'] } })
    );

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

    await page.goto('/profile/settings');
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
    await expect(page.getByTestId('discovery-nudge-family')).toHaveClass(/border-garden-line/);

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
    expect(
      voteHeaders.some(
        (v) => v.recipeId === MOCK_IDS.RECIPE_TACOS && v.memberId === MOCK_IDS.MEMBER_JORDAN
      )
    ).toBe(true);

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

    // Escape closes dropdown and returns focus to trigger
    await passTrigger.click();
    const firstOption = page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`);
    await firstOption.focus();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('discovery-pass-the-phone-menu')).toHaveCount(0);
    await expect(passTrigger).toBeFocused();

    // Cancel curtain returns to Alex's wrap-up without switching, and curtain is already locked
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

    // Confirm Jordan, test Keep voting, then confirmed mid-stack exit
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

    // Sibling turn: Alex -> Sam -> Alex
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

  for (const locale of ['en', 'fr'] as const) {
    for (const contrastMode of ['standard', 'high'] as const) {
      const contrastLevel = contrastMode === 'high' ? 'aaa' : 'aa';

      test.describe(`Pass the phone visual a11y (${locale}, ${contrastMode})`, () => {
        test.use({ appLocale: locale });

        test(`passes ${contrastLevel.toUpperCase()} contrast, targets, and 320px/200% reflow`, async ({
          page,
        }) => {
          await page.setViewportSize({ width: 320, height: 740 });
          await page.emulateMedia({ reducedMotion: 'reduce' });

          await setupPassThePhoneScenario(page, {
            stacks: { [MOCK_IDS.MEMBER_ALEX]: [] },
            contrastMode,
            preferredLanguage: locale,
          });

          // 1. Settings flyout at 320px and 200% text scaling
          await page.goto('/profile/settings');
          await page.getByTestId('pass-the-phone-switch').click();
          await page.getByTestId('pass-the-phone-how-it-works-toggle').click();
          await expect(page.getByTestId('pass-the-phone-how-it-works-body')).toBeVisible();
          if (contrastMode === 'high') {
            await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
          }
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="pass-the-phone-settings"]',
            contrastLevel,
          });

          // 2. Parent wrap-up + open dropdown at 320px and 200% text scaling
          await page.goto('/discovery');
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          await page.getByTestId('discovery-pass-the-phone').click();
          await expect(page.getByTestId('discovery-pass-the-phone-menu')).toBeVisible();
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="discovery-empty-state"]',
            contrastLevel,
          });

          // 3. Minimal handoff curtain
          await page.getByTestId(`pass-the-phone-option-${MOCK_IDS.MEMBER_JORDAN}`).click();
          await expect(page.getByTestId('discovery-handoff-curtain')).toBeVisible();
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="discovery-handoff-curtain"]',
            contrastLevel,
          });

          // 4. Quiet Handoff Dock + mid-stack exit confirmation modal
          await page.getByTestId('discovery-handoff-confirm').click();
          await expect(page.getByText('Crispy Baked Tacos')).toBeVisible();
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="handoff-dock"]',
            contrastLevel,
          });

          await page.getByTestId('handoff-dock-return').click();
          await expect(page.getByTestId('handoff-exit-modal')).toBeVisible();
          await assertCookbookVisualA11y(page, {
            rootSelector: '[role="dialog"]',
            contrastLevel,
          });
          await page.getByTestId('handoff-exit-cancel').click();

          // 5. Kid celebration wrap-up
          await page.getByTestId('like-button').click();
          await expect(page.getByTestId('discovery-kid-wrap-up')).toBeVisible();
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="discovery-kid-wrap-up"]',
            contrastLevel,
          });
        });
      });
    }
  }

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
});

test.describe('Quick Votes discovery cadence', () => {
  async function setupQuickVotesScenario(
    page: import('@playwright/test').Page,
    options: {
      stacks?: Record<string, ReturnType<typeof builders.recipe>[]>;
      contrastMode?: 'standard' | 'high';
      preferredLanguage?: 'en' | 'fr';
    } = {}
  ) {
    const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    await setupCommonRoutes(page);

    const members = [
      builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, name: 'Alex' }),
      builders.familyMember({ id: MOCK_IDS.MEMBER_JORDAN, name: 'Jordan' }),
      builders.familyMember({ id: MOCK_IDS.MEMBER_TEST, name: 'Sam' }),
    ].map((m) => ({
      ...m,
      contrastMode: options.contrastMode ?? 'standard',
      preferredLanguage: options.preferredLanguage ?? 'en',
    }));

    const memberStacks: Record<string, ReturnType<typeof builders.recipe>[]> = {
      [MOCK_IDS.MEMBER_ALEX]: [...ORDERED_SIX_RECIPE_STACK],
      [MOCK_IDS.MEMBER_JORDAN]: [
        builders.recipe({ id: MOCK_IDS.RECIPE_TACOS, name: 'Crispy Baked Tacos' }),
        builders.recipe({ id: MOCK_IDS.RECIPE_CARBONARA, name: 'Classic Carbonara' }),
        builders.recipe({ id: MOCK_IDS.RECIPE_GNOCCHI, name: 'Herb Butter Gnocchi' }),
        builders.recipe({ id: MOCK_IDS.RECIPE_STIR_FRY, name: 'Weeknight Stir Fry' }),
      ],
      ...options.stacks,
    };

    const weekStartDate = builders.scheduleDays(1).weekStartDate;
    if (!weekStartDate) throw new Error('Expected weekStartDate');
    const session = {
      incarnationId: MOCK_IDS.MEMBER_TEST,
      revision: 1,
      roundId: MOCK_IDS.VOTING_ROUND,
      weekStartDate,
      phase: 'collecting',
      requiredSlots: 3,
      coveredSlots: 1,
      candidateCount: 1,
      smartDefaults: {
        familySize: 3,
        consensusThreshold: 2,
        consensusRecipesCount: 1,
        weekOffset: 1,
        weekStartDate,
        preSelectedRecipes: [],
        openSlots: [{ dayIndex: 5 }],
      },
    };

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
      (url) => url.pathname === '/api/discovery/categories',
      (route) => route.fulfill({ json: { data: ['Supper'] } })
    );

    await page.route(
      (url) => url.pathname === '/api/discovery',
      async (route) => {
        const memberId = route.request().headers()['x-family-member-id'];
        const stack = memberStacks[memberId ?? MOCK_IDS.MEMBER_ALEX] ?? [];
        await route.fulfill({ json: { data: stack } });
      }
    );

    await page.route(
      (url) => url.pathname === '/api/discovery/session',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        await route.fulfill({ json: { data: session } });
      }
    );

    await page.route('**/api/discovery/*/vote', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const memberId = route.request().headers()['x-family-member-id'];
      const recipeId = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
      if (memberId && memberStacks[memberId]) {
        memberStacks[memberId] = memberStacks[memberId].filter((r) => r.id !== recipeId);
      }
      await route.fulfill({ json: { success: true } });
    });
  }

  test('persists family-wide Quick Votes in Settings, repeats calm check-in, and starts fresh on return', async ({
    page,
  }) => {
    await setupQuickVotesScenario(page);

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

    // Dislikes do not advance toward Quick Votes target
    await page.getByTestId('dislike-button').click();
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toHaveCount(0);

    // 2 likes trigger the calm check-in card with zero count
    await page.getByTestId('like-button').click();
    await expect(page.getByTestId('discovery-quick-votes-checkin')).toHaveCount(0);
    await page.getByTestId('like-button').click();

    const checkIn = page.getByTestId('discovery-quick-votes-checkin');
    await expect(checkIn).toBeVisible();
    await expect(checkIn).toContainText('Your picks are in!');
    expect(await checkIn.textContent()).not.toMatch(/\d/);
    await expect(page.getByTestId('discovery-nudge-family')).toBeVisible();

    // Keep voting resumes immediately at next card and repeats after another 2 likes
    await page.getByTestId('discovery-quick-votes-keep-voting').click();
    await expect(checkIn).toHaveCount(0);
    await expect(page.getByText('Fourth ranked recipe')).toBeVisible();

    await page.getByTestId('like-button').click();
    await expect(checkIn).toHaveCount(0);
    await page.getByTestId('like-button').click();
    await expect(checkIn).toBeVisible();

    // Navigate away to Home and return to Discovery -> fresh turn immediately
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
    await setupQuickVotesScenario(page);

    await page.goto('/profile/settings');
    await page.getByTestId('pass-the-phone-switch').click();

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
  });

  for (const locale of ['en', 'fr'] as const) {
    for (const contrastMode of ['standard', 'high'] as const) {
      const contrastLevel = contrastMode === 'high' ? 'aaa' : 'aa';

      test.describe(`Quick Votes visual a11y (${locale}, ${contrastMode})`, () => {
        test.use({ appLocale: locale });

        test(`passes ${contrastLevel.toUpperCase()} contrast, targets, and 320px/200% reflow`, async ({
          page,
        }) => {
          await page.setViewportSize({ width: 320, height: 740 });
          await page.emulateMedia({ reducedMotion: 'reduce' });

          await setupQuickVotesScenario(page, {
            contrastMode,
            preferredLanguage: locale,
          });

          // 1. Settings Quick Votes card (expanded + How it works open) at 320px and 200% text scaling
          await page.goto('/profile/settings');
          await page.getByTestId('pass-the-phone-switch').click();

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

          await page.getByTestId('quick-votes-how-it-works-toggle').click();
          await expect(page.getByTestId('quick-votes-how-it-works-body')).toBeVisible();
          if (contrastMode === 'high') {
            await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
          }
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="quick-votes-settings"]',
            contrastLevel,
          });

          // 2. Discovery "Your picks are in!" check-in card at 320px and 200% text scaling
          await page.goto('/discovery');
          await expect(page.getByText('Oldest ranked recipe')).toBeVisible();
          await page.getByTestId('like-button').click();
          await page.getByTestId('like-button').click();

          const checkIn = page.getByTestId('discovery-quick-votes-checkin');
          await expect(checkIn).toBeVisible();
          await expect(page.getByTestId('discovery-quick-votes-keep-voting')).toBeVisible();
          await expect(page.getByTestId('discovery-pass-the-phone')).toBeVisible();
          await expect(page.getByTestId('discovery-nudge-family')).toBeVisible();

          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="discovery-quick-votes-checkin"]',
            contrastLevel,
          });
        });
      });
    }
  }
});
