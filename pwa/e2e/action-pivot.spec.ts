import { test, expect, type Page } from './fixtures';
import { setMemberCookie } from './helpers/auth';
import { MOCK_IDS, builders, setupCommonRoutes } from './mock-api';

async function setupActionPivotRoutes(
  page: Page,
  baseURL: string | undefined,
  calendar?: ReturnType<typeof builders.deploymentCalendar>
) {
  await setupCommonRoutes(page, calendar, { sseMode: 'connected-once' });
  await setMemberCookie(page, MOCK_IDS.MEMBER_ALEX, { baseUrl: baseURL });

  await page.route('**/api/recipes/search', async (route) => {
    const body = route.request().postDataJSON();
    if (body?.query === 'lasagna' || body?.query === '') {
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
                reasons: [{ source: 'AI', label: 'Matches your craving' }],
              },
            ],
            appliedFilters: {},
            searchMode: 'explicit',
            resultPath: 'lexical-only',
          },
        }),
      });
    } else {
      await route.fallback();
    }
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
          }),
        }),
      });
    } else {
      await route.fallback();
    }
  });
}

test.describe('Recipe Action Pivot', () => {
  test('Search flow: explicitly choosing occupied Tonight reveals recovery', async ({
    page,
    baseURL,
  }) => {
    await setupActionPivotRoutes(page, baseURL);
    await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'));
    const todayIndex = 2;

    await page.route(
      (url) => url.pathname === '/api/schedule' && url.searchParams.get('weekOffset') === '0',
      async (route) => {
        const days = Array.from({ length: 7 }, (_, dayIndex) => ({
          day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][dayIndex],
          date: `2026-05-${String(11 + dayIndex).padStart(2, '0')}`,
          plan: builders.supperPlan({
            recipe:
              dayIndex === todayIndex
                ? builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CHICKEN })
                : null,
            status: 0,
          }),
          status: 0,
        }));

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              weekOffset: 0,
              weekStartDate: '2026-05-11',
              calendar: builders.deploymentCalendar({
                today: '2026-05-13',
                capturedAtUtc: '2026-05-13T12:00:00Z',
                currentWeekStartDate: '2026-05-11',
                referenceWeekStartDate: '2026-05-11',
                nextDayAtUtc: '2026-05-14T00:00:00Z',
              }),
              locked: false,
              status: 0,
              days,
            },
          }),
        });
      }
    );

    await page.goto('/recipes?focus=search');
    await page.getByTestId('recipe-search-input').fill('lasagna');
    await page.getByTestId('recipe-search-input').press('Enter');
    await page.getByTestId('stack-card-front').click();
    await page.getByTestId('action-change-day').click();
    await page.getByTestId('planning-day-2').click();
    await page.getByTestId('add-or-replace-replace').click();

    await expect(page.getByTestId('recipe-detail-sheet')).not.toBeVisible();
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();
  });

  test('Quick Replace in Planner: Search retains the selected date through assignment', async ({
    page,
    baseURL,
  }) => {
    await setupActionPivotRoutes(page, baseURL);
    const suggestion = builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LIST_01,
      name: 'Suggestion 1',
    });
    const fillGapParams: string[] = [];
    await page.route('**/api/schedule/fill-the-gap**', async (route) => {
      fillGapParams.push(
        new URL(route.request().url()).searchParams.get('referenceWeekStartDate') ?? ''
      );
      await route.fulfill({ json: { data: [suggestion] } });
    });

    await page.goto('/onboarding');
    await page.evaluate(async (recipeId) => {
      const response = await fetch('/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 1, dayIndex: 1, recipeId }),
      });
      if (!response.ok) throw new Error('Could not seed replacement slot');
    }, MOCK_IDS.RECIPE_CHICKEN);
    await page.goto('/planner?weekOffset=1&referenceWeekStartDate=2026-05-04');
    await expect(page.getByTestId('day-card-1')).toContainText('Chicken');
    const changeRecipeButton = page.getByTestId('day-card-1').getByTestId('change-recipe-button');
    await expect(changeRecipeButton).toBeVisible();
    await expect
      .poll(() =>
        changeRecipeButton.evaluate((el) => {
          let node: Element | null = el;
          while (node) {
            const style = getComputedStyle(node);
            if (Number(style.opacity) < 0.99 || style.transform !== 'none') return false;
            node = node.parentElement;
          }
          return true;
        })
      )
      .toBe(true);
    await changeRecipeButton.click();
    await expect(page.getByTestId('pivot-sheet').getByRole('time')).toHaveAttribute(
      'datetime',
      '2026-05-12'
    );
    await page.getByTestId('pivot-quick-find').click();
    await expect.poll(() => fillGapParams).toContain('2026-05-04');

    const modal = page.getByTestId('quick-find-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading', { name: suggestion.name!, exact: true })).toBeVisible();
    await page.getByTestId('quick-find-next').click();

    const searchLibraryLink = page.getByTestId('quick-find-search-library');
    await expect(searchLibraryLink).toHaveAttribute(
      'href',
      '/recipes?focus=search&addToDay=1&weekOffset=1&referenceWeekStartDate=2026-05-04'
    );
    await expect(page.getByTestId('quick-find-select')).toBeDisabled();
    await searchLibraryLink.click();
    await expect(page).toHaveURL(
      /\/recipes\?focus=search&addToDay=1&weekOffset=1&referenceWeekStartDate=2026-05-04/
    );
    await expect(page.getByTestId('planning-mode-banner')).toBeVisible();
    await expect(page.getByTestId('planning-mode-banner')).toContainText(/Choosing for Tuesday/i);
    await page.getByTestId('recipe-search-input').fill('lasagna');
    await page.getByTestId('recipe-search-input').press('Enter');
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('action-add-to-day')).toHaveText(/Plan for Tuesday/);
    await page.getByTestId('action-add-to-day').click();
    await expect(page.getByTestId('recovery-dialog-title')).toBeVisible();
    const assignment = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/assign'
    );
    await page.getByTestId('recovery-action-drop').click();
    const request = await assignment;
    expect(request.postDataJSON()).toMatchObject({
      weekOffset: 1,
      dayIndex: 1,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    expect(new URL(request.url()).searchParams.get('referenceWeekStartDate')).toBe('2026-05-04');
    await expect(page).toHaveURL(
      /\/planner\?(?:success=1&)?dayIndex=1&weekOffset=1&referenceWeekStartDate=2026-05-04/
    );
    await expect(page.getByTestId('day-card-1')).toContainText(
      builders.recipe({ id: MOCK_IDS.RECIPE_LASAGNA }).name!
    );
  });

  test('Search flow: recommendation includes an empty deployment-local Tonight', async ({
    page,
    baseURL,
  }) => {
    await setupActionPivotRoutes(
      page,
      baseURL,
      builders.deploymentCalendar({
        today: '2026-05-13',
        capturedAtUtc: '2026-05-13T12:00:00Z',
        currentWeekStartDate: '2026-05-11',
        referenceWeekStartDate: '2026-05-11',
        nextDayAtUtc: '2026-05-14T00:00:00Z',
      })
    );
    await page.clock.setFixedTime(new Date('2026-05-13T12:00:00Z'));

    await page.goto('/recipes?focus=search');
    await page.getByTestId('recipe-search-input').fill('lasagna');
    await page.getByTestId('recipe-search-input').press('Enter');
    await expect(page.getByTestId('browse-all-loader')).not.toBeVisible();
    await page.getByTestId('stack-card-front').click();
    await expect(page.getByTestId('action-cook-this')).toHaveCount(0);

    const assignment = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && new URL(request.url()).pathname === '/api/schedule/assign'
    );
    await expect(page.getByTestId('action-add-to-day')).toContainText('May 13');
    await page.getByTestId('action-add-to-day').click();
    const request = await assignment;
    expect(request.postDataJSON()).toMatchObject({
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    expect(new URL(request.url()).searchParams.get('referenceWeekStartDate')).toBe('2026-05-11');

    await expect(page).toHaveURL(/\/planner\?(?:success=1&)?dayIndex=/);
    await expect(page).toHaveURL(/dayIndex=2/);
    await expect(page).toHaveURL(/weekOffset=0/);
  });
});
