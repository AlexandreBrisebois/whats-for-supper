import { writeFile } from 'node:fs/promises';
import { expectTonightLayout, recordTonightControlStates } from './helpers/tonight-card-layout';
import { waitForStableBox } from './helpers/animations';
import { test, expect } from './fixtures';
import type { NonCookingPlanDto, ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  mockSseWithSlotUpdate,
  mockSseWithConnectedSchedule,
} from './mock-api';
import {
  setupHomeProjection,
  prepareAdaptiveTonight,
  measureAdaptiveTonight,
  expectHomeHandoffsReachable,
  setupHomeRecipeBeforeEach,
} from './helpers/home-recipe-helpers';

test.describe('Home Command Center — Planned Recipe Flow', () => {
  test.beforeEach(async ({ page }) => {
    await setupHomeRecipeBeforeEach(page);
  });

  for (const appLocale of ['en', 'fr'] as const) {
    test.describe(`planned Change plan choices (${appLocale})`, () => {
      test.use({ appLocale });
      test('Suggestions retains the deck and Search carries the planned day without mutation', async ({
        page,
      }) => {
        const mutations: string[] = [];
        page.on('request', (request) => {
          if (request.method() !== 'GET' && /\/api\/schedule/.test(request.url()))
            mutations.push(request.url());
        });
        await prepareAdaptiveTonight(page, 'Home supper');
        await page.getByTestId('skip-tonight-btn').click();
        const sheet = page.getByTestId('recovery-dialog-title');
        await expect(sheet).toBeVisible();
        await expect(page.getByTestId('recovery-action-order-in')).toBeVisible();
        await expect(page.getByTestId('recovery-action-pick-else')).toContainText('Suggestions');
        await expect(page.getByTestId('recovery-action-search')).toHaveAccessibleName(
          appLocale === 'en' ? /Search/ : /Rechercher/
        );
        await page.getByTestId('recovery-action-pick-else').click();
        await expect(page.getByTestId('quick-find-modal')).toBeVisible();
        await page.getByTestId('quick-find-close').click();
        await page.getByTestId('skip-tonight-btn').click();
        await page.getByTestId('recovery-action-search').click();
        await expect(page).toHaveURL(
          /\/recipes\?focus=search&addToDay=0&weekOffset=0&referenceWeekStartDate=/
        );
        await expect(page.getByTestId('recipe-search-input')).toBeVisible();
        expect(mutations).toEqual([]);
      });
    });
  }

  test('Capture is one focusable link before the planned Tonight card', async ({ page }) => {
    await prepareAdaptiveTonight(page, 'Home supper');
    const capture = page.getByTestId('quick-capture-trigger');
    const card = page.getByTestId('tonight-menu-card');
    await expect(capture).toHaveCount(1);
    await expect(capture).toHaveAttribute('href', '/capture');
    expect(
      await capture.evaluate(
        (el, other) =>
          Boolean(
            el.compareDocumentPosition(document.querySelector(other)!) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ),
        '[data-testid="tonight-menu-card"]'
      )
    ).toBe(true);
    const captureBox = await capture.boundingBox();
    const cardBox = await card.boundingBox();
    expect(captureBox!.y + captureBox!.height).toBeLessThanOrEqual(cardBox!.y);
  });

  for (const appLocale of ['en', 'fr'] as const) {
    test.describe(`Capture and recovery reflow (${appLocale})`, () => {
      test.use({ appLocale });
      test('keeps Capture first and all three choices reachable across phone and tablet sizes', async ({
        page,
      }, testInfo) => {
        await prepareAdaptiveTonight(page, 'Home supper');
        const capture = page.getByTestId('quick-capture-trigger');
        for (const [width, height] of [
          [393, 852],
          [320, 640],
          [667, 375],
          [820, 1180],
          [1180, 820],
        ] as const) {
          await page.setViewportSize({ width, height });
          await page.evaluate(() => window.scrollTo(0, 0));
          const geometry = await capture.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const label = el.querySelector('span')!.getBoundingClientRect();
            return {
              top: box.top,
              bottom: box.bottom,
              left: box.left,
              right: box.right,
              labelRight: label.right,
              viewportWidth: innerWidth,
              viewportHeight: innerHeight,
            };
          });
          await testInfo.attach(`capture-${appLocale}-${width}x${height}`, {
            body: JSON.stringify(geometry),
            contentType: 'application/json',
          });
          await writeFile(
            `test-results/home-capture-${appLocale}-${width}x${height}.json`,
            JSON.stringify(geometry)
          );
          expect(geometry.left).toBeGreaterThanOrEqual(0);
          expect(geometry.right).toBeLessThanOrEqual(width);
          expect(geometry.labelRight).toBeLessThanOrEqual(width);
          if (width === 393) {
            expect(geometry.bottom).toBeLessThanOrEqual(height);
            await writeFile(
              `test-results/home-capture-${appLocale}-393.png`,
              await page.screenshot()
            );
          }
          await capture.scrollIntoViewIfNeeded();
          await expect(capture).toHaveAccessibleName(/\S/);
          await page.getByTestId('skip-tonight-btn').click();
          await expect(page.getByTestId('recovery-action-search')).toBeVisible();
          await page.getByTestId('recovery-action-order-in').scrollIntoViewIfNeeded();
          await expect(page.getByTestId('recovery-action-order-in')).toBeInViewport();
          if (width === 393) {
            await waitForStableBox(page.getByTestId('recovery-action-order-in')); // Capture the settled spring, not its first visible frame.
            await writeFile(
              `test-results/home-choices-${appLocale}-393.png`,
              await page.screenshot()
            );
          }
          for (const id of [
            'recovery-action-order-in',
            'recovery-action-pick-else',
            'recovery-action-search',
          ]) {
            const action = page.getByTestId(id);
            await action.scrollIntoViewIfNeeded();
            await expect(action).toBeVisible();
            await expect(action).toHaveAccessibleName(/\S/);
          }
          await page.getByTestId('recovery-close').click();
        }
        await page.setViewportSize({ width: 320, height: 640 });
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
        await capture.scrollIntoViewIfNeeded();
        await expect(capture).toBeVisible();
        await page.getByTestId('skip-tonight-btn').click();
        await page.getByTestId('recovery-action-search').scrollIntoViewIfNeeded();
        await expect(page.getByTestId('recovery-action-search')).toBeVisible();
      });
    });
  }

  test('Tonight pivot choices: saved non-Mystery context hands off to Planner without mutation', async ({
    page,
  }) => {
    const schedule = builders.scheduleDays();
    const day = schedule.days.find((day) => day.date === toDateStr(currentMonday()))!;
    day.status = 3;
    day.plan = builders.supperPlan({
      status: 3,
      nonCooking: { kind: 'eating_out', customLabel: 'Try Luigi’s' } satisfies NonCookingPlanDto,
    });
    await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
    await page.route(
      (url) => url.pathname.endsWith('/api/schedule'),
      async (route) => {
        if (route.request().method() === 'GET') await route.fulfill({ json: { data: schedule } });
        else await route.fallback();
      }
    );
    const mutations: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/schedule/.test(request.url()) && request.method() !== 'GET')
        mutations.push(request.method());
    });
    await page.goto('/home');
    await expect(page.getByTestId('today-non-cooking-note')).toHaveText('Try Luigi’s');
    await expect(page.getByTestId('tonight-pivot-card')).not.toBeVisible();
    await page.getByTestId('today-non-cooking-plan').getByRole('button').click();
    await expect(page).toHaveURL(/\/planner/);
    expect(mutations).toEqual([]);
  });

  test('Tonight direct actions: initial actions and keyboard disclosure do not mutate the plan', async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const schedule = builders.scheduleDays();
    const recipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Direct garden supper',
      description: 'Garden vegetables',
      ingredients: ['Carrot'],
      image: '',
    });
    schedule.days.find((day) => day.date === toDateStr(currentMonday()))!.plan =
      builders.supperPlan({
        recipe,
        status: 0,
      });
    await setupHomeProjection(page, schedule);
    await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
    await page.route(
      (url) => url.pathname.endsWith('/api/schedule') && url.searchParams.get('weekOffset') === '0',
      async (route) => {
        if (route.request().method() === 'GET') await route.fulfill({ json: { data: schedule } });
        else await route.fallback();
      }
    );
    await page.route(
      (url) => url.pathname.endsWith(`/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`),
      async (route) => {
        await route.fulfill({
          json: {
            recipe: builders.recipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: recipe.name!,
              description: 'Garden vegetables',
              ingredients: ['Carrot'],
            }),
            updatedAt: new Date().toISOString(),
          },
        });
      }
    );
    const mutations: string[] = [];
    page.on('request', (request) => {
      if (/\/api\/schedule/.test(request.url()) && request.method() !== 'GET')
        mutations.push(request.method() + ' ' + request.url());
    });
    await page.goto('/home');
    const card = page.getByTestId('tonight-menu-card');
    await expect(card.getByRole('heading', { name: recipe.name! })).toBeVisible();
    await expect(page.getByTestId('cook-mode-btn')).toBeVisible();
    await expect(page.getByTestId('skip-tonight-btn')).toBeVisible();
    await card.getByRole('heading', { name: recipe.name! }).click();
    const toggle = page.getByTestId('tonight-ingredients-toggle');
    await expect(toggle).toHaveAccessibleName('View ingredients');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.getByTestId('cook-mode-btn').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('skip-tonight-btn')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(toggle).toBeFocused();
    expect(
      await toggle.evaluate((el) => parseFloat(getComputedStyle(el).outlineWidth))
    ).toBeGreaterThanOrEqual(2);
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(card.getByText('Carrot', { exact: true })).toBeVisible();
    await testInfo.attach('expanded-keyboard-reduced-motion', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    await page.keyboard.press('Space');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText('Carrot', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Tab');
    await expect(toggle).not.toBeFocused();
    expect(await card.locator(':focus').count()).toBe(0);
    await toggle.click();
    const replacement = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_TACOS,
      name: 'Replacement supper',
      ingredients: ['Peas'],
    });
    await page.evaluate(
      (slot) => {
        (window as any).__sseSource.dispatchEvent(
          new MessageEvent('slot_updated', { data: JSON.stringify(slot) })
        );
      },
      {
        date: toDateStr(currentMonday()),
        plan: builders.supperPlan({ recipe: replacement, status: 0 }),
        status: 0,
      }
    );
    await expect(card.getByRole('heading', { name: 'Replacement supper' })).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(card.getByText('Carrot', { exact: true })).toHaveCount(0);
    await page.evaluate(
      (slot) => {
        (window as any).__sseSource.dispatchEvent(
          new MessageEvent('slot_updated', { data: JSON.stringify(slot) })
        );
      },
      {
        date: toDateStr(currentMonday()),
        plan: builders.supperPlan({ recipe, status: 0 }),
        status: 0,
      }
    );
    await expect(card.getByRole('heading', { name: recipe.name! })).toBeVisible();
    await page.getByTestId('skip-tonight-btn').click();
    await expect(page.getByTestId('recovery-action-order-in')).toBeVisible();
    expect(mutations).toEqual([]);
    await page.getByTestId('recovery-close').click();
    await expect(card.getByRole('heading', { name: recipe.name! })).toBeVisible();
    await page.getByTestId('cook-mode-btn').click();
    await expect(page.getByTestId('cooks-mode-step-next')).toBeVisible();
    await expect(page.getByTestId('cooks-mode-recipe-name')).toHaveText(recipe.name!);
    expect(mutations).toEqual([]);
  });

  for (const appLocale of ['en', 'fr'] as const) {
    test.describe(`adaptive planned Tonight (${appLocale})`, () => {
      test.use({ appLocale });
      test('long text, disclosure and viewport changes preserve photo and reachability', async ({
        page,
      }, testInfo) => {
        test.setTimeout(90_000);
        const name =
          appLocale === 'fr'
            ? 'Saumon rôti avec une généreuse portion de légumes du jardin et pommes de terre aux herbes pour toute la famille'
            : 'Roast salmon with a generous helping of garden vegetables and herb potatoes for the whole family';
        await prepareAdaptiveTonight(page, name);
        const card = page.getByTestId('tonight-menu-card');
        for (const [width, height] of [
          [390, 844],
          [412, 800],
          [320, 640],
          [820, 1180],
          [1180, 820],
        ] as const) {
          await page.setViewportSize({ width, height });
          for (const growth of [1, 2]) {
            const scaleText = () =>
              card.evaluate((node, scale) => {
                node.querySelectorAll<HTMLElement>('*').forEach((el) => {
                  el.dataset.layoutFont ??= getComputedStyle(el).fontSize;
                  el.style.fontSize = `${parseFloat(el.dataset.layoutFont) * scale}px`;
                });
              }, growth);
            await scaleText();
            for (const expanded of [false, true]) {
              if (expanded) {
                await page.getByTestId('tonight-ingredients-toggle').click();
                await scaleText();
                await expect(card.getByText('Green beans', { exact: true })).toBeVisible();
              }
              const geometry = await measureAdaptiveTonight(page);
              expect(geometry.photo.height).toBeCloseTo(geometry.photo.width * 0.8, 0);
              expect(geometry.card.width).toBeLessThanOrEqual(432);
              await expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
              const label = `${width}-${height}-${growth}-${expanded}`;
              await testInfo.attach(`${label}-geometry`, {
                body: JSON.stringify(geometry),
                contentType: 'application/json',
              });
              await expectTonightLayout(page, card, testInfo, label);
              await expectHomeHandoffsReachable(page);
            }
            await page.getByTestId('tonight-ingredients-toggle').click();
            await expect(page.getByTestId('tonight-ingredients-toggle')).toHaveAttribute(
              'aria-expanded',
              'false'
            );
          }
        }
        // At the same width, shorter viewports preserve the photo and use page scrolling.
        await page.setViewportSize({ width: 412, height: 915 });
        const tall = await measureAdaptiveTonight(page);
        await page.setViewportSize({ width: 412, height: 640 });
        const short = await measureAdaptiveTonight(page);
        expect(short.photo.width).toBeCloseTo(tall.photo.width, 0);
        expect(short.photo.height).toBeCloseTo(tall.photo.height, 0);
        expect(short.photo.height).toBeCloseTo(short.photo.width * 0.8, 0);
      });
      for (const image of ['missing', 'failed']) {
        test(`${image} photo retains modest fallback`, async ({ page }, testInfo) => {
          await page.setViewportSize({ width: 320, height: 640 });
          await prepareAdaptiveTonight(
            page,
            appLocale === 'fr' ? 'Saumon rôti' : 'Roast salmon',
            image
          );
          const card = page.getByTestId('tonight-menu-card');
          const fallback = card
            .locator('[aria-hidden="true"]')
            .filter({ has: page.locator('svg') })
            .first();
          expect((await fallback.boundingBox())!.height).toBeLessThan(160);
          await expectTonightLayout(page, card, testInfo, `${image}-fallback`);
        });
      }
      for (const lines of [1, 2]) {
        test(`initial ${lines}-line title keeps both handoffs reachable`, async ({
          page,
        }, testInfo) => {
          await page.setViewportSize({ width: 412, height: 915 });
          await page.emulateMedia({ reducedMotion: 'reduce' });
          const name =
            lines === 1
              ? appLocale === 'fr'
                ? 'Saumon rôti'
                : 'Roast salmon'
              : appLocale === 'fr'
                ? 'Saumon et légumes du jardin'
                : 'Salmon with garden vegetables';
          await prepareAdaptiveTonight(page, name);
          const card = page.getByTestId('tonight-menu-card');
          const geometry = await measureAdaptiveTonight(page);
          await writeFile(
            testInfo.outputPath('initial-geometry.json'),
            JSON.stringify(geometry, null, 2)
          );
          await testInfo.attach('initial-geometry', {
            body: JSON.stringify(geometry, null, 2),
            contentType: 'application/json',
          });
          await page.screenshot({
            path: testInfo.outputPath('initial-viewport.png'),
            animations: 'disabled',
          });
          expect(geometry.scrollY).toBe(0);
          expect(geometry.photo.height).toBeCloseTo(geometry.photo.width * 0.8, 0);
          expect(geometry.photo.width).toBeCloseTo(geometry.innerWidth, 0);
          expect(geometry.titleLines).toBe(lines);
          expect(geometry.card.top).toBeGreaterThanOrEqual(0);
          // Reachability checks scroll; initial geometry must precede them.
          await expectTonightLayout(page, card, testInfo, 'initial-controls');
          await expectHomeHandoffsReachable(page);
        });
      }
    });
  }

  for (const appLocale of ['en', 'fr'] as const) {
    test.describe(`Cookbook planned (${appLocale})`, () => {
      test.use({ appLocale });
      for (const photo of ['light', 'dark', 'failed'] as const) {
        test(`${photo} photograph and image recovery`, async ({ page }, testInfo) => {
          test.setTimeout(90_000);
          await page.setViewportSize({ width: 390, height: 844 });
          const name =
            appLocale === 'fr' ? 'Saumon et légumes du jardin' : 'Salmon with garden vegetables';
          const source = `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`;
          await page.route(
            (url) => url.pathname.endsWith('/hero'),
            async (route) => {
              if (photo === 'failed' && !route.request().url().includes('renewed'))
                await route.fulfill({ status: 404, body: '' });
              else
                await route.fulfill({
                  path: `e2e/fixtures/cookbook-${photo === 'dark' ? 'dark' : 'light'}.jpg`,
                  contentType: 'image/jpeg',
                });
            }
          );
          const schedule = builders.scheduleDays();
          const recipe = builders.scheduleRecipe({
            id: MOCK_IDS.RECIPE_LASAGNA,
            name,
            image: source,
            totalTime: 'PT25M',
            ingredients: ['Salmon', 'Green beans'],
          });
          schedule.days.find((day) => day.date === toDateStr(currentMonday()))!.plan =
            builders.supperPlan({
              recipe,
              status: 0,
            });
          await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
          await page.route(
            (url) => url.pathname.endsWith('/api/schedule'),
            async (route) => {
              if (route.request().method() === 'GET')
                await route.fulfill({ json: { data: schedule } });
              else await route.fallback();
            }
          );
          await page.goto('/home');
          const card = page.getByTestId('tonight-menu-card');
          await expect(card.getByRole('heading', { name })).toBeVisible();
          if (photo === 'failed') {
            await expect(card.locator('img')).toHaveCount(0);
            await expect(page.getByTestId('cook-mode-btn')).toBeVisible();
            await page.screenshot({
              path: testInfo.outputPath('failed-image.png'),
              fullPage: true,
            });
            await page.evaluate(
              (slot) => {
                (window as any).__sseSource.dispatchEvent(
                  new MessageEvent('slot_updated', { data: JSON.stringify(slot) })
                );
              },
              {
                date: toDateStr(currentMonday()),
                plan: builders.supperPlan({
                  recipe: builders.scheduleRecipe({
                    id: MOCK_IDS.RECIPE_TACOS,
                    name: 'Fresh supper',
                    image: `/api/recipes/${MOCK_IDS.RECIPE_TACOS}/hero?renewed`,
                  }),
                  status: 0,
                }),
                status: 0,
              }
            );
            await expect(card.locator('img')).toBeVisible();
          } else {
            await expect
              .poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
              .toBeGreaterThan(100);
            for (const [width, height] of [
              [320, 844],
              [390, 844],
              [412, 915],
              [820, 1180],
              [1180, 820],
            ] as const) {
              await page.setViewportSize({ width, height });
              for (const growth of [1, 2]) {
                await card.evaluate(
                  (node, scale) =>
                    node.querySelectorAll<HTMLElement>('*').forEach((el) => {
                      el.dataset.layoutFont ??= getComputedStyle(el).fontSize;
                      el.style.fontSize = `${parseFloat(el.dataset.layoutFont) * scale}px`;
                    }),
                  growth
                );
                await expectTonightLayout(
                  page,
                  card,
                  testInfo,
                  `photo-${photo}-${width}-${growth}`
                );
              }
            }
          }
        });
      }
    });
  }

  for (const appLocale of ['en', 'fr'] as const) {
    test.describe(`duration units (${appLocale})`, () => {
      test.use({ appLocale });
      test('omits an unknown planned duration while keeping meal actions', async ({ page }) => {
        await page.setViewportSize({ width: 393, height: 852 });
        const recipe = builders.scheduleRecipe({
          id: MOCK_IDS.RECIPE_LASAGNA,
          name: 'Synthetic supper without time',
          image: '',
          totalTime: null,
        });
        const today = toDateStr(currentMonday());
        if (!today) throw new Error('Expected today date string');
        await mockSseWithSlotUpdate(page, {
          date: today,
          recipe,
          status: 0,
        });
        await page.goto('/home');
        const card = page.getByTestId('tonight-menu-card');
        await expect(card).toContainText('Synthetic supper without time');
        await expect(card).not.toContainText(appLocale === 'fr' ? 'PRÊT EN' : 'READY IN');
        await expect(card.getByTestId('cook-mode-btn')).toBeVisible();
        await expect(card.getByTestId('skip-tonight-btn')).toBeVisible();
      });
      for (const [device, viewport] of [
        ['iPad', { width: 820, height: 1180 }],
        ['iPhone', { width: 390, height: 844 }],
        ['Pixel', { width: 412, height: 915 }],
      ] as const) {
        test(`preserves six hours on ${device}`, async ({ page }, testInfo) => {
          await page.setViewportSize(viewport);
          const recipe = builders.scheduleRecipe({
            id: MOCK_IDS.RECIPE_LASAGNA,
            name: 'Synthetic slow supper',
            image: '',
            totalTime: 'PT6H',
          });
          const today = toDateStr(currentMonday());
          if (!today) throw new Error('Expected today date string');
          await mockSseWithSlotUpdate(page, {
            date: today,
            recipe,
            status: 0,
          });
          await page.goto('/home');
          const card = page.getByTestId('tonight-menu-card');
          const badge = card.getByText(`${appLocale === 'fr' ? 'PRÊT EN' : 'READY IN'} 6H`, {
            exact: true,
          });
          await expect(badge).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          const bounds = await badge.boundingBox();
          expect(bounds).not.toBeNull();
          expect(bounds!.x).toBeGreaterThanOrEqual(0);
          expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
          await testInfo.attach(`${device}-${appLocale}-duration`, {
            body: await page.screenshot({ animations: 'disabled' }),
            contentType: 'image/png',
          });
        });
      }
    });
  }

  for (const appLocale of ['en', 'fr'] as const) {
    test.describe(`Tonight card layout (${appLocale})`, () => {
      test.use({ appLocale });
      for (const details of ['long', 'empty'] as const) {
        test(`planned ${details} front and details reflow and reachability`, async ({
          page,
        }, testInfo) => {
          test.setTimeout(90_000);
          const name =
            appLocale === 'fr'
              ? 'Gratin familial de légumes rôtis avec pommes de terre et sauce crémeuse aux fines herbes'
              : 'Family roasted vegetable supper with potatoes and a creamy garden herb sauce';
          await page.route(
            (url) => url.pathname.endsWith(`/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`),
            async (route) => {
              await route.fulfill({
                json: {
                  recipe: builders.recipe({
                    id: MOCK_IDS.RECIPE_LASAGNA,
                    name,
                    imageUrl: '',
                    description: details === 'long' ? name.repeat(3) : '',
                    ingredients: details === 'long' ? [name, name] : [],
                  }),
                  updatedAt: new Date().toISOString(),
                },
              });
            }
          );
          const schedule = builders.scheduleDays();
          schedule.days.find((day) => day.date === toDateStr(currentMonday()))!.plan =
            builders.supperPlan({
              recipe: builders.scheduleRecipe({
                id: MOCK_IDS.RECIPE_LASAGNA,
                name,
                image: '',
                totalTime: 'PT6H',
                description: details === 'long' ? name.repeat(3) : '',
                ingredients: details === 'long' ? [name, name] : [],
              }),
              status: 0,
            });
          await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
          await page.route(
            (url) =>
              url.pathname.endsWith('/api/schedule') && url.searchParams.get('weekOffset') === '0',
            async (route) => {
              if (route.request().method() === 'GET')
                await route.fulfill({ json: { data: schedule } });
              else await route.fallback();
            }
          );
          await page.goto('/home');
          const card = page.getByTestId('tonight-menu-card');
          await expect(card).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          const sizes = [
            [320, 844],
            [390, 844],
            [412, 915],
            [820, 1180],
            [1180, 820],
          ] as const;
          for (const [width, height] of sizes) {
            await page.setViewportSize({ width, height });
            for (const growth of [1, 2]) {
              // Change text only in this fixture; preserve app zoom policy and image geometry.
              await card.evaluate((node, scale) => {
                node.querySelectorAll<HTMLElement>('*').forEach((el) => {
                  const initial = el.dataset.layoutFont ?? getComputedStyle(el).fontSize;
                  el.dataset.layoutFont = initial;
                  el.style.fontSize = `${parseFloat(initial) * scale}px`;
                });
              }, growth);
              for (const face of ['front', 'details']) {
                if (face === 'details') {
                  await page.getByTestId('tonight-ingredients-toggle').click();
                  await card.evaluate((node, scale) => {
                    node.querySelectorAll<HTMLElement>('*').forEach((el) => {
                      const initial = el.dataset.layoutFont ?? getComputedStyle(el).fontSize;
                      el.dataset.layoutFont = initial;
                      el.style.fontSize = `${parseFloat(initial) * scale}px`;
                    });
                  }, growth);
                }
                await expectTonightLayout(page, card, testInfo, `card-${width}-${growth}-${face}`);
                if (width === 320 && growth === 1 && face === 'details')
                  await recordTonightControlStates(page, card, testInfo);
              }
              await page.getByTestId('tonight-ingredients-toggle').click(); // Collapse before the next case.
            }
          }
        });
      }
    });
  }

  test('Shows tonight menu card when recipe is planned', async ({ page }) => {
    const monday = currentMonday();
    const today = toDateStr(monday);
    if (!today) throw new Error('Expected today date string');
    const lasagnaRecipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'Test Lasagna',
      image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
    });

    // Override SSE to seed todayStore with the recipe deterministically.
    // Without this, the SSE `connected` (empty schedule) races against sync() (GET schedule)
    // and can reset todayStore.currentRecipe to null, hiding the menu card.
    await mockSseWithSlotUpdate(page, { date: today, recipe: lasagnaRecipe, status: 0 });

    // 1. Mock schedule with a planned recipe for today
    await page.route(
      (url) => url.pathname.includes('/api/schedule') && url.searchParams.get('weekOffset') === '0',
      async (route) => {
        if (route.request().method() === 'GET') {
          // Use builders to ensure contract compliance
          const days = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(monday);
            d.setUTCDate(monday.getUTCDate() + i);
            const dateStr = toDateStr(d);

            return {
              date: dateStr,
              status: 0,
              recipe: lasagnaRecipe,
            };
          });

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { ...builders.scheduleDays(), weekOffset: 0, days } }),
          });
        } else {
          await route.continue();
        }
      }
    );

    await page.goto('/home');

    // Wait for loader to disappear
    await expect(page.getByTestId('home-loader')).not.toBeVisible();

    // Verify Menu Card is shown
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Test Lasagna' }).first()).toBeVisible();
  });

  // SSE-16: slot_updated → TonightMenuCard appears without navigation or poll
  // The schedule REST endpoint returns an EMPTY schedule (no recipe for today) so the
  // store loads with no recipe. The SSE `slot_updated` push then assigns the recipe.
  // The card must appear from the SSE event — not from a poll or a second REST fetch.
  // Proof: the REST endpoint is a one-shot empty response; no subsequent GET is mocked
  // to return a recipe, so any TonightMenuCard that appears must come from SSE alone.
  test('SSE slot_updated for today → TonightMenuCard appears without navigation or poll', async ({
    page,
  }) => {
    const monday = currentMonday();
    const today = toDateStr(monday); // fixed test Monday: 2026-05-04
    if (!today) throw new Error('Expected today date string');

    const recipe = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name: 'SSE Lasagna',
      image: `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`,
    });

    // Override the SSE stream to emit connected (empty schedule) + slot_updated for today.
    // Registered before setupCommonRoutes so LIFO gives this mock priority.
    await mockSseWithSlotUpdate(page, { date: today, recipe, status: 0 });

    // Return an empty schedule from REST — no recipe for today.
    // This means the loader clears (isLoading → false) but TonightPivotCard renders,
    // not TonightMenuCard. The SSE slot_updated then pushes the recipe, which must
    // flip the card to TonightMenuCard without any further REST fetch.
    await page.route(
      (url) => url.pathname === '/api/schedule',
      async (route) => {
        if (route.request().method() === 'GET') {
          const days = Array.from({ length: 7 }, (_, i) => {
            const d = new Date(monday);
            d.setUTCDate(monday.getUTCDate() + i);
            return {
              day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
              date: toDateStr(d),
              recipe: null,
              status: 0,
            };
          });
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: { ...builders.scheduleDays(), weekOffset: 0, locked: false, status: 0, days },
            }),
          });
        } else {
          await route.continue();
        }
      }
    );

    await page.goto('/home');

    // Wait for the loader to clear — REST returned empty schedule, so isLoading → false.
    await expect(page.getByTestId('home-loader')).not.toBeVisible({ timeout: 5_000 });

    // At this point TonightPivotCard is visible (no recipe from REST).
    // The SSE slot_updated event fires and applyServerUpdate sets currentRecipe.
    // TonightMenuCard must appear — driven by SSE, not by a poll or second REST fetch.
    await expect(page.getByTestId('tonight-menu-card')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByRole('heading', { name: 'SSE Lasagna' }).first()).toBeVisible();
  });

  // B5: "Take Out" with no recipe writes status:3 to backend and hides pivot card
});
