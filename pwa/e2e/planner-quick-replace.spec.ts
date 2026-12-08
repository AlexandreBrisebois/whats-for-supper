import { test, expect } from './fixtures';
import type { ScheduleDays } from '../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  planHeadlineRecipe,
  setupCommonRoutes,
  mockNonCookingSchedule,
} from './mock-api';

// These flows use the shared stateful handlers, independently of the legacy fixtures above.
test.describe('Quick Replace relative next week', () => {
  test.beforeEach(async ({ page, baseURL }) => {
    await page.clock.setFixedTime(new Date('2026-10-14T12:00:00Z'));
    await setupCommonRoutes(
      page,
      builders.deploymentCalendar({
        today: '2026-10-14',
        currentWeekStartDate: '2026-10-12',
        referenceWeekStartDate: '2026-10-12',
        capturedAtUtc: '2026-10-14T12:00:00Z',
        nextDayAtUtc: '2026-10-15T00:00:00Z',
      })
    );
    await page
      .context()
      .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! }]);
    await page.goto('/onboarding');
    await page.evaluate(async (id) => {
      await fetch('/api/schedule/assign?referenceWeekStartDate=2026-10-12', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ weekOffset: 1, dayIndex: 2, recipeId: id }),
      });
    }, MOCK_IDS.RECIPE_CHICKEN);
    await page.route('**/api/schedule/fill-the-gap**', (route) =>
      route.fulfill({
        json: { data: [builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CARBONARA })] },
      })
    );
  });

  test('saves the old meal in week two before replacing week one and survives reload', async ({
    page,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let deferComplete = false;
    let deferrals = 0;
    let replacements = 0;
    await page.route('**/api/schedule/move**', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      deferrals++;
      const url = new URL(route.request().url());
      expect(url.searchParams.get('referenceWeekStartDate')).toBe('2026-10-12');
      expect(route.request().postDataJSON()).toEqual({
        weekOffset: 1,
        fromIndex: 2,
        sourceDate: '2026-10-21',
        recipeId: MOCK_IDS.RECIPE_CHICKEN,
        intent: 'defer',
        targetWeekOffset: 2,
      });
      await gate;
      deferComplete = true;
      await route.fallback();
    });
    await page.route('**/api/schedule/assign**', async (route) => {
      expect(deferComplete).toBe(true);
      expect(route.request().postDataJSON()).toMatchObject({
        weekOffset: 1,
        dayIndex: 2,
        recipeId: MOCK_IDS.RECIPE_CARBONARA,
      });
      expect(new URL(route.request().url()).searchParams.get('referenceWeekStartDate')).toBe(
        '2026-10-12'
      );
      replacements++;
      await route.fallback();
    });
    await page.goto('/planner?weekOffset=1');
    await expect(page.getByTestId('day-card-2')).toContainText('Chicken');
    await page.getByTestId('day-card-2').getByTestId('change-recipe-button').click();
    await page.getByTestId('pivot-quick-find').click();
    await page.getByTestId('quick-find-select').click();
    await page.evaluate((id) => {
      (window as any).__sseSource.addEventListener('week_updated', (event: MessageEvent) => {
        const schedule = JSON.parse(event.data).schedule;
        if (schedule.weekOffset === 1 && schedule.days[2]?.plan?.dishes?.[0]?.recipe?.id === id)
          (window as any).__replacementSnapshot = true;
      });
    }, MOCK_IDS.RECIPE_CARBONARA);
    const pending = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === '/api/schedule/move' &&
        request.postDataJSON()?.intent === 'defer'
    );
    await page.getByRole('button', { name: /Save for Next Week/ }).click();
    await pending;
    await expect(page.getByTestId('replacement-feedback')).toHaveAttribute('role', 'status');
    await expect(page.getByTestId('recovery-close')).toBeDisabled();
    await page.getByTestId('recovery-close').dispatchEvent('click');
    expect(deferrals).toBe(1);
    expect(replacements).toBe(0);
    release();
    await expect(page.getByTestId('day-card-2')).toContainText(
      builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CARBONARA }).name!
    );
    await page.waitForFunction(() => (window as any).__replacementSnapshot === true);
    await page.reload();
    await expect(page.getByTestId('day-card-2')).toContainText(
      builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CARBONARA }).name!
    );
    await expect(page.getByTestId('day-card-0')).not.toContainText('Chicken');
    await expect(page.getByTestId('day-card-1')).not.toContainText('Chicken');
    await page.getByTestId('next-week').click();
    await expect(
      page.getByTestId('day-card-0').and(page.locator('[data-date="2026-10-26"]'))
    ).toContainText('Chicken');
    await page.reload();
    await expect(
      page.getByTestId('day-card-0').and(page.locator('[data-date="2026-10-26"]'))
    ).toContainText('Chicken');
    expect(replacements).toBe(1);
  });

  for (const failure of ['defer', 'replacement'] as const) {
    test(`${failure} rejection preserves recovery and retry does not repeat completed defer`, async ({
      page,
    }) => {
      let deferrals = 0;
      let assignments = 0;
      await page.route('**/api/schedule/move**', async (route) => {
        if (
          route.request().method() !== 'POST' ||
          route.request().postDataJSON()?.intent !== 'defer'
        )
          return route.fallback();
        deferrals++;
        if (failure === 'defer')
          return route.fulfill({ status: 409, json: { message: 'Cannot defer' } });
        await route.fallback();
      });
      await page.route('**/api/schedule/assign**', async (route) => {
        assignments++;
        if (assignments === 1)
          return route.fulfill({ status: 500, json: { message: 'Assignment failed' } });
        await route.fallback();
      });
      await page.goto('/planner?weekOffset=1');
      await page.getByTestId('day-card-2').getByTestId('change-recipe-button').click();
      await page.getByTestId('pivot-quick-find').click();
      await page.getByTestId('quick-find-select').click();
      await page.getByRole('button', { name: /Save for Next Week/ }).click();
      await expect(
        page.getByText(
          failure === 'defer'
            ? /Your plan on .* changed before anything was saved/
            : "Your original meal was updated. Your new meal wasn't saved."
        )
      ).toBeVisible();
      expect(deferrals).toBe(1);
      expect(assignments).toBe(failure === 'defer' ? 0 : 1);
      if (failure === 'defer') {
        await expect(page.getByTestId('day-card-2')).toContainText('Chicken');
      } else {
        await page.getByTestId('recovery-retry-save').click();
        await expect(page.getByTestId('day-card-2')).toContainText(
          builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CARBONARA }).name!
        );
        expect(assignments).toBe(2);
        expect(deferrals).toBe(1);
        const destination = await page.evaluate(
          async () =>
            (
              await (
                await fetch('/api/schedule?weekOffset=2&referenceWeekStartDate=2026-10-12')
              ).json()
            ).data
        );
        expect(
          destination.days.filter(
            (day: any) => day.plan?.dishes?.[0]?.recipe?.id === MOCK_IDS.RECIPE_CHICKEN
          )
        ).toHaveLength(1);
      }
    });
  }
});

for (const locale of ['fr', 'en'] as const) {
  test.describe(`Planner state labels ${locale}`, () => {
    test.use({ appLocale: locale });
    test('shows Suggestions copy at narrow mobile width and retains the selected day', async ({
      page,
      baseURL,
    }, testInfo) => {
      await page.setViewportSize({ width: 320, height: 740 });
      await setupCommonRoutes(page);
      await page
        .context()
        .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! }]);
      const schedule = builders.scheduleDays() as unknown as ScheduleDays;
      schedule.days = schedule.days!.map((day, index) => ({
        ...day,
        status: 0,
        nonCooking: null,
        recipe: index === 0 ? builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_LASAGNA }) : null,
      }));
      await mockNonCookingSchedule(page, schedule);
      await page.goto('/planner');
      for (const dayIndex of [1, 0]) {
        const card = page.getByTestId(`day-card-${dayIndex}`);
        await card
          .getByTestId(dayIndex === 0 ? 'change-recipe-button' : 'plan-meal-button')
          .click();
        const entry = page.getByTestId('pivot-quick-find');
        await expect(entry.getByText('Suggestions', { exact: true })).toBeVisible();
        const supporting = entry.locator('p');
        await expect(supporting).toHaveText(
          locale === 'fr'
            ? 'Parcourez jusqu’à 5 suggestions de recettes'
            : 'Browse up to 5 recipe suggestions'
        );
        await expect(page.getByTestId('pivot-search-library')).toContainText(
          locale === 'fr' ? 'Chercher dans la bibliothèque' : 'Search library'
        );
        await expect(page.getByTestId('pivot-sheet')).toHaveCSS('opacity', '1');
        await expect(page.getByTestId('pivot-sheet')).toHaveCSS('transform', 'none');
        await entry.scrollIntoViewIfNeeded();
        await expect(supporting).toBeVisible();
        expect(
          await supporting.evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
          )
        ).toBe(true);
        await page.screenshot({
          path: testInfo.outputPath(`suggestions-entry-${locale}-${dayIndex}.png`),
        });
        const request = page.waitForRequest((req) =>
          new URL(req.url()).pathname.includes('fill-the-gap')
        );
        await entry.click();
        const url = new URL((await request).url());
        expect(url.searchParams.get('weekOffset')).toBe('0');
        await expect(
          page.getByTestId('quick-find-modal').getByTestId('quick-find-search-library')
        ).toHaveAttribute('href', new RegExp(`addToDay=${dayIndex}&weekOffset=0`));
        const heading = page
          .getByTestId('quick-find-modal')
          .getByText('Suggestions', { exact: true });
        await expect(heading).toBeVisible();
        await expect(page.getByTestId('quick-find-modal')).toHaveCSS('opacity', '1');
        await expect(page.getByTestId('quick-find-modal')).toHaveCSS('transform', 'none');
        expect(
          await heading.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth;
          })
        ).toBe(true);
        await page.screenshot({
          path: testInfo.outputPath(`suggestions-modal-${locale}-${dayIndex}.png`),
        });
        await page.getByTestId('quick-find-close').click();
        await expect(page.getByTestId('quick-find-modal')).not.toBeVisible();
        if (dayIndex === 0) {
          const expectedName = planHeadlineRecipe(schedule.days?.[0]?.plan)?.name;
          if (!expectedName) throw new Error('Expected day 0 recipe name');
          await expect(card).toContainText(expectedName);
        }
      }
    });
    for (const count of [1, 2, 12]) {
      test(`localizes saved and pending recipe badges with ${count} votes at 200% text`, async ({
        page,
        baseURL,
      }) => {
        await setupCommonRoutes(page);
        await page
          .context()
          .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseURL! }]);
        const schedule = builders.scheduleDays() as unknown as ScheduleDays;
        schedule.days = schedule.days!.map((day, index) => ({
          ...day,
          status: index === 4 ? 3 : 0,
          nonCooking: index === 4 ? { kind: 'order_in' } : null,
          recipe:
            index === 0
              ? builders.scheduleRecipe({ voteCount: 0 })
              : index === 2
                ? builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CARBONARA, voteCount: count })
                : index === 3
                  ? builders.scheduleRecipe({ voteCount: undefined })
                  : null,
        }));
        schedule.status = 1;
        schedule.votingRoundId = MOCK_IDS.VOTING_ROUND;
        const defaults = {
          weekOffset: 0,
          weekStartDate: schedule.weekStartDate,
          familySize: 3,
          consensusThreshold: 2,
          preSelectedRecipes: [
            {
              recipeId: MOCK_IDS.RECIPE_TACOS,
              name: 'Street Tacos',
              voteCount: count,
              familySize: 3,
              unanimousVote: false,
              dayIndex: 1,
              isLocked: false,
            },
          ],
          openSlots: [],
          consensusRecipesCount: 1,
        };
        await mockNonCookingSchedule(page, schedule);
        await page.route('**/api/discovery/session', (route) =>
          route.fulfill({
            json: {
              data: {
                incarnationId: MOCK_IDS.MEMBER_TEST,
                revision: 1,
                roundId: MOCK_IDS.VOTING_ROUND,
                weekStartDate: schedule.weekStartDate,
                phase: 'collecting',
                requiredSlots: 3,
                coveredSlots: 1,
                candidateCount: 1,
                smartDefaults: defaults,
              },
            },
          })
        );
        await page.route('**/api/schedule/*/smart-defaults**', async (route) => {
          if (route.request().method() !== 'GET') return route.fallback();
          await route.fulfill({ json: { data: defaults } });
        });
        const assignments: string[] = [];
        page.on('request', (request) => {
          if (
            new URL(request.url()).pathname === '/api/schedule/assign' &&
            request.method() === 'POST'
          )
            assignments.push(request.url());
        });
        await page.setViewportSize({ width: 320, height: 900 });
        await page.goto('/planner');
        const chosen = locale === 'fr' ? 'Choisie' : 'Chosen';
        const votes =
          locale === 'en' ? `${count} voted` : `${count} ${count === 1 ? 'vote' : 'votes'}`;
        for (const [index, label] of [
          [0, chosen],
          [1, votes],
          [2, votes],
          [3, chosen],
        ] as const) {
          await expect(page.getByTestId(`day-card-${index}`).getByTestId('vote-count')).toHaveText(
            label
          );
        }
        await page.evaluate(() => {
          const sizes = Array.from(document.querySelectorAll<HTMLElement>('body *')).map(
            (node) => ({ node, size: parseFloat(getComputedStyle(node).fontSize) })
          );
          for (const { node, size } of sizes) node.style.fontSize = `${size * 2}px`;
        });
        for (const index of [0, 1, 2, 3]) {
          const row = page.getByTestId(`day-card-${index}`);
          const badge = row.getByTestId('vote-count');
          await badge.scrollIntoViewIfNeeded();
          await expect(badge).toBeVisible();
          expect(await badge.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
          const bounds = await badge.boundingBox();
          expect(bounds!.x).toBeGreaterThanOrEqual(0);
          expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
          for (const target of [
            row.getByTestId('recipe-name'),
            row.getByTestId('planner-drag-handle'),
            ...(index === 1 ? [] : [row.getByTestId('change-recipe-button')]),
          ]) {
            await target.scrollIntoViewIfNeeded();
            await expect(target).toBeVisible();
            const a = (await badge.boundingBox())!;
            const z = (await target.boundingBox())!;
            expect(
              a.x >= z.x + z.width ||
                z.x >= a.x + a.width ||
                a.y >= z.y + z.height ||
                z.y >= a.y + a.height
            ).toBe(true);
            if ((await target.getAttribute('data-testid')) !== 'recipe-name')
              await target.click({ trial: true });
          }
        }
        await expect(
          page.getByTestId('day-card-1').getByTestId('change-recipe-button')
        ).toHaveCount(0);
        await expect(page.getByTestId('day-card-4').getByTestId('vote-count')).toHaveCount(0);
        await expect(
          page.getByTestId('day-card-4').getByTestId('non-cooking-indicator')
        ).toBeVisible();
        await expect(page.getByTestId('day-card-5').getByTestId('plan-meal-button')).toBeVisible();
        const reread = await page.evaluate(
          async () =>
            (
              await (
                await fetch('/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04')
              ).json()
            ).data
        );
        expect(reread.days[1].plan.kind).toBe('empty');
        expect(planHeadlineRecipe(reread.days[0].plan)?.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
        expect(planHeadlineRecipe(reread.days[2].plan)?.id).toBe(MOCK_IDS.RECIPE_CARBONARA);
        expect(assignments).toEqual([]);
        await page.getByTestId('day-card-2').getByTestId('change-recipe-button').click();
        await expect(page.getByTestId('pivot-quick-find')).toBeVisible();
      });
    }
  });
}
