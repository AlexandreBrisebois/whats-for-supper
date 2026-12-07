import { randomUUID } from 'node:crypto';
import {
  type RecipeDto,
  type RecipeImportIssueRequest,
  RecipeImportIssueReasonObject,
  RecipeImportIssueStatusObject,
  type RecipeShareBundleDto,
  RecipeDto_sourceTypeObject,
  WorkflowInstanceDetailDto_statusObject,
} from '../../../src/lib/api/generated/models/index';
import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import { structuredRecipePatchIsValid } from '../../structured-content-input';
import { applyStructuredEditorPatch } from '../../structured-editor';
import type { MockCommonContext, MockHostingOccasion } from '../context';
import type { HostingHelpers } from '../hosting-helpers';
import { mockFeatureFlags } from '../feature-flags';
import { FILTER_MAIN_IDS, FIXED_E2E_TIMESTAMP, mockSearchMode } from '../plan-helpers';

export async function registerRecipeRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  // GET /api/recipes/library-summary — registered AFTER the wildcard so LIFO gives it priority
  await page.route('**/api/recipes/library-summary', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          total: 3,
          neverCooked: 1,
          ratings: { love: 1, like: 1, dislike: 0, unrated: 1 },
        },
      }),
    });
  });

  // POST /api/recipes/search
  await page.route('**/api/recipes/search', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const request = route.request().postDataJSON();
    const normalizedOrder =
      typeof request.order === 'string' && request.order.trim()
        ? request.order.trim().toLowerCase()
        : null;
    if (
      normalizedOrder !== null &&
      normalizedOrder !== 'alphabetical' &&
      normalizedOrder !== 'explore'
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: { error: 'Invalid order parameter. Allowed values: alphabetical, explore' },
      });
    }
    const searchMode = mockSearchMode(request);
    const filters = request.filters ?? {};
    const canonicalFilters = Object.fromEntries(
      Object.entries(filters)
        .filter(([, value]) => value === true || (Array.isArray(value) && value.length > 0))
        .sort(([left], [right]) => left.localeCompare(right))
    );
    const fingerprint = JSON.stringify({
      query: request.query?.trim() ?? '',
      concepts: (request.preferences?.concepts ?? [])
        .map((value: string) => value.trim())
        .filter(Boolean)
        .sort(),
      filters: canonicalFilters,
      order: normalizedOrder,
      weekOffset: request.weekOffset ?? null,
      dayIndex: request.dayIndex ?? null,
      searchMode,
    });
    const previous = request.continuationToken
      ? ctx.searchContinuations.get(request.continuationToken)
      : null;
    if (request.continuationToken && (!previous || previous.fingerprint !== fingerprint))
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Search changed. Restart from the first page.' },
      });
    const membership = new Set(ctx.gotoItems.map((item) => item.recipeId));
    const reviewOnly = filters.reportedOnly === true || filters.readyToReviewOnly === true;
    const matches = ctx.browseRecipes
      .map((recipe) => ({ ...recipe, ...ctx.recipeUpdates.get(recipe.id!) }))
      .filter(
        (recipe) =>
          (recipe.isReady || (reviewOnly && !request.query?.trim() && recipe.importIssue)) &&
          (filters.readyToReviewOnly === true
            ? recipe.importIssue?.status === 'readyToReview'
            : filters.reportedOnly !== true || !!recipe.importIssue) &&
          !recipe.deletedAt &&
          (filters.gotoOnly !== true || membership.has(recipe.id)) &&
          (filters.discoverableOnly !== true || recipe.isDiscoverable) &&
          (filters.familyFavorite !== true ||
            ((recipe.rating ?? 0) >= 2 && (recipe.isDiscoverable || recipe.notes))) &&
          (!request.query?.trim() ||
            recipe.name?.toLowerCase().includes(request.query.trim().toLowerCase()))
      );
    if (normalizedOrder === 'alphabetical') {
      matches.sort(
        (a, b) =>
          (a.name ?? '').toLowerCase().localeCompare((b.name ?? '').toLowerCase()) ||
          (a.id ?? '').localeCompare(b.id ?? '')
      );
    }
    const byId = new Map(matches.map((recipe) => [recipe.id!, recipe]));
    const ordered = previous
      ? previous.ids.filter((id) => byId.has(id))
      : matches.map((recipe) => recipe.id!);
    const limit = Math.max(1, Math.min(50, request.limit ?? 12));
    const pageIds = ordered.slice(0, limit);
    const remaining = ordered.slice(limit);
    const nextCursor = remaining.length ? `mock-search-${++ctx.searchSequence}` : null;
    if (nextCursor)
      ctx.searchContinuations.set(nextCursor, { fingerprint, ids: remaining, filters, searchMode });
    const result = (id: string) => ({
      ...byId.get(id)!,
      importIssueStatus: byId.get(id)?.importIssue?.status ?? null,
      isPromotionEligible: false,
      reasons: [],
    });
    await ctx.fulfill(route, {
      json: {
        data: {
          results: pageIds.map(result),
          appliedFilters: filters,
          searchMode,
          nextCursor,
          resultPath:
            searchMode === 'discovery' || !request.query?.trim() ? 'browse' : 'lexical-only',
        },
      },
    });
  });

  // GET /api/recipes/search/filters — materialized metadata fallback
  await page.route('**/api/recipes/search/filters', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: null,
        main: [
          { id: FILTER_MAIN_IDS.BEEF, concept: 'beef', label: null },
          { id: FILTER_MAIN_IDS.POULTRY, concept: 'poultry', label: null },
          { id: FILTER_MAIN_IDS.PORK, concept: 'pork', label: null },
          { id: FILTER_MAIN_IDS.FISH, concept: 'fish', label: null },
          { id: FILTER_MAIN_IDS.PASTA, concept: 'pasta', label: null },
          { id: FILTER_MAIN_IDS.VEGETARIAN, concept: 'vegetarian', label: null },
        ],
        mealTypes: [
          'Supper',
          'Lunch',
          'Breakfast',
          'Dessert',
          'Brunch',
          'Snack',
          'Sides',
          'Appetizer',
          'Beverage',
          'Celebration',
          'Holiday',
          'Tradition',
          'Party',
        ],
        cuisines: { promoted: [], all: [] },
      }),
    });
  });

  // POST /api/recipes/describe
  await page.route('**/api/recipes/describe', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name?: string; description?: string };
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: builders.recipe({
            id: MOCK_IDS.RECIPE_GOTO_STUB,
            name: body?.name ?? 'Described Recipe',
            description: body?.description ?? null,
            imageUrl: null,
          }),
        }),
      });
    }
  });

  // GET /api/recipes/import-status
  await page.route('**/api/recipes/import-status', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ importedCount: 0, queueCount: 0, failedCount: 0 }),
    });
  });

  // POST /api/recipes/imports/bulk
  await page.route('**/api/recipes/imports/bulk', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ queuedCount: 0, instanceIds: [] }),
    });
  });

  // GET /api/recipes/{id}/status
  await page.route('**/api/recipes/*/status', async (route) => {
    if (route.request().method() === 'GET') {
      const id =
        route
          .request()
          .url()
          .match(/\/recipes\/([0-9a-f-]+)\/status/)?.[1] ?? MOCK_IDS.RECIPE_GOTO_STUB;
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: {
            id,
            name: 'Mock Recipe',
            status: 'ready',
            imageCount: 1,
          },
        }),
      });
    }
  });

  // GET /api/recipes/{id}/hero
  await page.route('**/api/recipes/*/hero', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
    const hero = ctx.importedShares.get(id)?.hero;
    if (route.request().method() === 'GET' && hero?.base64)
      return ctx.fulfill(route, {
        status: 200,
        contentType: hero.mimeType ?? 'image/jpeg',
        body: Buffer.from(hero.base64, 'base64'),
      });
    await ctx.fulfill(route, { status: 200, contentType: 'image/jpeg', body: Buffer.from([]) });
  });

  // POST /api/recipes/{id}/import
  await page.route('**/api/recipes/*/import', async (route) => {
    if (route.request().method() === 'POST') {
      await ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'queued' }),
      });
    } else {
      await route.fallback();
    }
  });

  // POST /api/recipes/{id}/originals
  await page.route('**/api/recipes/*/originals', async (route) => {
    if (route.request().method() === 'POST') {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const recipe = builders.recipe({ id, ...ctx.recipeUpdates.get(id) });
      const index = recipe.imageCount ?? 0;
      if (index >= 20)
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'A maximum of 20 images may be uploaded per recipe.' },
        });
      ctx.recipeUpdates.set(id, {
        ...ctx.recipeUpdates.get(id),
        imageCount: index + 1,
        images: [...(recipe.images ?? []), index],
      });
      await ctx.fulfill(route, {
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: index } }),
      });
    } else {
      await route.fallback();
    }
  });

  // POST /api/recipes/{id}/hero/regenerate
  await page.route('**/api/recipes/*/hero/regenerate', async (route) => {
    if (route.request().method() === 'POST') {
      await ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'queued' }),
      });
    } else {
      await route.fallback();
    }
  });

  // GET /api/recipes/{id}/share
  await page.route('**/api/recipes/*/share', async (route) => {
    if (route.request().method() === 'GET') {
      const id =
        route
          .request()
          .url()
          .match(/\/recipes\/([0-9a-f-]+)\/share/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
      const recipe = builders.recipe({ id, ...ctx.recipeUpdates.get(id) });
      // Share only text from the same current DTO returned by detail. Explicitly
      // project section/step fields so private IDs and provenance cannot escape.
      const instructions: { name: string | null; itemListElement: { text: string }[] }[] = [];
      let loose: { text: string }[] = [];
      const flush = () => {
        if (!loose.length) return;
        instructions.push({
          name: instructions.length ? 'Additional Steps' : 'Instructions',
          itemListElement: loose,
        });
        loose = [];
      };
      if (recipe.contentSchemaVersion === 2) {
        for (const section of recipe.instructionSections ?? [])
          instructions.push({
            name: section.name ?? null,
            itemListElement: (section.steps ?? []).map((step) => ({ text: step.text ?? '' })),
          });
      } else if (Array.isArray(recipe.recipeInstructions)) {
        for (const value of recipe.recipeInstructions as unknown as (
          | string
          | {
              '@type'?: string;
              name?: string;
              text?: string;
              itemListElement?: { text: string }[];
            }
        )[]) {
          if (typeof value === 'string') loose.push({ text: value });
          else if (value['@type'] === 'HowToSection') {
            flush();
            instructions.push({
              name: value.name ?? null,
              itemListElement: (value.itemListElement ?? []).map((step) => ({ text: step.text })),
            });
          } else if (value.text ?? value.name) loose.push({ text: value.text ?? value.name! });
        }
        flush();
      }
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: builders.recipeShareBundle({
            ...(ctx.importedShares.has(id)
              ? {
                  hero: ctx.importedShares.get(id)!.hero,
                  originals: ctx.importedShares.get(id)!.originals,
                }
              : {}),
            recipe: {
              ...builders.recipeShareBundle().recipe,
              name: recipe.name ?? '',
              description: recipe.description,
              ingredients: recipe.ingredients ?? [],
              instructions,
              sourceUrl: recipe.sourceUrl ?? null,
              cuisineType: recipe.cuisineType ?? null,
              mealTypes: recipe.mealTypes ?? null,
              isSynthesized:
                ctx.importedShares.get(id)?.recipe?.isSynthesized ??
                recipe.sourceType === RecipeDto_sourceTypeObject.Synthesized,
              servings: recipe.servings ?? null,
              notes: null,
              rating: null,
            },
          }),
        }),
      });
    } else {
      await route.fallback();
    }
  });

  // GET /api/recipes/{recipeId}/original/{photoIndex}
  await page.route('**/api/recipes/*/original/*', async (route) => {
    const [, , , id = '', , index] = new URL(route.request().url()).pathname.split('/');
    const original = ctx.importedShares.get(id)?.originals?.[Number(index)];
    if (route.request().method() === 'GET' && original?.base64)
      return ctx.fulfill(route, {
        status: 200,
        contentType: original.mimeType ?? 'image/jpeg',
        body: Buffer.from(original.base64, 'base64'),
      });
    await ctx.fulfill(route, { status: 200, contentType: 'image/jpeg', body: Buffer.from([]) });
  });

  // GET /api/recipes (List) — registered BEFORE **/api/recipes/* to take priority
  await page.route(
    (url) => url.pathname.endsWith('/api/recipes'),
    async (route) => {
      const url = new URL(route.request().url());
      const order = url.searchParams.get('order');
      const requestedPage = Number(url.searchParams.get('page') ?? '1');

      if (route.request().method() === 'POST') {
        await ctx.fulfill(route, {
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            recipe: builders.recipe(),
            updatedAt: new Date().toISOString(),
          }),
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

  // GET /api/recipes/library-summary — registered BEFORE **/api/recipes/* to take priority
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

  // Method-sensitive read-only dated projection. Default household remains unconfigured.
  await page.route('**/api/recipes/*/ingredient-projection*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return ctx.servingMock.ingredientProjection(route);
  });

  await page.route('**/api/recipes/*/ingredient-preview*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return ctx.servingMock.ingredientPreview(route);
  });

  // GET /api/recipes/{id}, PATCH /api/recipes/{id}, DELETE /api/recipes/{id}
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
          json: { message: 'Invalid canonical recipe content. No fields were saved.' },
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
        Object.hasOwn(changes, 'instructionSections')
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
      const normalizedChanges = {
        ...changes,
        ...(Object.hasOwn(changes, 'totalTime')
          ? {
              totalTime:
                typeof changes.totalTime === 'string' && changes.totalTime.trim()
                  ? changes.totalTime.trim()
                  : null,
            }
          : {}),
        ...(changes.isDiscoverable === true ? { inCooldown: false } : {}),
      };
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

  // POST/DELETE /api/recipes/{id}/import-report — registered after the recipe wildcard for priority
  await page.route('**/api/recipes/*/import-report', async (route) => {
    const request = route.request();
    const method = request.method();
    const id =
      request.url().match(/\/recipes\/([0-9a-f-]+)\/import-report/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;

    if (method === 'POST') {
      const body = request.postDataJSON() as RecipeImportIssueRequest;
      const reasons = body.reasons ?? [];
      const note = body.note?.trim() || null;
      const contentOnly =
        reasons.length > 0 &&
        reasons.every(
          (reason) =>
            reason === RecipeImportIssueReasonObject.Ingredients ||
            reason === RecipeImportIssueReasonObject.Steps
        );
      const reimportStarted =
        builders.recipe({ id }).canReimport === true && contentOnly && note !== null;
      ctx.activeImportIssue = {
        reasons,
        note,
        isReimporting: reimportStarted,
        status: RecipeImportIssueStatusObject.Reported,
        reimportFailureMessage: null,
        reimportFailureImportId: null,
        suspectedDuplicateRecipeId: reasons.includes(RecipeImportIssueReasonObject.Duplicate)
          ? (ctx.recipeUpdates.get(id)?.importIssue?.suspectedDuplicateRecipeId ?? null)
          : null,
      };
      ctx.activeImportId = reimportStarted ? MOCK_IDS.PHOTO_NEW : null;
      ctx.importStatusReads = 0;
    } else if (method === 'DELETE') {
      ctx.activeImportIssue = null;
      ctx.activeImportId = null;
    } else {
      await route.fallback();
      return;
    }

    ctx.recipeUpdates.set(id, { ...ctx.recipeUpdates.get(id), importIssue: ctx.activeImportIssue });
    const reportedRecipe = builders.recipe({
      id,
      ...ctx.recipeUpdates.get(id),
      importIssue: ctx.activeImportIssue,
    });
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        updatedAt: FIXED_E2E_TIMESTAMP,
        recipe: reportedRecipe,
        reimportStarted: ctx.activeImportId !== null,
        ...(ctx.activeImportId ? { importId: ctx.activeImportId } : {}),
        reimportLaunchFailed: false,
      }),
    });
  });

  // GET /api/recipe-imports/{importId} — deterministic pending then completed polling.
  await page.route('**/api/recipe-imports/*', async (route) => {
    if (route.request().method() !== 'GET' || ctx.activeImportId === null) {
      await route.fallback();
      return;
    }

    ctx.importStatusReads += 1;
    const completed = ctx.importStatusReads > 1;
    if (completed && ctx.activeImportIssue) {
      ctx.activeImportIssue = {
        ...ctx.activeImportIssue,
        isReimporting: false,
        status: RecipeImportIssueStatusObject.ReadyToReview,
      };
    }

    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: ctx.activeImportId,
        workflowId: 'recipe-import',
        status: completed
          ? WorkflowInstanceDetailDto_statusObject.Completed
          : WorkflowInstanceDetailDto_statusObject.Processing,
        tasks: [],
        createdAt: FIXED_E2E_TIMESTAMP,
        updatedAt: FIXED_E2E_TIMESTAMP,
      }),
    });
  });

  // POST /api/recipes/import-bundle — registered AFTER **/api/recipes/* so LIFO gives it priority
  await page.route('**/api/recipes/import-bundle', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as RecipeShareBundleDto;
      const source = body?.recipe;
      if (
        body?.version !== '1.0' ||
        body.info?.bundleSource !== 'wfs-share' ||
        !source?.name?.trim() ||
        !Array.isArray(source.ingredients) ||
        !source.ingredients.length ||
        !Array.isArray(source.instructions) ||
        !source.instructions.length ||
        !Array.isArray(body.originals) ||
        body.originals.length > 5 ||
        (source.servings != null &&
          (!Number.isInteger(source.servings) ||
            source.servings < 1 ||
            source.servings > 2147483647))
      )
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Malformed or unsupported shared recipe bundle.' },
        });
      let id = body.info.recipeId ?? randomUUID();
      while (ctx.recipeUpdates.has(id) || ctx.browseRecipes.some((recipe) => recipe.id === id))
        id = randomUUID();
      const imported = builders.recipe({
        id,
        name: source.name,
        description: source.description ?? null,
        notes: source.notes ?? null,
        rating: source.rating ?? 0,
        ingredients: [...source.ingredients],
        servings: source.servings ?? null,
        contentSchemaVersion: 2,
        contentRevision: randomUUID(),
        ingredientLines: source.ingredients.map((text) => ({
          id: randomUUID(),
          description: text,
          amount: null,
          amountText: null,
          unit: null,
          scaling: 'proportional',
          package: null,
          shopping: { name: text, foodId: null, mappingRevision: null },
          provenance: {
            origin: 'legacy_unknown',
            sourceRef: null,
            protectedFields: [
              'description',
              'amount',
              'amountText',
              'unit',
              'scaling',
              'package',
              'shopping',
            ],
          },
        })),
        instructionSections: source.instructions.map((section) => ({
          id: randomUUID(),
          name: section.name ?? null,
          steps: (section.itemListElement ?? []).map((step) => ({
            id: randomUUID(),
            text: step.text ?? '',
            textRevision: randomUUID(),
            bindings: [],
          })),
        })),
        recipeInstructions: structuredClone(source.instructions) as any,
        sourceUrl: source.sourceUrl ?? null,
        sourceType: source.sourceUrl
          ? RecipeDto_sourceTypeObject.Url
          : body.originals.length
            ? RecipeDto_sourceTypeObject.Photos
            : RecipeDto_sourceTypeObject.Synthesized,
        canReimport: Boolean(source.sourceUrl || body.originals.length),
        imageUrl: '/api/recipes/' + id + '/hero',
        imageCount: body.originals.length,
        images: body.originals.map((_, index) => index),
        finishedDishIndex: -1,
        cuisineType: source.cuisineType ?? null,
        mealTypes:
          source.mealTypes && source.mealTypes.length > 0
            ? source.mealTypes
            : (() => {
                const legacy = source.category?.trim();
                if (!legacy) return null;
                const normalized = legacy.toLowerCase() === 'dinner' ? 'Supper' : legacy;
                return [normalized as any];
              })(),
        totalTime:
          source.totalTimeMinutes != null && source.totalTimeMinutes > 0
            ? 'PT' + source.totalTimeMinutes + 'M'
            : null,
        isDiscoverable: false,
        isReady: true,
      });
      ctx.recipeUpdates.set(id, imported);
      ctx.importedShares.set(id, structuredClone(body));
      await ctx.fulfill(route, {
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          data: imported,
        }),
      });
    } else {
      await route.fallback();
    }
  });

  // GET /api/recipes/trash — registered AFTER the wildcard so LIFO gives it priority
  await page.route('**/api/recipes/trash', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { items: [] } }),
    });
  });

  // POST /api/recipes/*/restore — registered AFTER the wildcard so LIFO gives it priority
  await page.route('**/api/recipes/*/restore', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: builders.recipe() }),
    });
  });

  // DELETE /api/recipes/*/purge
  await page.route('**/api/recipes/*/purge', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { purged: true } }),
    });
  });

  await mockFeatureFlags(page);

  // POST /api/recipes/capture-url — registered AFTER the wildcard so LIFO gives it priority
  await page.route('**/api/recipes/capture-url', async (route) => {
    if (route.request().method() === 'POST') {
      await ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: MOCK_IDS.RECIPE_LASAGNA } }),
      });
    } else {
      await route.continue();
    }
  });
}
