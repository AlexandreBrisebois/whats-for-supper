import { expect, type Page } from '../fixtures';
import type { ScheduleDays } from '../../src/lib/api/generated/models';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  mockNonCookingSchedule,
  planHeadlineRecipe,
  setupCommonRoutes,
  toDateStr,
} from '../mock-api';

export async function setupPlannerBeforeEach(page: Page, baseURL?: string) {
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

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: readScheduleFixture() }),
      });
    }
  );

  await page.goto('/planner');
  await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });
}

export function dragWeek() {
  const schedule = builders.scheduleDays() as unknown as ScheduleDays;
  schedule.days = schedule.days!.map((day, index) => {
    const recipe =
      index < 3
        ? builders.scheduleRecipe({
            id: index === 1 ? MOCK_IDS.RECIPE_TACOS : MOCK_IDS.RECIPE_LASAGNA,
            name: ['Monday Lasagna', 'Tuesday Tacos', 'Repeated Lasagna'][index],
          })
        : null;
    return {
      ...day,
      status: 0,
      plan: builders.supperPlan({ recipe, status: 0 }),
    };
  });
  return schedule;
}

export async function openDragWeek(page: import('@playwright/test').Page, schedule = dragWeek()) {
  await page.clock.setSystemTime(new Date('2026-05-04T12:00:00Z'));
  await page.setViewportSize({ width: 900, height: 1100 });
  await mockNonCookingSchedule(page, schedule);
  const moves: Array<{ fromIndex: number; toIndex: number; recipeId: string }> = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/schedule/move')
      moves.push(request.postDataJSON());
  });
  await page.reload();
  await expect(page.getByTestId('day-card-0')).toContainText('Monday Lasagna');
  await expect(page.getByTestId('reorder-group').locator('..')).toHaveCSS('transform', 'none');
  return { schedule, moves };
}

export async function heldMouse(page: import('@playwright/test').Page, index = 0) {
  const handle = page.getByTestId(`day-card-${index}`).getByTestId('planner-drag-handle');
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(handle).toHaveAttribute('data-grabbed', 'true');
  return {
    handle,
    over: async (to: number) => {
      const row = page.getByTestId(`day-card-${to}`);
      const target = (await row.boundingBox())!;
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, {
        steps: 15,
      });
      return row;
    },
  };
}

export async function liveWeek(page: import('@playwright/test').Page, schedule: unknown) {
  await page.evaluate((schedule) => {
    (window as any).__sseSource.dispatchEvent(
      new MessageEvent('week_updated', {
        data: JSON.stringify({ schedule }),
      })
    );
  }, schedule);
}

// Compute current week's Monday at noon UTC — avoids timezone rollback

export async function collapseDevelopmentBadge(page: import('@playwright/test').Page) {
  const devBadge = page.getByRole('button', { name: 'Collapse issues badge' });
  if (await devBadge.isVisible()) await devBadge.click();
}

// Sample the real raster with only the measured foreground made transparent.
// This retains glass blur, underlying blobs, active fills and adjacent surfaces.
export async function renderedContrast(locator: import('@playwright/test').Locator) {
  await locator.evaluate((el) =>
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  );
  const page = locator.page();
  const original = await locator.evaluate((element) => {
    const node = element as HTMLElement;
    const color = getComputedStyle(node).color;
    const style = node.getAttribute('style');
    let opacity = 1;
    for (let ancestor: Element | null = node; ancestor; ancestor = ancestor.parentElement)
      opacity *= Number(getComputedStyle(ancestor).opacity);
    node.style.setProperty('transition', 'none', 'important');
    node.style.setProperty('color', 'transparent', 'important');
    return { color, style, opacity };
  });
  const box = (await locator.boundingBox())!;
  const raster = (await page.screenshot()).toString('base64');
  await locator.evaluate((element, style) => {
    if (style === null) element.removeAttribute('style');
    else element.setAttribute('style', style);
  }, original.style);
  return page.evaluate(
    async ({ raster, box, color, opacity }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${raster}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const luminance = (rgb: number[]) =>
        rgb
          .map((v) => {
            v /= 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          })
          .reduce((sum, v, i) => sum + v * ([0.2126, 0.7152, 0.0722][i] ?? 0), 0);
      const sample = document.createElement('canvas').getContext('2d')!;
      sample.fillStyle = color;
      sample.fillRect(0, 0, 1, 1);
      const foreground = [...sample.getImageData(0, 0, 1, 1).data];
      foreground[3] = (foreground[3] ?? 0) * opacity;
      let ratio = Infinity;
      let background: number[] = [];
      for (
        let y = Math.ceil(box.y + 1);
        y < Math.min(canvas.height, box.y + box.height - 1);
        y += 2
      ) {
        for (
          let x = Math.ceil(box.x + 1);
          x < Math.min(canvas.width, box.x + box.width - 1);
          x += 2
        ) {
          const bg = [...context.getImageData(x, y, 1, 1).data].slice(0, 3);
          const alpha = foreground[3] ?? 0;
          const fg = foreground
            .slice(0, 3)
            .map((v, i) => (v * alpha) / 255 + (bg[i] ?? 0) * (1 - alpha / 255));
          const a = luminance(fg),
            b = luminance(bg);
          const current = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (current < ratio) {
            ratio = current;
            background = bg;
          }
        }
      }
      return { ratio, foreground, background, color };
    },
    { raster, box, color: original.color, opacity: original.opacity }
  );
}
