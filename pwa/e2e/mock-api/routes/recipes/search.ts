import type { MockCommonContext } from '../../context';
import { FILTER_MAIN_IDS, mockSearchMode } from '../../plan-helpers';

export async function registerRecipeSearchRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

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
}
