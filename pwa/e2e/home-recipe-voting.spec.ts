import { test, expect, type Page } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import { MOCK_IDS, setupCommonRoutes, builders, mockSseWithConnectedSchedule } from './mock-api';

// The app-shell nav medallion owns the shared-session handoff; Home carries no voting UI.
test.describe('Home active voting handoff', () => {
  const round = (week = '2026-05-04', phase = 'collecting', revision = 1) => ({
    incarnationId: MOCK_IDS.MEMBER_TEST,
    revision,
    roundId: MOCK_IDS.VOTING_ROUND,
    weekStartDate: week,
    phase,
    requiredSlots: 3,
    coveredSlots: phase === 'converged' ? 3 : 1,
    candidateCount: 3,
    smartDefaults: {
      familySize: 2,
      consensusThreshold: 2,
      consensusRecipesCount: 3,
      weekOffset: 0,
      weekStartDate: week,
      preSelectedRecipes: [],
      openSlots: [{ dayIndex: 4 }, { dayIndex: 5 }, { dayIndex: 6 }],
    },
  });

  async function prepare(page: Page) {
    await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX);
    await setupCommonRoutes(page);
    await mockSseWithConnectedSchedule(page, builders.scheduleDays(0) as unknown as ScheduleDays);
  }

  const medallion = (page: Page) =>
    page.locator('[data-testid="nav-item-discovery"]:visible').first();

  async function assertNavA11y(page: Page) {
    const rootSelector = '[data-testid="app-bottom-navigation"]';
    await assertCookbookVisualA11y(page, { rootSelector, contrastLevel: 'aa' });
    await page.evaluate(() => {
      document.documentElement.dataset.contrast = 'high';
    });
    await assertCookbookVisualA11y(page, { rootSelector, contrastLevel: 'aaa' });
    await page.evaluate(() => {
      delete document.documentElement.dataset.contrast;
    });
  }

  test('Converged nav medallion preserves absolute week and Planner tab on mobile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await prepare(page);
    const current = round('2026-06-01', 'converged');
    await page.route('**/api/discovery/session', (route) =>
      route.fulfill({ json: { data: current } })
    );
    await page.goto('/home');
    await expect(medallion(page)).toContainText("Menu's in");
    await expect(page.getByText('Your matches are ready to review and save.')).toHaveCount(0);
    await page.getByRole('link', { name: 'Planner', exact: true }).click();
    await page.getByTestId('next-week').click();
    await page.getByTestId('grocery-tab').click();
    await page.goBack();
    await expect(medallion(page)).toContainText("Menu's in");
    await assertNavA11y(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true
    );
    await page.clock.setFixedTime(new Date('2026-06-08T12:00:00Z'));
    const mutations: string[] = [];
    const reads: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()))
        mutations.push(request.url());
      if (new URL(request.url()).pathname === '/api/schedule') reads.push(request.url());
    });
    await medallion(page).focus();
    await expect(medallion(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/planner\?weekOffset=0&referenceWeekStartDate=2026-06-01$/);
    await expect(page.getByTestId('day-card-0')).toBeVisible();
    await expect
      .poll(() =>
        reads.some(
          (url) => new URL(url).searchParams.get('referenceWeekStartDate') === '2026-06-01'
        )
      )
      .toBe(true);
    expect(mutations).toEqual([]);
  });
});
