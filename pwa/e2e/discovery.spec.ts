import { test, expect } from './fixtures';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';
import { ORDERED_SIX_RECIPE_STACK, setupDiscoveryFlowRoutes } from './discovery-helpers';

test.describe('Discovery Flow', () => {
  test.beforeEach(async ({ page }) => {
    await setupDiscoveryFlowRoutes(page);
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
});

for (const locale of ['en', 'fr'] as const) {
  test.describe(`Discovery image metadata ${locale}`, () => {
    test.use({ appLocale: locale });
    test.beforeEach(async ({ page }) => {
      await page.context().addCookies([
        {
          name: 'x-family-member-id',
          value: MOCK_IDS.MEMBER_ALEX,
          url: process.env.BASE_URL || 'http://127.0.0.1:3000',
          httpOnly: true,
        },
      ]);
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
