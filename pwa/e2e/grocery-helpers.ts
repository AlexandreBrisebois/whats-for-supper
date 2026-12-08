import { expect } from '@playwright/test';
import {
  MOCK_IDS,
  builders,
  currentMonday,
  toDateStr,
  setupCommonRoutes,
  mockSseWithConnectedSchedule,
} from './mock-api';

export async function setupGroceryPage(
  page: import('@playwright/test').Page,
  options: { empty?: boolean; milk?: boolean } = {}
) {
  const baseUrl = process.env.BASE_URL || 'http://127.0.0.1:3000';
  await page
    .context()
    .addCookies([{ name: 'x-family-member-id', value: MOCK_IDS.MEMBER_ALEX, url: baseUrl }]);

  const { groceryRows } = await setupCommonRoutes(page);

  // Override schedule to return a week with one recipe that has known ingredients
  const monday = currentMonday();
  const GROCERY_INGREDIENTS = options.empty
    ? []
    : options.milk
      ? ['Milk']
      : ['Pasta', 'Beef', 'Tomato Sauce', 'Cheese'];
  const GROCERY_SECTION_MAP: Record<string, string> = {
    Milk: 'Dairy & Eggs',
    Pasta: 'Pantry',
    Beef: 'Meat',
    'Tomato Sauce': 'Pantry',
    Cheese: 'Dairy & Eggs',
  };
  const categoryOverrides: Record<string, string> = {};
  const groceryExtras: Array<Record<string, unknown>> = [];
  const weekStartForOffset = (offset: number) => {
    const date = new Date('2026-05-04T12:00:00Z');
    date.setUTCDate(date.getUTCDate() + offset * 7);
    return toDateStr(date);
  };
  const currentGroceryItems = () =>
    builders.groceryItems(
      GROCERY_INGREDIENTS,
      Object.fromEntries(
        Object.entries(GROCERY_SECTION_MAP).map(([name, section]) => [
          name,
          categoryOverrides[name.toLowerCase().replace(/\s+/g, '_')] ?? section,
        ])
      )
    );
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setUTCDate(monday.getUTCDate() + i);
    return {
      day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
      date: toDateStr(d),
      recipe:
        i === 0 && !options.empty
          ? builders.scheduleRecipe({
              id: MOCK_IDS.RECIPE_LASAGNA,
              name: 'Homemade Lasagna',
              ingredients: GROCERY_INGREDIENTS,
            })
          : null,
      status: 0,
    };
  });

  await page.route(
    (url) => url.pathname === '/api/schedule',
    async (route) => {
      if (route.request().method() === 'GET') {
        const offset = Number(new URL(route.request().url()).searchParams.get('weekOffset') ?? 0);
        const selectedWeekStartDate = weekStartForOffset(offset);
        const selectedDays = days.map((day) => {
          const date = new Date(`${day.date}T12:00:00Z`);
          date.setUTCDate(date.getUTCDate() + offset * 7);
          return { ...day, date: toDateStr(date) };
        });
        const selectedExtras =
          offset === 0
            ? groceryExtras
            : offset > 0
              ? groceryExtras.filter((extra) => extra.checked !== true)
              : offset === -1
                ? [
                    {
                      id: '33333333-3333-4333-8333-333333333333',
                      lineageId: '33333333-3333-4333-8333-333333333333',
                      name: 'Toilet paper',
                      normalizedKey: 'toilet paper',
                      grocerySection: 'Grocery',
                      checked: true,
                      occurrenceWeekStartDate: selectedWeekStartDate,
                      readOnly: true,
                      source: 'extra',
                      version: 1,
                    },
                  ]
                : [];
        const data = {
          weekOffset: offset,
          calendar: builders.deploymentCalendar(),
          weekStartDate: selectedWeekStartDate,
          locked: false,
          status: 0,
          days: selectedDays,
          groceryItems: currentGroceryItems(),
          groceryExtras: selectedExtras,
        };
        groceryRows.decorate(data);
        await route.fulfill({ status: 200, json: { data } });
      } else {
        await route.fallback();
      }
    }
  );
  await page.route(
    (url) => /^\/api\/grocery-extras\/[^/]+$/.test(url.pathname),
    async (route) => {
      const id = new URL(route.request().url()).pathname.split('/').at(-1);
      const index = groceryExtras.findIndex((extra) => extra.id === id);
      if (index < 0) return route.fulfill({ status: 404 });
      if (route.request().method() === 'DELETE') {
        groceryExtras.splice(index, 1);
        return route.fulfill({ status: 204 });
      }
      if (route.request().method() !== 'PATCH') return route.fallback();
      const change = route.request().postDataJSON() as Record<string, unknown>;
      const current = groceryExtras[index];
      if (!current) throw new Error(`Expected grocery extra at index ${index}`);
      const updated = {
        ...current,
        ...Object.fromEntries(
          ['name', 'checked', 'grocerySection']
            .filter((key) => change[key] !== undefined)
            .map((key) => [key, change[key]])
        ),
        version: Number(current.version) + 1,
      };
      groceryExtras[index] = updated;
      await route.fulfill({ status: 200, json: updated });
    }
  );

  await page.route('**/api/ingredients/*/category', async (route) => {
    const normalizedKey = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').at(-2) ?? ''
    );
    const body = route.request().postDataJSON() as { grocerySection?: string };
    if (body.grocerySection) categoryOverrides[normalizedKey] = body.grocerySection;
    await route.fulfill({ status: 204 });
  });

  await page.route(
    (url) => url.pathname === '/api/grocery-extras',
    async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as {
        clientId: string;
        name: string;
        weekStartDate: string;
      };
      const extra = {
        id: body.clientId,
        lineageId: body.clientId,
        name: body.name.trim(),
        normalizedKey: body.name.trim().toLowerCase(),
        grocerySection: 'Grocery',
        checked: false,
        occurrenceWeekStartDate: body.weekStartDate,
        readOnly: false,
        source: 'extra',
        version: 1,
      };
      groceryExtras.push(extra);
      await route.fulfill({ status: 201, json: extra });
    }
  );

  const connected = {
    weekOffset: 0,
    calendar: builders.deploymentCalendar(),
    weekStartDate: '2026-05-04',
    locked: false,
    status: 0,
    days,
    groceryItems: currentGroceryItems(),
    groceryExtras,
  };
  groceryRows.decorate(connected);
  await mockSseWithConnectedSchedule(page, connected as any);

  await page.goto('/planner');
  await expect(page.getByTestId('day-card-0')).toBeVisible({ timeout: 10_000 });

  // Switch to the grocery tab
  await page.getByTestId('grocery-tab').click();
  await expect(page.getByTestId('grocery-checklist')).toBeVisible({ timeout: 10_000 });
  if (!options.empty && !options.milk)
    await expect(page.getByTestId('aisle-section-Meat')).toBeVisible();

  return { categoryOverrides, groceryExtras, groceryRows };
}
