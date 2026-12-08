import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import { dragWeek, collapseDevelopmentBadge } from './helpers/planner-helpers';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  planHeadlineRecipe,
  toDateStr,
  setupCommonRoutes,
  mockNonCookingSchedule,
} from './mock-api';

test.describe('Supper Planner', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await setupCommonRoutes(page);

    // Override semantic search so the recipes page can render a Top Pick during planner handoff.
    await page.route('**/api/recipes/search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            results: [
              {
                id: MOCK_IDS.RECIPE_LASAGNA,
                name: 'Homemade Lasagna',
                imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
                totalTime: '45 min',
                rating: 3,
                isDiscoverable: true,
                notes: null,
                reasons: [{ source: 'name-match', label: 'Name matches your search' }],
              },
            ],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    });

    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'Homemade Lasagna',
              description: 'A classic family lasagna.',
              imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
              totalTime: '45 min',
              rating: 3,
              ingredients: ['Pasta', 'Beef', 'Tomato', 'Cheese'],
              notes: 'Family favorite.',
            }),
          }),
        });
        return;
      }

      await route.fallback();
    });

    const baseUrl = baseURL || 'http://127.0.0.1:3000';

    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

    let currentStatus = 0;
    let isLockedState = false;
    const assignments = new Map<number, ReturnType<typeof builders.scheduleRecipe>>();

    const readScheduleFixture = () => {
      const monday = currentMonday();
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(monday);
        d.setUTCDate(monday.getUTCDate() + i);
        const recipe =
          i === 0 || i === 1
            ? builders.scheduleRecipe({
                id: i === 0 ? MOCK_IDS.RECIPE_LASAGNA : MOCK_IDS.RECIPE_TACOS,
                name: i === 0 ? 'Homemade Lasagna' : 'Street Tacos',
                voteCount: i === 0 ? 3 : 2,
                ingredients: ['Pasta', 'Beef', 'Tomato', 'Cheese'],
              })
            : null;
        return {
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          date: toDateStr(d),
          status: 0,
          plan: builders.supperPlan({ recipe, status: 0 }),
        };
      });
      for (const [index, recipe] of assignments) {
        const day = days[index];
        if (!day) throw new Error(`Expected day ${index}`);
        Object.assign(day, { plan: builders.supperPlan({ recipe, status: 0 }), status: 0 });
      }
      return {
        ...builders.scheduleDays(),
        weekOffset: 0,
        votingRoundId: MOCK_IDS.VOTING_ROUND,
        locked: isLockedState,
        status: currentStatus,
        days,
      };
    };

    await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: { 'Cache-Control': 'no-cache' },
        body: `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule: readScheduleFixture() })}\n\n`,
      });
    });

    // Single intercept covering all schedule calls — zero Prism dependency
    await page.route(
      (url) => url.pathname.includes('/api/schedule'),
      async (route) => {
        const url = route.request().url();
        const method = route.request().method();

        if (method === 'POST' && new URL(url).pathname === '/api/schedule/assign') {
          const body = route.request().postDataJSON();
          const target = readScheduleFixture().days[body.dayIndex];
          if (!target || body.weekOffset !== 0)
            return route.fulfill({ status: 400, json: { message: 'Invalid target.' } });
          if (body.requireEmpty && planHeadlineRecipe(target.plan))
            return route.fulfill({ status: 409, json: { message: 'That supper changed.' } });
          assignments.set(
            body.dayIndex,
            builders.scheduleRecipe({ id: body.recipeId, name: 'Homemade Lasagna' })
          );
          return route.fulfill({
            json: { data: { message: 'Recipe assigned', displacedRecipe: null } },
          });
        }

        if (method !== 'GET') {
          if (url.includes('/voting/open')) {
            currentStatus = 1;
            isLockedState = false;
          } else if (url.includes('/lock')) {
            currentStatus = 2;
            isLockedState = true;
          }

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { message: 'ok' } }),
          });
          return;
        }

        if (url.includes('smart-defaults')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: {
                weekOffset: 0,
                familySize: 3,
                consensusThreshold: 2,
                preSelectedRecipes: [
                  {
                    recipeId: MOCK_IDS.RECIPE_CARBONARA,
                    name: 'Zesty Lemon Chicken',
                    heroImageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
                    voteCount: 2,
                    familySize: 3,
                    unanimousVote: false,
                    dayIndex: 3,
                    isLocked: false,
                  },
                  {
                    recipeId: MOCK_IDS.RECIPE_STIR_FRY,
                    name: 'Ginger Beef Stir Fry',
                    heroImageUrl: 'https://images.unsplash.com/photo-1559847844-5315695dadae',
                    voteCount: 3,
                    familySize: 3,
                    unanimousVote: true,
                    dayIndex: 4,
                    isLocked: false,
                  },
                  {
                    recipeId: MOCK_IDS.RECIPE_TACOS,
                    name: 'Street Tacos',
                    heroImageUrl: 'https://images.unsplash.com/photo-1565299585323-38d6b0865b47',
                    voteCount: 2,
                    familySize: 3,
                    unanimousVote: false,
                    dayIndex: 5,
                    isLocked: false,
                  },
                ],
                openSlots: [],
                consensusRecipesCount: 1,
                isVotingOpen: currentStatus === 1,
              },
            }),
          });
          return;
        }

        // HTTP and stream reads describe the same persisted schedule and round.
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: readScheduleFixture() }),
        });
      }
    );

    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
  });

  test('should display the planner navigation and segmented control', async ({ page }) => {
    // Tab switcher only visible on mobile/narrow viewports
    const isMobile = await page.evaluate(() => window.innerWidth < 1024);
    if (isMobile) {
      await expect(page.getByTestId('planner-tab')).toBeVisible();
      await expect(page.getByTestId('grocery-tab')).toBeVisible();
    } else {
      // On desktop, we expect the grocery list to be visible in the dashboard
      await expect(page.getByTestId('grocery-checklist')).toBeVisible();
    }

    await expect(page.getByTestId('planner-action-row')).toBeVisible();
    await expect(
      page.getByTestId('planner-action-row').getByTestId('ask-family-cta')
    ).toBeVisible();
    await expect(page.getByTestId('planned-count-badge')).toHaveCount(0);
  });

  for (const width of [320, 390, 412, 1280]) {
    for (const locale of ['en', 'fr'] as const) {
      for (const [status, past] of [
        [0, false],
        [1, false],
        [2, false],
        [0, true],
        [2, true],
      ] as const) {
        test(`keeps count-free actions reachable at ${width}px in ${locale}, status ${status}, past ${past}`, async ({
          page,
        }, testInfo) => {
          // Let animation time advance while retaining the fixture's calendar date.
          await page.clock.setSystemTime(new Date('2026-05-04T12:00:00Z'));
          await page.setViewportSize({ width, height: 900 });
          await page.addInitScript((value) => localStorage.setItem('locale', value), locale);
          const schedule = {
            ...builders.scheduleDays(past ? -1 : 0),
            status,
            locked: status === 2,
          };
          await page.route(/\/api\/schedule(?:\?|$)/, (route) =>
            route.fulfill({ json: { data: schedule } })
          );
          await page.route(/\/(?:backend\/)?api\/stream/, (route) =>
            route.fulfill({
              contentType: 'text/event-stream',
              body: `event: connected\ndata: ${JSON.stringify({ type: 'connected', schedule })}\n\n`,
            })
          );
          // Initialize the existing calendar owner before checking past-week availability.
          const calendarRead = page.waitForResponse(
            (response) => /\/api\/schedule\?/.test(response.url()) && response.status() === 200
          );
          await page.goto('/recipes?addToDay=0&weekOffset=0');
          await calendarRead;
          await page.getByTestId('nav-item-planner').click();
          await expect(page.getByTestId('day-card-0')).toBeVisible();
          await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS(
            'transform',
            'none'
          );
          await expect(page.getByTestId(/^day-card-/)).toHaveCount(7);
          await expect(page.getByTestId('planned-count-badge')).toHaveCount(0);
          const row = page.getByTestId('planner-action-row');
          if (past) {
            await expect(row).toHaveCount(0);
          } else {
            await expect(row).toBeVisible();
            const actions: ReadonlyArray<readonly [string, string]> =
              status === 1
                ? [
                    ['nudge-family-cta', locale === 'fr' ? 'Relancer' : 'Nudge'],
                    ['close-voting-btn', locale === 'fr' ? 'Fermer le vote' : 'Close Voting'],
                  ]
                : [
                    [
                      'ask-family-cta',
                      locale === 'fr' ? 'Demander à la famille' : 'Ask the Family',
                    ],
                  ];
            for (const [id, label] of actions) {
              const button = row.getByTestId(id);
              await expect(button).toHaveAccessibleName(label);
              await button.click({ trial: true });
              const bounds = await button.boundingBox();
              const portionsBounds = await page.getByTestId('at-the-table-mode').boundingBox();
              expect(bounds!.y).toBeGreaterThanOrEqual(portionsBounds!.y - 1);
              if (bounds!.y < portionsBounds!.y + portionsBounds!.height - 1) {
                expect(bounds!.x).toBeGreaterThanOrEqual(
                  portionsBounds!.x + portionsBounds!.width - 1
                );
              }
              expect(bounds!.x).toBeGreaterThanOrEqual(0);
              expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width);
              expect(await button.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
            }
            expect(await row.locator(':scope > div').count()).toBe(2);
            if (status === 1) {
              // Nudge family and Close Voting share one line, side by side, unwrapped.
              const nudge = (await row.getByTestId('nudge-family-cta').boundingBox())!;
              const close = (await row.getByTestId('close-voting-btn').boundingBox())!;
              expect(
                Math.abs(nudge.y + nudge.height / 2 - (close.y + close.height / 2))
              ).toBeLessThan(2);
              expect(nudge.x + nudge.width).toBeLessThanOrEqual(close.x + 1);
              expect(nudge.height).toBeLessThan(60);
              expect(close.height).toBeLessThan(60);
              if (width >= 412) {
                // Pixel-class phones keep Portions, Nudge and Close Voting on one line.
                const portions = (await page.getByTestId('at-the-table-mode').boundingBox())!;
                expect(
                  Math.abs(portions.y + portions.height / 2 - (nudge.y + nudge.height / 2))
                ).toBeLessThan(2);
              }
            }
          }
          await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('opacity', '1');
          await expect(page.getByTestId('day-card-6')).toHaveCSS('opacity', '1');
          await page.screenshot({
            path: testInfo.outputPath(`${locale}-${width}-${status}-${past}.png`),
          });
        });
      }
    }
  }

  test('should display 7 daily cards', async ({ page }) => {
    const cards = page.getByTestId(/^day-card-/);
    await expect(cards).toHaveCount(7);
  });

  test('should flip weeks when clicking chevrons', async ({ page }) => {
    await page.goto('/planner?view=family');
    await expect(page.getByTestId('planner-this-week-pill')).toHaveCount(0);
    const initialDateRange = await page.getByTestId('week-range').textContent();
    await page.getByTestId('next-week').click();

    // Wait for the date range to change (indicates data has loaded)
    await expect(page.getByTestId('week-range')).not.toHaveText(initialDateRange || '', {
      timeout: 10_000,
    });

    const nextDateRange = await page.getByTestId('week-range').textContent();
    expect(initialDateRange).not.toBe(nextDateRange);

    await expect(page.getByTestId('planner-this-week-pill')).toBeVisible();
    await expect(page.getByTestId('planner-this-week-pill')).toContainText('Back to this week');
    await page.getByTestId('planner-this-week-pill').click();

    await expect(page.getByTestId('week-range')).toContainText('This week', { timeout: 10_000 });
    await expect(page).toHaveURL(/\/planner\?view=family$/);
    await expect(page.getByTestId('planner-this-week-pill')).toHaveCount(0);
    await page.getByTestId('prev-week').click();
    await expect(page.getByTestId('week-range')).not.toHaveText(initialDateRange || '');
    await expect(page.getByTestId('planner-this-week-pill').locator('svg')).toHaveClass(
      /lucide-chevron-right/
    );
    await page.getByTestId('planner-this-week-pill').click();
    await expect(page.getByTestId('week-range')).toHaveText(initialDateRange || '');
    await expect(page).toHaveURL(/\/planner\?view=family$/);
    await expect(page.getByTestId('planner-this-week-pill')).toHaveCount(0);
  });

  for (const width of [390, 1280]) {
    for (const locale of ['en', 'fr'] as const) {
      test(`return direction and full label at ${width}px in ${locale}`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript((value) => localStorage.setItem('locale', value), locale);
        const label = locale === 'fr' ? 'Retour à cette semaine' : 'Back to this week';
        for (const offset of [-2, 2]) {
          await page.goto(`/planner?weekOffset=${offset}&view=family`);
          const pill = page.getByTestId('planner-this-week-pill');
          await expect(pill).toBeVisible();
          await expect(pill).toHaveAccessibleName(label);
          await expect(pill).toHaveText(label);
          const arrow = pill.locator('svg');
          await expect(arrow).toHaveAttribute('aria-hidden', 'true');
          await expect(arrow).toHaveClass(
            offset < 0 ? /lucide-chevron-right/ : /lucide-chevron-left/
          );
          const layout = await pill.evaluate((button, past) => {
            const arrow = button.querySelector('svg')!;
            const text = Array.from(button.childNodes).find(
              (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()
            )!;
            const range = document.createRange();
            range.selectNode(text);
            const label = range.getBoundingClientRect();
            const icon = arrow.getBoundingClientRect();
            const bounds = button.getBoundingClientRect();
            return {
              correctSide: past ? label.right <= icon.left : icon.right <= label.left,
              fits:
                button.scrollWidth <= button.clientWidth &&
                label.left >= bounds.left &&
                label.right <= bounds.right,
              inViewport: bounds.left >= 0 && bounds.right <= window.innerWidth,
            };
          }, offset < 0);
          expect(layout).toEqual({ correctSide: true, fits: true, inViewport: true });
          await page.screenshot({ path: testInfo.outputPath(`return-${offset}.png`) });
          await pill.click();
          await expect(page).toHaveURL(/\/planner\?view=family$/);
          await expect(pill).toHaveCount(0);
        }
      });
    }
  }

  test('should open the planning pivot sheet when clicking "+" on an unplanned day', async ({
    page,
  }) => {
    // Tuesday (index 1) is unplanned in mock data
    await page.waitForSelector('[data-testid="plan-meal-button"]');
    await page.getByTestId('plan-meal-button').first().click();

    await expect(page.getByTestId('pivot-sheet')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('pivot-quick-find')).toBeVisible();
    await expect(page.getByTestId('pivot-search-library')).toBeVisible();
    await expect(page.getByTestId('pivot-ask-family')).toHaveCount(0);
  });

  test('should complete the search-to-planner round-trip with success feedback', async ({
    page,
  }) => {
    // 1. Open pivot sheet for an unplanned day — Wednesday (index 2) has no smart default
    const targetCard = page.getByTestId('day-card-2');
    await targetCard.getByTestId('plan-meal-button').click();

    // 2. Click "Search library"
    await page.getByTestId('pivot-search-library').click();
    await expect(page).toHaveURL(/\/recipes\?addToDay=2&weekOffset=0/);

    // 3. Verify Planning Mode banner
    await expect(page.getByTestId('planning-mode-banner')).toBeVisible();

    // 4. Open the first ordinary Explore card and confirm the planner CTA.
    // Contextual planner entry expands Search without forcing an empty POST.
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('action-add-to-day')).toBeVisible();
    await page.getByTestId('action-add-to-day').click();

    // 5. Verify redirect back to planner with success params
    await expect(page).toHaveURL(/\/planner\?.*referenceWeekStartDate=2026-05-04/);

    // 6. Confirm the persisted recipe/date explicitly without a redundant toast.
    await expect(page.getByTestId('toast')).toHaveCount(0);
    await expect(targetCard).toContainText('Homemade Lasagna');
    await expect(page.getByTestId('planner-planning-confirmation')).toHaveCount(0);
    await expect(page.getByTestId('planner-confirmation-refresh')).toHaveCount(0);
    await expect(targetCard.getByTestId('planner-meal')).toHaveClass(/ring-sage/, {
      timeout: 10_000,
    });
    // The highlight is a brief confirmation: it fades out and is removed on its own.
    await expect(targetCard.getByTestId('planner-meal')).not.toHaveClass(/ring-(4|sage)/, {
      timeout: 6_000,
    });
  });

  test.describe('quiet planning returns', () => {
    for (const locale of ['en', 'fr'] as const) {
      test.describe(locale, () => {
        test.use({ appLocale: locale });
        const returnUrl =
          '/planner?success=1&dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04';
        async function returnToPlan(page: import('@playwright/test').Page, original?: object) {
          const schedule = dragWeek();
          await page.evaluate(
            ({ url, original, recipeId }) => {
              sessionStorage.setItem(
                'wfs.planning-result',
                JSON.stringify({
                  weekOffset: 0,
                  dayIndex: 0,
                  referenceWeekStartDate: '2026-05-04',
                  date: '2026-05-04',
                  recipeId,
                  recipeName: 'Monday Lasagna',
                  original,
                })
              );
              window.history.pushState(null, '', url);
            },
            { url: returnUrl, original, recipeId: MOCK_IDS.RECIPE_LASAGNA }
          );
          return schedule;
        }
        test('keeps replacement spillover readable and dismissible at narrow enlarged text without replay', async ({
          page,
        }, testInfo) => {
          const schedule = dragWeek();
          await mockNonCookingSchedule(page, schedule);
          await page.setViewportSize({ width: 320, height: 568 });
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
          const writes: string[] = [];
          page.on('request', (r) => {
            if (r.url().includes('/api/') && r.method() !== 'GET')
              writes.push(r.method() + ' ' + new URL(r.url()).pathname);
          });
          await page.clock.install();
          await returnToPlan(page, {
            action: 'next_week',
            recipeName: 'Original supper',
            sourceDate: '2026-05-04',
            destinationDate: '2026-05-18',
            spillover: true,
          });
          const feedback = page.getByTestId('planner-planning-confirmation');
          await expect(feedback).toHaveAttribute('role', 'status');
          await expect(feedback).toHaveClass(/bg-sage-50/);
          await expect(feedback).toContainText('Original supper');
          await expect(feedback).toContainText(locale === 'en' ? 'May 18' : '18 mai');
          await expect(page.getByTestId('planner-confirmation-refresh')).toHaveCount(0);
          // Replacement details outlive the ordinary five-second toast.
          await page.clock.runFor(5200);
          await expect(feedback).toBeVisible();
          const dismiss = page.getByTestId('planner-confirmation-dismiss');
          await expect(dismiss).toHaveAccessibleName(locale === 'en' ? 'Close' : 'Fermer');
          await dismiss.focus();
          await expect(dismiss).toBeFocused();
          const box = (await dismiss.boundingBox())!;
          expect(box.width).toBeGreaterThanOrEqual(48);
          expect(box.height).toBeGreaterThanOrEqual(48);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
          ).toBe(true);
          await page.screenshot({
            path: testInfo.outputPath(`replacement-${locale}-320-200.png`),
            fullPage: true,
          });
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="planner-planning-confirmation"]',
            contrastLevel: 'aa',
          });
          await page.evaluate(() => {
            document.documentElement.dataset.contrast = 'high';
          });
          await assertCookbookVisualA11y(page, {
            rootSelector: '[data-testid="planner-planning-confirmation"]',
            contrastLevel: 'aaa',
          });
          await page.evaluate(() => {
            delete document.documentElement.dataset.contrast;
          });
          await dismiss.press('Enter');
          await expect(feedback).toHaveCount(0);
          await expect(page.getByTestId('day-card-0')).toBeFocused();
          await expect(page).not.toHaveURL(/success=/);
          await page.reload();
          await expect(feedback).toHaveCount(0);
          await page.goto(returnUrl);
          await expect(feedback).toHaveCount(0);
          await expect(page.getByTestId('toast')).toHaveCount(0);
          expect(writes).toEqual([]);
        });
        for (const changed of [false, true]) {
          test(`retries only the read after saved-but-unrefreshed and ${changed ? 'shows changed plan' : 'confirms once'}`, async ({
            page,
          }, testInfo) => {
            const schedule = dragWeek();
            let reads = 0;
            const writes: string[] = [];
            // Settle normal week initialization before isolating the no-retry return read.
            await page.goto('/planner?referenceWeekStartDate=2026-05-04');
            await expect(page.getByTestId('day-card-0')).toBeVisible();
            await page.setViewportSize({ width: 320, height: 568 });
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
            await page.route(
              (url) => url.pathname === '/api/schedule',
              async (route) => {
                if (route.request().method() !== 'GET') return route.fallback();
                reads++;
                if (reads === 1)
                  return route.fulfill({
                    status: 503,
                    json: { message: 'Temporarily unavailable' },
                  });
                if (changed) {
                  const day0 = schedule.days?.[0];
                  if (!day0) throw new Error('Expected schedule day 0');
                  day0.plan = builders.supperPlan({
                    recipe: builders.scheduleRecipe({
                      id: MOCK_IDS.RECIPE_TACOS,
                      name: 'Changed supper',
                    }),
                    status: 0,
                  });
                }
                await route.fulfill({ json: { data: schedule } });
              }
            );
            page.on('request', (r) => {
              if (r.url().includes('/api/') && r.method() !== 'GET')
                writes.push(r.method() + ' ' + new URL(r.url()).pathname);
            });
            await returnToPlan(page);
            const feedback = page.getByTestId('planner-planning-confirmation');
            await expect(feedback).toContainText(
              locale === 'en' ? 'could not refresh' : 'n’a pas pu être actualisé'
            );
            expect(reads).toBe(1);
            expect(
              await page.evaluate(() => sessionStorage.getItem('wfs.planning-result'))
            ).not.toBeNull();
            await expect(feedback).toHaveAttribute('role', 'alert');
            await expect(feedback).toHaveClass(/bg-terracotta-50/);
            await assertCookbookVisualA11y(page, {
              rootSelector: '[data-testid="planner-planning-confirmation"]',
              contrastLevel: 'aa',
            });
            await page.evaluate(() => {
              document.documentElement.dataset.contrast = 'high';
            });
            await assertCookbookVisualA11y(page, {
              rootSelector: '[data-testid="planner-planning-confirmation"]',
              contrastLevel: 'aaa',
            });
            await page.evaluate(() => {
              delete document.documentElement.dataset.contrast;
            });
            const retry = page.getByTestId('planner-confirmation-refresh');
            await retry.focus();
            await expect(retry).toBeFocused();
            const box = (await retry.boundingBox())!;
            expect(box.width).toBeGreaterThanOrEqual(48);
            expect(box.height).toBeGreaterThanOrEqual(48);
            expect(
              await retry.evaluate((element) => {
                const box = element.getBoundingClientRect();
                const top = document.elementFromPoint(
                  box.x + box.width / 2,
                  box.y + box.height / 2
                );
                return element === top || element.contains(top);
              })
            ).toBe(true);
            await page.screenshot({
              path: testInfo.outputPath(`refresh-${locale}-320-200.png`),
              fullPage: true,
            });
            await retry.press('Enter');
            await expect(retry).toHaveCount(0);
            await expect(page.getByTestId('day-card-0')).toBeFocused();
            if (changed) {
              await expect(feedback).toContainText(locale === 'en' ? 'has changed' : 'a changé');
              await expect(page.getByTestId('day-card-0')).toContainText('Changed supper');
              await expect(page.getByTestId('toast')).toHaveCount(0);
              await page.getByTestId('planner-confirmation-dismiss').click();
            } else {
              await expect(feedback).toHaveCount(0);
              await expect(page.getByTestId('toast')).toHaveCount(0);
              await expect(page.getByTestId('day-card-0').getByTestId('planner-meal')).toHaveClass(
                /ring-4/
              );
            }
            expect(reads).toBe(2);
            expect(writes).toEqual([]);
            expect(
              await page.evaluate(() => sessionStorage.getItem('wfs.planning-result'))
            ).toBeNull();
          });
        }
      });
    }
  });

  test('should trigger Cook Mode from a recipe card and navigate steps', async ({ page }) => {
    // Pin the browser's Date to the same Monday used by currentMonday() (2026-05-04).
    // getTodayString() reads new Date() in the browser, so pinning here makes day-card-0
    // (Monday) the "today" card.
    const PINNED_DATE = '2026-05-04T12:00:00Z';
    await page.addInitScript((isoDate) => {
      const RealDate = Date;
      const pinned = new RealDate(isoDate).getTime();
      // @ts-ignore
      globalThis.Date = class extends RealDate {
        constructor(...args: any[]) {
          if (args.length === 0) {
            super(pinned);
          } else {
            // @ts-ignore
            super(...args);
          }
        }
        static now() {
          return pinned;
        }
      };
    }, PINNED_DATE);

    // Use one state owner for the assigned occurrence and its guarded quantity read.
    await setupCommonRoutes(page);
    await page.goto('/onboarding');
    const assigned = await page.evaluate(async (recipeId) => {
      const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 0, dayIndex: 0, recipeId }),
      });
      return response.status;
    }, MOCK_IDS.RECIPE_LASAGNA);
    expect(assigned).toBe(200);
    await page.goto('/planner');
    await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });

    // Click recipe title on day-card-0 to open detail sheet
    const todayCard = page.getByTestId('day-card-0');
    await todayCard.getByTestId('edit-recipe-button').click();

    // Click STEPS button to launch Cooks Mode
    const detailSheet = page.getByTestId('recipe-detail-sheet');
    await expect(detailSheet).toBeVisible();
    await detailSheet.getByTestId('action-cooks-mode').click();

    const overlay = page.getByTestId('cooks-mode-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText(/Check & Prep/i);
    await expect(page.getByTestId('cooks-mode-step-next')).toContainText(/Let's Cook/i);

    await collapseDevelopmentBadge(page);
    await page.getByTestId('cooking-view-step-by-step').click();

    // Navigate steps — text from builders.recipe() default: Step 1, Step 2
    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooks-mode-step-text')).toContainText(/Step 1/i);
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText(/\d+ \/ \d+/i);

    await page.getByTestId('cooks-mode-step-next').click();
    await expect(page.getByTestId('cooks-mode-step-text')).toContainText(/Step 2/i);
    await expect(page.getByTestId('cooks-mode-step-indicator')).toContainText(/\d+ \/ \d+/i);

    await page.getByTestId('close-cooks-mode').click();
    await expect(overlay).not.toBeVisible();
  });

  test('uses fixed date fixtures to verify cards layout and details link', async ({ page }) => {
    const PINNED_DATE = '2026-05-04T12:00:00Z';
    await page.addInitScript((isoDate) => {
      const RealDate = Date;
      const pinned = new RealDate(isoDate).getTime();
      // @ts-ignore
      globalThis.Date = class extends RealDate {
        constructor(...args: any[]) {
          if (args.length === 0) {
            super(pinned);
          } else {
            // @ts-ignore
            super(...args);
          }
        }
        static now() {
          return pinned;
        }
      };
    }, PINNED_DATE);

    await page.goto('/planner');

    const todayCard = page.getByTestId('day-card-0');
    const nonTodayCard = page.getByTestId('day-card-1');

    // Both should render change-recipe-button
    await expect(todayCard.getByTestId('change-recipe-button')).toBeVisible();
    await expect(nonTodayCard.getByTestId('change-recipe-button')).toBeVisible();

    // Neither should render start-cook-mode or view-recipe-button
    await expect(todayCard.getByTestId('start-cook-mode')).toHaveCount(0);
    await expect(todayCard.getByTestId('view-recipe-button')).toHaveCount(0);
    await expect(nonTodayCard.getByTestId('start-cook-mode')).toHaveCount(0);
    await expect(nonTodayCard.getByTestId('view-recipe-button')).toHaveCount(0);
  });

  test('should display smart default recipes merged into the 7-day grid', async ({ page }) => {
    const cards = page.getByTestId(/^day-card-/);
    await expect(cards).toHaveCount(7);
    await expect(cards.first()).toBeVisible();
  });

  test('should assign pending smart default slots and lock when closing voting', async ({
    page,
  }) => {
    // 1. Open voting to surface smart defaults
    await page.getByTestId('ask-family-cta').click();

    // 2. Wait for the consolidated closure button to appear
    const closeVotingBtn = page.getByTestId('close-voting-btn');
    await expect(closeVotingBtn).toBeVisible({ timeout: 10_000 });

    // 3. Close voting (triggers promotion and lock in store)
    await closeVotingBtn.click();

    // 4. Verify success feedback and locked state
    await expect(page.getByTestId('planner-week-finalized')).toBeVisible();
    await expect(closeVotingBtn).not.toBeVisible();
    await expect(page.getByTestId('ask-family-cta')).toBeVisible();
  });

  test('should allow launching Cook Mode from detail sheet even if recipe image is missing', async ({
    page,
  }) => {
    // We must use a date that matches the browser's fixed clock (2026-05-04)
    const todayStr = toDateStr(currentMonday());

    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (route.request().method() !== 'GET') return route.fallback();
        const monday = currentMonday();
        const days = Array.from({ length: 7 }, (_, i) => {
          const d = new Date(monday);
          d.setUTCDate(monday.getUTCDate() + i);
          const dateStr = toDateStr(d);
          return {
            day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
            date: dateStr,
            status: 0,
            plan: builders.supperPlan({
              recipe:
                dateStr === todayStr
                  ? builders.scheduleRecipe({
                      id: MOCK_IDS.RECIPE_LASAGNA,
                      name: 'No Image Lasagna',
                      image: '', // Missing image
                    })
                  : null,
              status: 0,
            }),
          };
        });

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              ...builders.scheduleDays(),
              weekOffset: 0,
              locked: false,
              status: 0,
              days,
            },
          }),
        });
      }
    );
    await page.route('**/api/recipes/*', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'No Image Lasagna',
              imageUrl: '',
              description: 'A classic family lasagna.',
              totalTime: '45 min',
              rating: 3,
              ingredients: ['Pasta', 'Beef', 'Tomato', 'Cheese'],
              notes: 'Family favorite.',
            }),
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/planner');

    // Click recipe title to open detail sheet
    const todayCard = page.getByTestId('day-card-0');
    await todayCard.getByTestId('edit-recipe-button').click();

    // Launch cooks mode
    const detailSheet = page.getByTestId('recipe-detail-sheet');
    await expect(detailSheet).toBeVisible();
    await detailSheet.getByTestId('action-cooks-mode').click();

    // Wait for loader to disappear and overlay to appear
    await expect(page.getByTestId('cooks-mode-loading')).not.toBeVisible({ timeout: 10_000 });
    const overlay = page.getByTestId('cooks-mode-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.getByTestId('cooks-mode-recipe-name')).toContainText(/No Image Lasagna/i);
  });
});
