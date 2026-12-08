import { expect, type Page } from '../fixtures';
import type { ScheduleDays } from '../../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  planHeadlineRecipe,
  mockSupperServings,
  mockSseWithConnectedSchedule,
  setupCommonRoutes,
} from '../mock-api';

export async function setupHomeRecipeBeforeEach(page: Page) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([
      { name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl, httpOnly: true },
    ]);

  await setupCommonRoutes(page);
}

// Synthetic Home schedules and dated projection reads share one stateful owner.
export async function setupHomeProjection(
  page: Page,
  schedule: ReturnType<typeof builders.scheduleDays>
) {
  for (const day of schedule.days)
    if (planHeadlineRecipe(day.plan)) day.occurrenceId ??= MOCK_IDS.SUPPER_OCCURRENCE;
  await mockSupperServings(page, () => schedule, {
    readFamilyCount: () => 4,
    readRecipe: (id) =>
      builders.recipe({
        id,
        ingredients: schedule.days.find((day) => planHeadlineRecipe(day.plan)?.id === id)
          ? (planHeadlineRecipe(
              schedule.days.find((day) => planHeadlineRecipe(day.plan)?.id === id)!.plan
            )?.ingredients ?? [])
          : [],
      }),
  });
}

/** Use the existing browser schedule/SSE seams, leaving Home SSR reconciliation intact. */
export async function prepareAdaptiveTonight(page: Page, name: string, image = 'loaded') {
  const source = `/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/hero`;
  await page.route(
    (url) => url.pathname.endsWith('/hero'),
    (route) =>
      image === 'failed'
        ? route.fulfill({ status: 404, body: '' })
        : route.fulfill({ path: 'e2e/fixtures/cookbook-light.jpg', contentType: 'image/jpeg' })
  );
  const schedule = builders.scheduleDays();
  schedule.days.find((day) => day.date === toDateStr(currentMonday()))!.plan = builders.supperPlan({
    recipe: builders.scheduleRecipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      name,
      image: image === 'missing' ? '' : source,
      totalTime: 'PT25M',
      ingredients: ['Salmon', 'Green beans'],
    }),
    status: 0,
  });
  await setupHomeProjection(page, schedule);
  await mockSseWithConnectedSchedule(page, schedule as unknown as ScheduleDays);
  await page.route(
    (url) => url.pathname.endsWith('/api/schedule'),
    async (route) => {
      if (route.request().method() === 'GET') await route.fulfill({ json: { data: schedule } });
      else await route.fallback();
    }
  );
  // Closed/unowned session is the ordinary settled fixture, without intervening notices.
  await page.route('**/api/discovery/session', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            data: {
              incarnationId: MOCK_IDS.MEMBER_TEST,
              revision: 1,
              roundId: null,
              weekStartDate: null,
              phase: 'unowned',
              requiredSlots: null,
              coveredSlots: null,
              candidateCount: null,
              smartDefaults: null,
            },
          },
        })
      : route.fallback()
  );
  await page.goto('/home');
  const card = page.getByTestId('tonight-menu-card');
  await expect(card.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.getByTestId('voting-nudge-card')).toHaveCount(0);
  await expect(page.getByTestId('home-voting-status')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  if (image === 'loaded')
    await expect
      .poll(() =>
        card.locator('img').evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)
      )
      .toBe(true);
  else await expect(card.locator('img')).toHaveCount(0);
}

export async function measureAdaptiveTonight(page: Page) {
  return page.getByTestId('tonight-menu-card').evaluate((card) => {
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect();
      return {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
      };
    };
    const image = card.querySelector('img')!;
    const title = card.querySelector('h3')!;
    const shell = card.firstElementChild!;
    const css = getComputedStyle(shell);
    return {
      scrollY,
      photo: rect(image),
      card: rect(card),
      nav: rect(document.querySelector('nav')!),
      innerWidth: shell.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
      titleLines: Math.round(
        title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)
      ),
      labels: ['quick-capture-trigger'].map((id) => {
        const tile = document.querySelector(`[data-testid="${id}"]`)!;
        const label = tile.querySelector('span')!;
        const r = label.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return {
          ...rect(label),
          text: label.textContent,
          hit: hit === label || label.contains(hit),
        };
      }),
    };
  });
}

export async function expectHomeHandoffsReachable(page: Page) {
  for (const id of ['quick-capture-trigger']) {
    const tile = page.getByTestId(id);
    await tile.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const visible = await tile.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const nav = document.querySelector('nav')!.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return r.top >= 0 && r.bottom <= nav.top && (hit === el || el.contains(hit));
    });
    expect(visible).toBe(true);
    await expect(tile).toHaveAccessibleName(/\S/);
  }
}
