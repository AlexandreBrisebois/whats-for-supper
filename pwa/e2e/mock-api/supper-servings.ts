import type { Page, Route } from '@playwright/test';
import {
  createServingsRouteHandler,
  createServingsStore,
  type SupperServingsOptions,
} from './supper-servings/overrides';
import { createProjectionHandlers } from './supper-servings/projection';
import { createRefreshHandlers } from './supper-servings/refresh';

export async function refuseDemoManagement(route: Route) {
  return route.fulfill({
    status: 403,
    json: {
      status: 403,
      code: 'DEMO_MANAGEMENT_UNAVAILABLE',
      message:
        'Baseline capture and manual household restores are unavailable in Demo Mode. Demo resets run on the automatic schedule.',
    },
  });
}

/** Stateful serving boundary. Explicit refresh controls let tests model durable work without timers. */
export async function mockSupperServings(
  page: Page,
  scheduleFor: (offset: number, reference: string) => any,
  options: SupperServingsOptions
) {
  const store = createServingsStore(scheduleFor, options);
  const projection = createProjectionHandlers(store);
  const refresh = createRefreshHandlers(page, store, projection);
  const handleServings = createServingsRouteHandler(store, refresh);

  await page.route('**/api/recipes/*', async (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3];
    if (request.method() !== 'PATCH' || !store.known || store.known.id !== id)
      return route.fallback();
    const changes = request.postDataJSON();
    // Let the common handler reject before publishing a mock projection update.
    if (Object.hasOwn(changes, 'ingredientLines') || Object.hasOwn(changes, 'instructionSections'))
      return route.fallback();
    if (
      Object.hasOwn(changes, 'servings') &&
      (!Number.isInteger(changes.servings) || changes.servings < 1 || changes.servings > 2147483647)
    )
      return route.fulfill({
        status: 400,
        json: { message: 'Servings must be a positive whole number.' },
      });
    await route.fallback();
    await refresh.recipeChanged(id, changes);
  });

  await page.route('**/api/recipes/*/ingredient-preview*', projection.ingredientPreview);
  await page.route('**/api/recipes/*/ingredient-projection*', projection.ingredientProjection);
  await refresh.registerGroceryRoutes();
  await page.route('**/api/schedule/servings*', handleServings);
  await page.route('**/api/schedule/servings/refresh*', handleServings);

  return {
    captureSnapshot: store.captureSnapshot,
    restoreSnapshot: store.restoreSnapshot,
    membershipChanged: refresh.membershipChanged,
    preparationContext: projection.preparationContext,
    recipeChanged: refresh.recipeChanged,
    ingredientProjection: projection.ingredientProjection,
    ingredientPreview: projection.ingredientPreview,
    calendarChanged: refresh.calendarChanged,
    finishRefresh: refresh.finishRefresh,
    decorateSchedule: store.decorateGrocery,
    syncHostingDate: store.syncHostingDate,
  };
}
