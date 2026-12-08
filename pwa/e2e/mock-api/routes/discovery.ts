import { MOCK_IDS } from '../../../src/testing/mock-ids';
import type { MockCommonContext } from '../context';

export async function registerDiscoveryRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  // GET /api/discovery
  await page.route('**/api/discovery*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api/discovery' || route.request().method() !== 'GET') {
      return route.fallback();
    }
    const mealType = url.searchParams.get('mealType')?.trim() || null;
    const cuisine = url.searchParams.get('cuisine')?.trim() || null;
    const memberId = route.request().headers()['x-family-member-id'] ?? MOCK_IDS.MEMBER_ALEX;
    const filtered = ctx.browseRecipes
      .map((recipe) => ({ ...recipe, ...ctx.recipeUpdates.get(recipe.id!) }))
      .filter((recipe) => {
        if (!recipe.isReady || recipe.deletedAt || !recipe.isDiscoverable) return false;
        if (
          ctx.liveVotes.has(`${recipe.id}:${memberId}`) ||
          ctx.liveVotes.has(`${recipe.id}:${memberId.toLowerCase()}`)
        ) {
          return false;
        }
        const supperSuitable =
          (recipe as { supperSuitable?: boolean | null }).supperSuitable ??
          recipe.mealTypes?.includes('Supper') ??
          false;
        if (mealType === 'Supper' && !supperSuitable) return false;
        if (mealType && mealType !== 'Supper' && !recipe.mealTypes?.includes(mealType as any))
          return false;
        if (cuisine && recipe.cuisineType !== cuisine) return false;
        return true;
      });
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: filtered }),
    });
  });

  await page.route('**/api/discovery/session', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    await ctx.fulfill(route, { json: { data: ctx.readSession() } });
  });

  // POST /api/discovery/{id}/vote
  await page.route('**/api/discovery/*/vote', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const recipeId = new URL(route.request().url()).pathname.split('/')[3] ?? '';
    const member = route.request().headers()['x-family-member-id'] ?? MOCK_IDS.MEMBER_ALEX;
    ctx.liveVotes.set(`${recipeId}:${member}`, {
      recipeId,
      vote: route.request().postDataJSON().vote,
    });
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { message: 'Vote recorded' } }),
    });
    await ctx.emitSession();
  });
}
