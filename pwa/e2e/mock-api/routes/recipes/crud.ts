import { randomUUID } from 'node:crypto';
import { type RecipeDto } from '../../../../src/lib/api/generated/models/index';
import { builders } from '../../../../src/testing/builders';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';
import type { MockHostingOccasion } from '../../hosting/types';
import type { HostingHelpers } from '../../hosting/helpers';
import { FIXED_E2E_TIMESTAMP } from '../../schedule/plans';
import { structuredRecipePatchIsValid } from '../../recipes/structured-content-input';
import { applyStructuredEditorPatch } from '../../recipes/structured-editor';

const BUILT_IN_FOCUSES = ['beef', 'poultry', 'pork', 'fish', 'pasta'] as const;
const MEAT_OR_FISH_FOCUSES = new Set(['beef', 'poultry', 'pork', 'fish']);

export async function registerRecipeCrudRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  const purgedIds = new Set<string>();

  await page.route(
    (url) => url.pathname.endsWith('/api/recipes'),
    async (route) => {
      const url = new URL(route.request().url());
      const order = url.searchParams.get('order');
      const requestedPage = Number(url.searchParams.get('page') ?? '1');

      if (route.request().method() === 'POST') {
        let processingPace: string | null = null;
        let imageCount = 1;
        const contentType = route.request().headers()['content-type'] ?? '';
        if (contentType.startsWith('multipart/form-data')) {
          try {
            const payload = route.request().postDataBuffer();
            const form = await new Response(payload ? new Uint8Array(payload) : null, {
              headers: { 'content-type': contentType },
            }).formData();
            const rawPace = form.get('processingPace');
            if (typeof rawPace === 'string' && rawPace.trim().length > 0) {
              processingPace = rawPace.trim();
            }
            const files = [...form.values()].filter((value) => typeof value !== 'string');
            imageCount = files.length > 0 ? files.length : 1;
          } catch {
            imageCount = 1;
          }
        } else if (contentType.includes('application/json')) {
          const body = route.request().postDataJSON() as { processingPace?: unknown } | null;
          if (typeof body?.processingPace === 'string' && body.processingPace.trim().length > 0) {
            processingPace = body.processingPace.trim();
          }
        }
        if (processingPace !== null && processingPace !== 'fast' && processingPace !== 'economy') {
          return ctx.fulfill(route, {
            status: 400,
            json: { message: 'Invalid processingPace. Expected fast or economy.' },
          });
        }
        const { recipeId } = ctx.recordIntake('photos', processingPace, imageCount);
        await ctx.fulfill(route, {
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ data: { id: recipeId } }),
        });
      } else if (route.request().method() === 'GET') {
        const normalizedOrder = order?.trim().toLowerCase() ?? null;
        if (
          normalizedOrder !== null &&
          normalizedOrder !== 'explore' &&
          normalizedOrder !== 'alphabetical'
        ) {
          return ctx.fulfill(route, {
            status: 400,
            json: { error: 'Invalid order parameter. Allowed values: alphabetical, explore' },
          });
        }
        const suppliedGeneration = url.searchParams.get('historyGeneration');
        if (
          normalizedOrder === 'explore' &&
          ((requestedPage > 1 && !suppliedGeneration) ||
            (suppliedGeneration && suppliedGeneration !== `mock-history-${ctx.historyGeneration}`))
        )
          return ctx.fulfill(route, {
            status: 409,
            json: {
              code: 'history_generation_expired',
              message: 'Recipe order changed. Restart Explore.',
            },
          });
        const isDiscoverableOnly = url.searchParams.get('discoverableOnly') === 'true';
        const sortAlphabetical = <T extends { id?: string | null; name?: string | null }>(
          items: T[]
        ) =>
          [...items].sort((a, b) => {
            const cmp = (a.name ?? '').toLowerCase().localeCompare((b.name ?? '').toLowerCase());
            return cmp !== 0 ? cmp : (a.id ?? '').localeCompare(b.id ?? '');
          });
        if (url.searchParams.get('gotoOnly') === 'true') {
          const membership = new Set(ctx.gotoItems.map((item) => item.recipeId));
          const eligibleRaw = ctx.browseRecipes
            .map((recipe) => ({ ...recipe, ...ctx.recipeUpdates.get(recipe.id!) }))
            .filter(
              (recipe) =>
                membership.has(recipe.id) &&
                recipe.isReady &&
                !recipe.deletedAt &&
                (!isDiscoverableOnly || recipe.isDiscoverable) &&
                (!url.searchParams.get('id') || recipe.id === url.searchParams.get('id')) &&
                (!url.searchParams.get('name') ||
                  recipe.name?.toLowerCase() ===
                    url.searchParams.get('name')!.trim().toLowerCase()) &&
                (!url.searchParams.get('url') ||
                  recipe.sourceUrl?.toLowerCase() ===
                    url.searchParams.get('url')!.trim().toLowerCase())
            );
          const eligible =
            normalizedOrder === 'alphabetical' ? sortAlphabetical(eligibleRaw) : eligibleRaw;
          const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit') ?? 20)));
          return ctx.fulfill(route, {
            json: {
              updatedAt: FIXED_E2E_TIMESTAMP,
              historyGeneration:
                normalizedOrder === 'explore' ? `mock-history-${ctx.historyGeneration}` : undefined,
              recipes: eligible.slice((requestedPage - 1) * limit, requestedPage * limit),
              pagination: { page: requestedPage, limit, total: eligible.length },
            },
          });
        }
        const isBrowseOrder = normalizedOrder === 'explore' || normalizedOrder === 'alphabetical';
        const fallbackRecipes = isBrowseOrder
          ? [
              builders.recipe({
                id: isDiscoverableOnly ? MOCK_IDS.RECIPE_GOTO_STUB : MOCK_IDS.RECIPE_LASAGNA,
                name: isDiscoverableOnly ? 'Discoverable Recipe' : 'Mock Recipe',
              }),
            ]
          : [];
        const orderedRecipes =
          normalizedOrder === 'alphabetical' ? sortAlphabetical(fallbackRecipes) : fallbackRecipes;
        await ctx.fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            recipes: orderedRecipes,
            updatedAt: new Date().toISOString(),
            pagination: { page: 1, limit: 20, total: orderedRecipes.length },
            historyGeneration:
              normalizedOrder === 'explore' ? `mock-history-${ctx.historyGeneration}` : undefined,
          }),
        });
      } else await route.fallback();
    }
  );

  await page.route(
    (url) => url.pathname.endsWith('/api/recipes/library-summary'),
    async (route) => {
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            total: 1,
            neverCooked: 1,
            ratings: { love: 0, like: 0, dislike: 0, unrated: 1 },
          },
        }),
      });
    }
  );

  await page.route('**/api/recipes/*/ingredient-projection*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return ctx.servingMock.ingredientProjection(route);
  });

  await page.route('**/api/recipes/*/ingredient-preview*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return ctx.servingMock.ingredientPreview(route);
  });

  await page.route('**/api/recipes/*', async (route) => {
    if (!/^\/api\/recipes\/[0-9a-f-]{36}$/.test(new URL(route.request().url()).pathname))
      return route.fallback();
    if (route.request().method() === 'DELETE') {
      const id =
        route
          .request()
          .url()
          .match(/\/recipes\/([0-9a-f-]+)$/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;

      const upcomingChosen = [...ctx.hostingOccasions.values()]
        .filter((occ) => occ.status === 'chosen' && occ.supperDate >= ctx.scheduleCalendar.today)
        .sort((a, b) => a.supperDate.localeCompare(b.supperDate));
      for (const occ of upcomingChosen) {
        const dishIdx = occ.dishes.findIndex(
          (d) => d.recipe?.id?.toLowerCase() === id.toLowerCase()
        );
        const isHeadline =
          dishIdx === 0 ||
          (occ.dishes.length === 0 && occ.chosenRecipeId?.toLowerCase() === id.toLowerCase());
        const isSide = dishIdx > 0;
        if (isHeadline || isSide) {
          const title = hosting.hostingDisplayTitle(occ.title);
          const shortDate = hosting.formatHostingShortDate(occ.supperDate);
          const occasionRole = isHeadline ? 'headline' : 'side';
          const message = isHeadline
            ? `Used for ${title} on ${shortDate} — change the dish first.`
            : `Used for ${title} on ${shortDate} — remove it in Planner first.`;
          return ctx.fulfill(route, {
            status: 409,
            json: {
              errorCode: 'RECIPE_ASSIGNED_TO_PLANNER',
              message,
              assignedDays: [occ.supperDate],
              occasionId: occ.id,
              occasionTitle: title,
              occasionRole,
            },
          });
        }
      }

      const deletedAt = new Date();
      ctx.recipeUpdates.set(id, { ...ctx.recipeUpdates.get(id), deletedAt });

      const healedOccasions: MockHostingOccasion[] = [];
      for (const occ of ctx.hostingOccasions.values()) {
        if (
          occ.status === 'open' &&
          occ.shortlist.some((item) => item.recipeId.toLowerCase() === id.toLowerCase())
        ) {
          occ.version++;
          ctx.scheduleRevision++;
          hosting.syncHostingScheduleEntry(occ);
          healedOccasions.push(occ);
        }
      }

      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: builders.recipe({ id, deletedAt }),
        }),
      });
      for (const occ of healedOccasions) {
        await hosting.emitHostingUpdated(occ, true);
      }
    } else if (route.request().method() === 'PATCH') {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const changes = route.request().postDataJSON() as Partial<RecipeDto>;
      if (
        (Object.hasOwn(changes, 'ingredientLines') ||
          Object.hasOwn(changes, 'instructionSections')) &&
        !structuredRecipePatchIsValid(changes)
      )
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Invalid structured recipe content. No fields were saved.' },
        });
      if (
        (ctx.recoveryOptions.structuredEditor?.id === id || ctx.importedShares.has(id)) &&
        [
          'ingredientLines',
          'instructionSections',
          'servings',
          'ingredients',
          'recipeInstructions',
        ].some((key) => Object.hasOwn(changes, key))
      ) {
        const current = builders.recipe({ id, ...ctx.recipeUpdates.get(id) });
        const result = applyStructuredEditorPatch(current, changes);
        if (result.status === 200) {
          ctx.recipeUpdates.set(id, result.body.recipe);
          await ctx.servingMock.recipeChanged(id, result.body.recipe);
        }
        return ctx.fulfill(route, { status: result.status, json: result.body });
      }
      if (
        Object.hasOwn(changes, 'ingredientLines') ||
        Object.hasOwn(changes, 'instructionSections') ||
        (Object.hasOwn(changes, 'ingredients') && changes.ingredients != null) ||
        (Object.hasOwn(changes, 'recipeInstructions') && changes.recipeInstructions != null)
      )
        return ctx.fulfill(route, {
          status: 409,
          json: {
            code: 'recipe_content_conflict',
            currentContentRevision: 'legacy.mock-not-activated',
            upgradeRequired: true,
          },
        });
      if (
        Object.hasOwn(changes, 'servings') &&
        (typeof changes.servings !== 'number' ||
          !Number.isInteger(changes.servings) ||
          changes.servings < 1 ||
          changes.servings > 2147483647)
      )
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Servings must be a whole number from 1 to 2147483647.' },
        });
      if (
        changes.isDiscoverable === true &&
        changes.mealTypes?.length &&
        !changes.mealTypes.includes('Supper')
      )
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Choose Supper in meal types before turning on Ask the Family.' },
        });
      const existingRecipe = builders.recipe({ id, ...ctx.recipeUpdates.get(id) });
      const effectiveIsVegetarian = changes.isVegetarian ?? existingRecipe.isVegetarian ?? false;
      let nextFocusesUpdate: { focuses?: string[] | null } = {};
      if (Object.hasOwn(changes, 'focuses') && changes.focuses !== null) {
        if (
          !Array.isArray(changes.focuses) ||
          changes.focuses.some(
            (item) => typeof item !== 'string' || !BUILT_IN_FOCUSES.includes(item as never)
          )
        ) {
          return ctx.fulfill(route, {
            status: 400,
            json: { message: 'Invalid focus identifier.' },
          });
        }
        const normalized = BUILT_IN_FOCUSES.filter(
          (focus) =>
            changes.focuses!.includes(focus as never) &&
            (!effectiveIsVegetarian || !MEAT_OR_FISH_FOCUSES.has(focus))
        );
        nextFocusesUpdate = { focuses: normalized };
      } else if (changes.focuses === null) {
        nextFocusesUpdate = { focuses: existingRecipe.focuses ?? null };
      } else if (changes.isVegetarian === true && Array.isArray(existingRecipe.focuses)) {
        nextFocusesUpdate = {
          focuses: existingRecipe.focuses.filter((focus) => !MEAT_OR_FISH_FOCUSES.has(focus)),
        };
      }
      const normalizedChanges = {
        ...changes,
        ...nextFocusesUpdate,
        ...(Object.hasOwn(changes, 'totalTime')
          ? {
              totalTime:
                typeof changes.totalTime === 'string' && changes.totalTime.trim()
                  ? changes.totalTime.trim()
                  : null,
            }
          : {}),
        ...(changes.isDiscoverable === true ? { inCooldown: false } : {}),
      } as Partial<RecipeDto>;
      ctx.recipeUpdates.set(id, { ...ctx.recipeUpdates.get(id), ...normalizedChanges });
      await ctx.servingMock.recipeChanged(id, normalizedChanges);
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipe: builders.recipe({ id, ...ctx.recipeUpdates.get(id) }),
          updatedAt: new Date().toISOString(),
        }),
      });
    } else if (route.request().method() === 'GET') {
      const id =
        route
          .request()
          .url()
          .match(/\/recipes\/([0-9a-f-]+)$/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
      if (purgedIds.has(id)) {
        return ctx.fulfill(route, {
          status: 404,
          json: { message: 'Recipe not found.' },
        });
      }
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          recipe: builders.recipe({
            id,
            createdAt: new Date(FIXED_E2E_TIMESTAMP),
            ...ctx.recipeUpdates.get(id),
            importIssue: ctx.activeImportIssue,
          }),
          updatedAt: FIXED_E2E_TIMESTAMP,
        }),
      });
    } else await route.fallback();
  });

  await page.route('**/api/recipes/trash', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { items: [] } }),
    });
  });

  await page.route('**/api/recipes/*/restore', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const id =
      route
        .request()
        .url()
        .match(/\/recipes\/([0-9a-f-]+)\/restore/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
    purgedIds.delete(id);
    ctx.recipeUpdates.set(id, { ...ctx.recipeUpdates.get(id), deletedAt: null });
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: builders.recipe({ id, ...ctx.recipeUpdates.get(id) }) }),
    });
  });

  await page.route('**/api/recipes/*/purge', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const id =
      route
        .request()
        .url()
        .match(/\/recipes\/([0-9a-f-]+)\/purge/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
    purgedIds.add(id);
    ctx.recipeUpdates.set(id, {
      ...ctx.recipeUpdates.get(id),
      deletedAt: ctx.recipeUpdates.get(id)?.deletedAt ?? new Date(),
    });
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { purged: true } }),
    });
  });

  await page.route('**/api/recipes/manual', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = (route.request().postDataJSON() ?? {}) as {
      name?: string | null;
      ingredients?: string[] | null;
      steps?: string[] | null;
      servings?: number | null;
      isVegetarian?: boolean | null;
      notes?: string | null;
      sourceUrl?: string | null;
    };
    const id = randomUUID();
    const ingredients = Array.isArray(body.ingredients)
      ? body.ingredients.map((item) => String(item).trim()).filter(Boolean)
      : [];
    const steps = Array.isArray(body.steps)
      ? body.steps.map((item) => String(item).trim()).filter(Boolean)
      : [];
    const created = builders.recipe({
      id,
      name: body.name?.trim() || 'Manual Recipe',
      description: null,
      imageUrl: null,
      heroSource: 'none' as never,
      isReady: true,
      isVegetarian: Boolean(body.isVegetarian),
      servings: body.servings ?? null,
      notes: body.notes ?? null,
      sourceUrl: body.sourceUrl ?? null,
      ingredients,
      recipeInstructions: steps as never,
      imageCount: 0,
      canReimport: Boolean(body.sourceUrl),
    } as Partial<RecipeDto>);
    ctx.recipeUpdates.set(id, created);
    ctx.browseRecipes.unshift(created);
    return ctx.fulfill(route, {
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ data: created }),
    });
  });
}
