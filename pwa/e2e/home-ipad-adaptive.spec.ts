import { test, expect, type Page } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import { setupHomeProjection } from './helpers/home-recipe-helpers';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockSseWithConnectedSchedule,
} from './mock-api';

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '834x1194', width: 834, height: 1194 },
  { name: '1024x768', width: 1024, height: 768 },
] as const;

async function setupPlannedMultiDishHome(page: Page, locale: 'en' | 'fr' = 'en') {
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
  await page.addInitScript((loc) => {
    window.localStorage.setItem('wfs-locale', loc);
  }, locale);
  await setupCommonRoutes(page);

  const schedule = builders.scheduleDays(0);
  const today = toDateStr(currentMonday());
  const day = schedule.days.find((d) => d.date === today)!;
  const mainRecipe = builders.scheduleRecipe({
    id: MOCK_IDS.RECIPE_LASAGNA,
    name: locale === 'fr' ? 'Lasagne maison gratinée' : 'Homemade Lasagna',
    description: locale === 'fr' ? 'Classique du dimanche.' : 'Sunday family classic.',
    ingredients: ['500 g ground beef', '250 g ricotta'],
    image: '',
  });
  const sideRecipe = builders.scheduleRecipe({
    id: MOCK_IDS.RECIPE_LIST_01,
    name: locale === 'fr' ? 'Salade César croquante' : 'Caesar Salad',
    description: 'Crisp romaine.',
    ingredients: ['1 head romaine'],
    image: '',
  });
  day.plan = {
    kind: 'meal',
    dishes: [
      { role: 'main', recipe: mainRecipe, preparation: null },
      { role: 'side', recipe: sideRecipe, preparation: null },
    ],
  } as any;
  day.occurrenceId = MOCK_IDS.SUPPER_OCCURRENCE;
  day.status = 0;

  await setupHomeProjection(page, schedule);
  await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
  await page.route(
    (url) => url.pathname.endsWith('/api/schedule'),
    async (route) => {
      if (route.request().method() === 'GET') await route.fulfill({ json: { data: schedule } });
      else await route.fallback();
    }
  );
  await page.route('**/api/discovery/session', (route) =>
    route.fulfill({
      json: {
        data: {
          incarnationId: MOCK_IDS.MEMBER_TEST,
          revision: 1,
          phase: 'unowned',
          pendingDiscoveryMemberIds: [],
        },
      },
    })
  );
}

test.describe('Era 3 Adaptive iPad Home & Floating Nav Dock', () => {
  test('renders multi-dish spread, floating dock border, Quiet Parity, and AA/AAA a11y across EN/FR viewports', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });

    for (const locale of ['en', 'fr'] as const) {
      await setupPlannedMultiDishHome(page, locale);
      await page.goto('/home');
      await expect(page.getByTestId('tonight-menu-card')).toBeVisible();

      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        await page.evaluate(() => {
          delete document.documentElement.dataset.contrast;
        });
        await page.waitForTimeout(200);
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="tonight-menu-card"]',
          contrastLevel: 'aa',
        });
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="app-bottom-navigation"]',
          contrastLevel: 'aa',
        });

        await page.evaluate(() => {
          document.documentElement.dataset.contrast = 'high';
        });
        await page.waitForTimeout(200);
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="tonight-menu-card"]',
          contrastLevel: 'aaa',
        });
        await assertCookbookVisualA11y(page, {
          rootSelector: '[data-testid="app-bottom-navigation"]',
          contrastLevel: 'aaa',
        });

        if (vp.width === 1024 && vp.height === 768) {
          await page.evaluate(() => {
            delete document.documentElement.dataset.contrast;
          });
          await page.waitForTimeout(200);
          const cookBox = await page.getByTestId('cook-mode-btn').boundingBox();
          const skipBox = await page.getByTestId('skip-tonight-btn').boundingBox();
          const dockBox = await page.getByTestId('app-bottom-navigation').boundingBox();
          expect(cookBox).not.toBeNull();
          expect(skipBox).not.toBeNull();
          expect(dockBox).not.toBeNull();
          expect(cookBox!.y + cookBox!.height).toBeLessThanOrEqual(768);
          expect(skipBox!.y + skipBox!.height).toBeLessThanOrEqual(768);
          expect(cookBox!.y + cookBox!.height).toBeLessThan(dockBox!.y);
          expect(skipBox!.y + skipBox!.height).toBeLessThan(dockBox!.y);

          await page.evaluate(() => {
            document.documentElement.dataset.contrast = 'high';
          });
          await page.waitForTimeout(200);
          const borderWidths = await page.getByTestId('app-bottom-navigation').evaluate((el) => {
            const s = window.getComputedStyle(el);
            return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth];
          });
          expect(borderWidths).toEqual(['1px', '1px', '1px', '1px']);
        }
      }
    }
  });

  test('preserves checked ingredients across Split View / Slide Over resize and guards secondary dish Cook action', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await setupPlannedMultiDishHome(page, 'en');
    await page.goto('/home');

    await expect(page.getByTestId('tonight-prep-headline-name')).toHaveText('Homemade Lasagna');

    const firstCheck = page.getByRole('checkbox').first();
    await expect(firstCheck).toBeVisible();
    await firstCheck.click();
    await expect(firstCheck).toHaveAttribute('aria-checked', 'true');

    await page.setViewportSize({ width: 320, height: 568 });
    await expect(page.getByTestId('tonight-ingredients-toggle')).toBeVisible();
    await expect(page.getByTestId('tonight-ingredients-ready-count')).toContainText('1/2');
    const overflow320 = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1
    );
    expect(overflow320).toBe(false);

    await page.setViewportSize({ width: 768, height: 1024 });
    await expect(page.getByRole('checkbox').first()).toHaveAttribute('aria-checked', 'true');

    await page.getByTestId(`tonight-dish-row-${MOCK_IDS.RECIPE_LIST_01}`).click();
    await expect(page.getByTestId('cooks-mode-overlay')).toHaveCount(0);

    await page.getByTestId(`tonight-dish-cook-${MOCK_IDS.RECIPE_LIST_01}`).click();
    await expect(page.getByTestId('cooks-mode-overlay')).toBeVisible();
  });
});
