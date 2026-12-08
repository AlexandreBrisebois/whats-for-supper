import { builders } from '../../../../src/testing/builders';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';

export async function registerRecipeMediaRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

  // POST /api/recipes/describe
  await page.route('**/api/recipes/describe', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name?: string; description?: string };
      await ctx.fulfill(route, {
        status: 202,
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
    } else {
      await route.fallback();
    }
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
    } else {
      await route.fallback();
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

  // POST /api/recipes/capture-url
  await page.route('**/api/recipes/capture-url', async (route) => {
    if (route.request().method() === 'POST') {
      await ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: MOCK_IDS.RECIPE_LASAGNA } }),
      });
    } else {
      await route.fallback();
    }
  });

  // POST /api/recipes/capture-pdf
  await page.route('**/api/recipes/capture-pdf', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const reject = (status: number, message: string) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ status, message }),
      });
    const memberId = request.headers()['x-family-member-id'];
    if (!memberId || ![MOCK_IDS.MEMBER_ALEX, MOCK_IDS.MEMBER_JORDAN].includes(memberId))
      return reject(400, 'An established family member is required.');
    const contentType = request.headers()['content-type'];
    if (!contentType?.startsWith('multipart/form-data')) return reject(415, 'Choose a PDF file.');
    try {
      const payload = request.postDataBuffer();
      const form = await new Response(payload ? new Uint8Array(payload) : null, {
        headers: { 'content-type': contentType },
      }).formData();
      const files = [...form.values()].filter((value) => typeof value !== 'string');
      const file = form.get('file');
      if (
        files.length !== 1 ||
        !file ||
        typeof file === 'string' ||
        form.getAll('file').length !== 1
      )
        return reject(400, 'Choose exactly one PDF.');
      if (file.size > 20971520) return reject(413, 'Choose a PDF up to 20 MiB.');
      if (!file.size) return reject(400, 'Choose a PDF file.');
      if (
        !file.name.toLowerCase().endsWith('.pdf') ||
        file.type.toLowerCase() !== 'application/pdf'
      )
        return reject(415, 'Choose a PDF file.');
      if (
        [...form.keys()].some((key) => !['file', 'rating', 'notes'].includes(key)) ||
        form.getAll('rating').length > 1 ||
        form.getAll('notes').length > 1
      )
        return reject(400, 'The upload metadata is invalid.');
      const raw = form.get('rating');
      if (
        raw !== null &&
        (typeof raw !== 'string' ||
          !/^[+-]?\d+$/.test(raw.trim()) ||
          Number(raw) < 0 ||
          Number(raw) > 3)
      )
        return reject(400, 'Choose a rating between 0 and 3.');
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: MOCK_IDS.RECIPE_LASAGNA } }),
      });
    } catch {
      return reject(400, 'The upload form is invalid.');
    }
  });
}
