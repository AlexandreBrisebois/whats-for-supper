import { test, expect } from './fixtures';
import { assertCookbookVisualA11y } from './visual-a11y-contract';
import {
  setupCommonRoutes,
  builders,
  MOCK_IDS,
  mockNonCookingSchedule,
  mockSupperServings,
} from './mock-api';
import { configureUsualInSettings, draftFixture } from './helpers/supper-servings-helpers';

test('past and Cooked portions retain their saved values while usual portions change', async ({
  page,
}) => {
  const { schedule, bodies, control } = await draftFixture(page);
  await page.getByTestId('save-portions').click();
  control.restoreSnapshot({ ...control.captureSnapshot(), savedUsual: 5 });
  schedule.calendar.today = '2026-05-05';
  schedule.days[6].status = 2;
  await page.getByTestId('at-the-table-mode').click();
  const pastRow = page.getByTestId('portion-row-2026-05-04');
  await expect(pastRow.getByTestId('portion-input-2026-05-04')).toHaveCount(0);
  await expect(pastRow.getByTestId('portion-prepared-status-2026-05-04')).toHaveCount(0);
  await expect(pastRow.locator('button')).toHaveCount(0);

  const cookedRow = page.getByTestId('portion-row-2026-05-10');
  await expect(cookedRow.getByTestId('portion-input-2026-05-10')).toHaveCount(0);
  await expect(cookedRow.getByTestId('portion-prepared-status-2026-05-10')).toContainText(
    'Prepared'
  );
  await expect(cookedRow.getByTestId('portion-prepared-count-2026-05-10')).toHaveCount(0);
  await expect(cookedRow.locator('button')).toHaveCount(0);

  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('5');
  const apiState = await page.evaluate(
    async () => (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data
  );
  expect(apiState.days.find((d: any) => d.date === '2026-05-04')).toMatchObject({
    servings: null,
    editable: false,
  });
  expect(apiState.days.find((d: any) => d.date === '2026-05-10')).toMatchObject({
    servings: null,
    editable: false,
  });
  expect(bodies).toHaveLength(0);
});

test('Ask, Nudge and Close voting remain operational without erasing the portions draft', async ({
  page,
}) => {
  const { bodies, schedule } = await draftFixture(page);
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await page.getByTestId('ask-family-cta').click();
  await expect(page.getByTestId('close-voting-btn')).toBeVisible();
  expect(schedule.status).toBe(1);
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  await page.getByTestId('nudge-family-cta').click();
  await expect(page.getByTestId('planner-nudge-dialog')).toBeVisible();
  await page.getByTestId('planner-nudge-close').click();
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  await page.getByTestId('close-voting-btn').click();
  await expect(page.getByTestId('close-voting-btn')).toHaveCount(0);
  expect(schedule.status).toBe(2);
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  expect(bodies).toHaveLength(0);
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(schedule.status).toBe(2);
});

test('confirmed convergence hides Nudge, promotes the Garden close action beside Portions and confirms Menu saved!', async ({
  page,
}) => {
  const { schedule } = await draftFixture(page, { status: 1 });
  schedule.votingRoundId = MOCK_IDS.VOTING_ROUND;
  await page.route(
    (url) => url.pathname === '/api/discovery/session',
    (route) =>
      route.fulfill({
        json: {
          data: {
            incarnationId: MOCK_IDS.MEMBER_TEST,
            revision: 1,
            roundId: MOCK_IDS.VOTING_ROUND,
            weekStartDate: schedule.weekStartDate,
            phase: 'converged',
            requiredSlots: 3,
            coveredSlots: 3,
            candidateCount: 3,
            smartDefaults: { preSelectedRecipes: [], openSlots: [] },
          },
        },
      })
  );
  await page.reload();
  await expect(page.getByTestId('close-voting-btn')).toBeVisible();
  await expect(page.getByTestId('nudge-family-cta')).toHaveCount(0);
  const close = page.getByTestId('close-voting-btn');
  await expect(close).toHaveClass(/bg-garden-fill/);
  await expect(close).toHaveAccessibleName(/Close Voting|Save menu & close voting/);
  // Measure the settled Planner rather than its initial spring's translated frame.
  await expect
    .poll(() =>
      close.evaluate((el) => {
        for (let node: Element | null = el; node; node = node.parentElement)
          if (getComputedStyle(node).transform !== 'none') return false;
        return true;
      })
    )
    .toBe(true);
  const bounds = await close.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await close.click();
  await expect(page.getByTestId('planner-week-finalized')).toHaveText('Menu saved!');
});

test('conflict review exposes newer saved values before explicitly keeping local edits', async ({
  page,
}, info) => {
  const { bodies } = await draftFixture(page, { usual: 4 });
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await page.evaluate(async () => {
    const state = (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data;
    const response = await fetch('/api/schedule/servings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        referenceWeekStartDate: state.referenceWeekStartDate,
        weekOffset: 0,
        expectedVersion: state.version,
        defaultServings: 5,
        days: [{ date: '2026-05-06', servings: 9 }],
      }),
    });
    if (!response.ok) throw new Error('Remote fixture save failed');
  });
  const remoteVersion = await page.evaluate(
    async () => (await (await fetch('/api/schedule/servings?weekOffset=0')).json()).data.version
  );
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('portions-review')).toHaveCount(0);
  await expect(page.getByTestId('portions-saved-review')).toContainText('2026-05-06');
  await expect(page.getByTestId('portions-saved-review')).toContainText('Saved: 9');
  await expect(page.getByTestId('portions-saved-review')).toContainText('Your edits: 6');
  await expect(page.getByTestId('usual-portions')).toHaveCount(0);
  await expect(page.getByTestId('portion-input-2026-05-05')).toHaveValue('5');
  await expect(page.getByTestId('save-portions')).toBeDisabled();
  await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="portions-saved-review"]',
    contrastLevel: 'aa',
  });
  await page.evaluate(() => {
    document.documentElement.dataset.contrast = 'high';
  });
  await assertCookbookVisualA11y(page, {
    rootSelector: '[data-testid="portions-saved-review"]',
    contrastLevel: 'aaa',
  });
  await page.evaluate(() => {
    delete document.documentElement.dataset.contrast;
  });
  await page.setViewportSize({ width: 320, height: 740 });
  await page.evaluate(() => (document.documentElement.style.fontSize = '32px'));
  const recovery = page.getByTestId('portions-saved-review');
  await recovery.scrollIntoViewIfNeeded();
  expect(await recovery.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
  await page.screenshot({
    path: info.outputPath('conflict-review-320-200.png'),
    fullPage: true,
    animations: 'disabled',
    style: 'nextjs-portal{visibility:hidden}',
  });
  await page.getByTestId('portions-save-recovered').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  expect(bodies[2]).toMatchObject({
    expectedVersion: remoteVersion,
    days: [{ date: '2026-05-06', servings: 6 }],
  });
});

test('future-week return control retains a 48px actionable target', async ({ page }) => {
  await draftFixture(page);
  await page.getByTestId('save-portions').click();
  await page.getByTestId('next-week').click();
  const control = page.getByTestId('planner-this-week-pill');
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(48);
  expect(box.width).toBeGreaterThanOrEqual(48);
  await control.click();
  await expect(page).not.toHaveURL(/weekOffset=1/);
});

for (const locale of ['en', 'fr'] as const)
  test.describe(`configured portions ${locale}`, () => {
    test.use({ appLocale: locale });
    test('four usual and Wednesday six stay compact on a phone and reflow with large text', async ({
      page,
    }, info) => {
      await draftFixture(page, { photo: true, usual: 4 });
      await page.getByTestId('portion-input-2026-05-06').fill('6');
      await page.getByTestId('save-portions').click();
      await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
      await page.getByTestId('at-the-table-mode').click();
      await expect(page.getByTestId('portion-input-2026-05-06')).toHaveValue('6');
      await expect(page.getByTestId('portion-input-2026-05-05')).toHaveValue('4');
      await expect(page.getByTestId('usual-portions')).toHaveCount(0);
      const measurements: unknown[] = [];
      for (const [width, height, scale] of [
        [390, 844, 1],
        [320, 740, 2],
        [834, 1112, 1],
      ] as const) {
        await page.setViewportSize({ width, height });
        await page.evaluate(
          (scale) => (document.documentElement.style.fontSize = `${16 * scale}px`),
          scale
        );
        const row = page.getByTestId('portion-row-2026-05-06');
        const measure = await row.evaluate((row) => {
          const date = row.querySelector('time')!;
          const meal = row.querySelector('[data-testid="planner-meal"]')!;
          const photo = meal.querySelector('[aria-label]')!;
          const stepper = row.querySelector('[role="group"]')!;
          const d = date.getBoundingClientRect(),
            p = photo.getBoundingClientRect(),
            s = stepper.getBoundingClientRect();
          return {
            date: date.textContent,
            absoluteDate: date.dateTime,
            fullLabel: date.getAttribute('aria-label'),
            sameLine: Math.abs(p.top - s.top) < 30,
            ordered: d.left <= p.left && p.right <= s.left + 1,
            controls: [...row.querySelectorAll('button,input')].map((el) => {
              const b = el.getBoundingClientRect();
              return {
                left: b.left,
                right: b.right,
                width: b.width,
                height: b.height,
                clipped: el.scrollWidth > el.clientWidth + 1,
              };
            }),
          };
        });
        measurements.push({ width, height, scale, ...measure });
        expect(measure.absoluteDate).toBe('2026-05-06');
        expect(measure.fullLabel).toContain('2026-05-06');
        if (width === 390) {
          expect(measure.sameLine).toBe(true);
          expect(measure.ordered).toBe(true);
        }
        for (const c of measure.controls) {
          expect(c.width).toBeGreaterThanOrEqual(48);
          expect(c.height).toBeGreaterThanOrEqual(48);
          expect(c.left).toBeGreaterThanOrEqual(0);
          expect(c.right).toBeLessThanOrEqual(width);
          expect(c.clipped).toBe(false);
        }
        await page.screenshot({
          path: info.outputPath(`${locale}-configured-${width}-${scale}.png`),
          fullPage: true,
          animations: 'disabled',
          style: 'nextjs-portal{visibility:hidden}',
        });
      }
      await info.attach('configured-layout.json', {
        body: JSON.stringify(measurements, null, 2),
        contentType: 'application/json',
      });
    });
    test('future-week return remains reachable with 48px targets at large text', async ({
      page,
    }, info) => {
      await draftFixture(page);
      await page.getByTestId('save-portions').click();
      for (const scale of [1, 2]) {
        await page.setViewportSize({ width: 320, height: 740 });
        await page.evaluate(
          (scale) => (document.documentElement.style.fontSize = `${16 * scale}px`),
          scale
        );
        await page.getByTestId('next-week').click();
        const pill = page.getByTestId('planner-this-week-pill');
        await expect(pill).toBeVisible();
        await pill.focus();
        await expect(pill).toBeInViewport();
        const b = (await pill.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(48);
        expect(b.width).toBeGreaterThanOrEqual(48);
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width).toBeLessThanOrEqual(320);
        expect(await pill.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
        await page.screenshot({
          path: info.outputPath(`${locale}-return-320-${scale}.png`),
          animations: 'disabled',
          style: 'nextjs-portal{visibility:hidden}',
        });
        await page.keyboard.press('Enter');
        await expect(page).not.toHaveURL(/weekOffset=1/);
      }
    });
  });

test('proposed dated detail uses saved portions and Change day remains read-only', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = 'nextjs-portal{display:none}';
    document.addEventListener('DOMContentLoaded', () => document.head.append(style), {
      once: true,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  const common = await setupCommonRoutes(page);
  await mockNonCookingSchedule(page, builders.scheduleDays() as any);
  await mockSupperServings(
    page,
    (offset, reference) =>
      builders.scheduleDays(
        offset,
        builders.deploymentCalendar({ referenceWeekStartDate: reference })
      ),
    {
      readFamilyCount: common.readFamilyCount,
      knownRecipe: {
        id: MOCK_IDS.RECIPE_CARBONARA,
        basis: 2,
        quantity: 200,
        ingredient: 'pasta',
        unit: 'g',
      },
    }
  );
  await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      json: {
        recipe: builders.recipe({
          id: MOCK_IDS.RECIPE_CARBONARA,
          servings: 2,
          ingredients: ['200 g pasta'],
        }),
        updatedAt: new Date().toISOString(),
      },
    });
  });
  await page.goto('/planner');
  await configureUsualInSettings(page, 4);
  await page.goto('/planner');
  await page.getByTestId('at-the-table-mode').click();
  await page.getByTestId('portion-input-2026-05-08').fill('6');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  const writes: string[] = [];
  page.on('request', (request) => {
    if (
      !['GET', 'HEAD'].includes(request.method()) &&
      /\/api\/(schedule|recipes)/.test(new URL(request.url()).pathname) &&
      !new URL(request.url()).pathname.endsWith('/search')
    )
      writes.push(request.url());
  });
  await page.goto(
    `/recipes?open=${MOCK_IDS.RECIPE_CARBONARA}&addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04`
  );
  await expect(page.getByTestId('recipe-servings')).toHaveText('4 servings');
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('400 g pasta');
  await expect(page.getByTestId('recipe-portion-context')).toHaveCount(0);
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 6');
  await page.getByTestId('action-change-day').click();
  await page.getByTestId('planning-day-4').click();
  await expect(page.getByTestId('recipe-servings')).toHaveText('6 servings');
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('600 g pasta');
  await expect(page.getByTestId('recipe-portion-context')).toHaveCount(0);
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 8');
  await expect(page.getByTestId('recipe-detail-sheet').getByRole('spinbutton')).toHaveCount(0);
  await page.getByTestId('action-gear-menu').click();
  await expect(page.getByTestId('action-original-quantities')).toHaveAccessibleName(
    'View original ingredients'
  );
  await page.getByTestId('action-original-quantities').click();
  await expect(page.getByText('Original recipe: 2 servings', { exact: true })).toBeVisible();
  await expect(page.getByText('200 g pasta', { exact: true })).toBeVisible();
  expect(writes).toEqual([]);
});

test('legacy portions routes save and return without a recipe editing shortcut', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const style = document.createElement('style');
    style.textContent = 'nextjs-portal{display:none}';
    document.addEventListener('DOMContentLoaded', () => document.head.append(style), {
      once: true,
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.context().addCookies([
    {
      name: 'x-family-member-id',
      value: MOCK_IDS.MEMBER_ALEX,
      url: process.env.BASE_URL || 'http://127.0.0.1:3000',
    },
  ]);
  const common = await setupCommonRoutes(page);
  await mockNonCookingSchedule(page, builders.scheduleDays() as any);
  await mockSupperServings(
    page,
    (offset, reference) =>
      builders.scheduleDays(
        offset,
        builders.deploymentCalendar({ referenceWeekStartDate: reference })
      ),
    {
      readFamilyCount: common.readFamilyCount,
      knownRecipe: {
        id: MOCK_IDS.RECIPE_CARBONARA,
        basis: 2,
        quantity: 200,
        ingredient: 'pasta',
        unit: 'g',
      },
    }
  );
  await page.route(`**/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await route.fulfill({
      json: {
        recipe: builders.recipe({
          id: MOCK_IDS.RECIPE_CARBONARA,
          servings: 2,
          ingredients: ['200 g pasta'],
        }),
        updatedAt: new Date().toISOString(),
      },
    });
  });
  await page.goto('/planner');
  await configureUsualInSettings(page, 4);
  await page.goto('/planner');
  await page.getByTestId('at-the-table-mode').click();
  await page.getByTestId('portion-input-2026-05-08').fill('6');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('at-the-table-mode')).toBeVisible();
  const writes: string[] = [];
  page.on('request', (request) => {
    if (
      !['GET', 'HEAD'].includes(request.method()) &&
      /\/api\/(schedule|recipes)/.test(new URL(request.url()).pathname) &&
      !new URL(request.url()).pathname.endsWith('/search')
    )
      writes.push(request.url());
  });
  await page.goto(
    `/recipes?open=${MOCK_IDS.RECIPE_CARBONARA}&addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04`
  );
  await expect(page.getByRole('button', { name: 'Adjust portions', exact: true })).toHaveCount(0);
  await page.goto(
    `/planner?${new URLSearchParams({ planDate: '2026-05-06', weekOffset: '0', referenceWeekStartDate: '2026-05-04', portions: 'true', returnTo: `/recipes?open=${MOCK_IDS.RECIPE_CARBONARA}&addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04` })}`
  );
  await expect(page.getByTestId('portions-editor')).toBeVisible();
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('400 g pasta');
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 6');
  await expect(page.getByRole('button', { name: 'Adjust portions', exact: true })).toHaveCount(0);
  await page.goto(
    `/planner?${new URLSearchParams({ planDate: '2026-05-06', weekOffset: '0', referenceWeekStartDate: '2026-05-04', portions: 'true', returnTo: `/recipes?open=${MOCK_IDS.RECIPE_CARBONARA}&addToDay=2&weekOffset=0&referenceWeekStartDate=2026-05-04` })}`
  );
  await page.getByTestId('portion-input-2026-05-06').fill('6');
  await page.getByTestId('save-portions').click();
  await expect(page.getByTestId('recipe-ingredient-projection')).toContainText('600 g pasta');
  await expect(page.getByTestId('action-add-to-day')).toContainText('May 6');
  expect(writes.filter((url) => !url.includes('/schedule/servings'))).toEqual([]);
});
