import { builders } from '../../../../src/testing/builders';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

export async function registerRecipeMediaRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

  await page.route('**/api/recipes/describe', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as {
        name?: string;
        description?: string;
        processingPace?: unknown;
      };
      const rawPace =
        typeof body?.processingPace === 'string' && body.processingPace.trim().length > 0
          ? body.processingPace.trim()
          : null;
      if (rawPace !== null && rawPace !== 'fast' && rawPace !== 'economy') {
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Invalid processingPace. Expected fast or economy.' },
        });
      }
      ctx.recordIntake('describe', rawPace, 0, body?.name ?? 'Described Recipe');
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

  const handleHeroRoute = async (route: Parameters<Parameters<typeof page.route>[1]>[0]) => {
    const method = route.request().method();
    if (method === 'PUT') {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const current = builders.recipe({ id, ...ctx.recipeUpdates.get(id) });
      const updated = {
        ...current,
        imageUrl: `/api/recipes/${id}/hero`,
        heroSource: 'user' as never,
      };
      ctx.recipeUpdates.set(id, updated);
      ctx.heroEtags.set(id, `"hero-user-${Date.now()}"`);
      return ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: updated }),
      });
    }
    if (method !== 'GET') return route.fallback();
    const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
    const etag = ctx.heroEtags.get(id) ?? '"hero-v1"';
    const headers = {
      ETag: etag,
      'Cache-Control': 'public, max-age=60, must-revalidate',
    };
    const ifNoneMatch = route.request().headers()['if-none-match'];
    if (ifNoneMatch && ifNoneMatch === etag) {
      return ctx.fulfill(route, { status: 304, headers, body: Buffer.from([]) });
    }
    const hero = ctx.importedShares.get(id)?.hero;
    if (hero?.base64)
      return ctx.fulfill(route, {
        status: 200,
        headers,
        contentType: hero.mimeType ?? 'image/jpeg',
        body: Buffer.from(hero.base64, 'base64'),
      });
    await ctx.fulfill(route, { status: 200, headers, contentType: 'image/png', body: TINY_PNG });
  };
  await page.route('**/api/recipes/*/hero', handleHeroRoute);
  await page.route('**/api/recipes/*/hero?*', handleHeroRoute);

  await page.route('**/api/recipes/*/ai-fill', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.aiStatus !== 'active') {
      return ctx.fulfill(route, {
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Automatic recipe reading is currently paused.' }),
      });
    }
    return ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ data: { queued: true } }),
    });
  });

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

  await page.route('**/api/recipes/*/hero/regenerate', async (route) => {
    if (route.request().method() === 'POST') {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      if (id) ctx.heroRegenerateRequests.push(id);
      await ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ status: 'queued' }),
      });
    } else {
      await route.fallback();
    }
  });

  await page.route('**/api/recipes/*/original/*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const [, , , id = '', , index] = new URL(route.request().url()).pathname.split('/');
    const original = ctx.importedShares.get(id)?.originals?.[Number(index)];
    if (original?.base64)
      return ctx.fulfill(route, {
        status: 200,
        contentType: original.mimeType ?? 'image/jpeg',
        body: Buffer.from(original.base64, 'base64'),
      });
    await ctx.fulfill(route, { status: 200, contentType: 'image/png', body: TINY_PNG });
  });

  await page.route('**/api/recipes/capture-url', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { processingPace?: unknown } | null;
      const rawPace =
        typeof body?.processingPace === 'string' && body.processingPace.trim().length > 0
          ? body.processingPace.trim()
          : null;
      if (rawPace !== null && rawPace !== 'fast' && rawPace !== 'economy') {
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Invalid processingPace. Expected fast or economy.' },
        });
      }
      const { recipeId } = ctx.recordIntake('url', rawPace, 0);
      await ctx.fulfill(route, {
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: recipeId } }),
      });
    } else {
      await route.fallback();
    }
  });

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
        [...form.keys()].some(
          (key) => !['file', 'rating', 'notes', 'processingPace'].includes(key)
        ) ||
        form.getAll('rating').length > 1 ||
        form.getAll('notes').length > 1 ||
        form.getAll('processingPace').length > 1
      )
        return reject(400, 'The upload metadata is invalid.');
      const rawPace = form.get('processingPace');
      const processingPace =
        typeof rawPace === 'string' && rawPace.trim().length > 0 ? rawPace.trim() : null;
      if (processingPace !== null && processingPace !== 'fast' && processingPace !== 'economy')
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
      const { recipeId } = ctx.recordIntake('pdf', processingPace, 1, file.name);
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ data: { id: recipeId } }),
      });
    } catch {
      return reject(400, 'The upload form is invalid.');
    }
  });
}
