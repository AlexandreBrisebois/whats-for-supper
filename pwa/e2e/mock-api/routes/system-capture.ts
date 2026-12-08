import { MOCK_IDS } from '../../../src/testing/mock-ids';
import type { MockCommonContext } from '../context';
import { FIXED_E2E_TIMESTAMP } from '../plan-helpers';
import { buildSseBody, buildSseFrame } from '../sse';

export async function registerSystemAndCaptureRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  // GET /api/health
  await page.route('**/api/health', async (route) => {
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'Healthy',
        timestamp: FIXED_E2E_TIMESTAMP,
        checks: {},
        demoMode: ctx.recoveryOptions.demoMode ?? false,
        demoModeRawValue: ctx.recoveryOptions.demoMode ? 'true' : 'false',
        demoRestoreCronValid: true,
      }),
    });
  });

  // GET /api/stream — SSE endpoint
  //
  // BS-10 NOTE: route.fulfill() closes the HTTP response immediately after the body is sent.
  // This causes native EventSource to reconnect and reapply the snapshot. Default
  // fixtures retain that behavior. Non-reconnect scenarios may opt into one snapshot
  // followed by 204, which tells native EventSource to stop reconnecting. Explicit
  // mutation events still dispatch to the same client object through ctx.emitSchedule.
  let connectedSent = false;
  if (typeof page.on === 'function') {
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) connectedSent = false;
    });
  }
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    if (ctx.recoveryOptions.sseMode === 'connected-once' && connectedSent)
      return ctx.fulfill(route, { status: 204 });
    connectedSent = true;
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildSseFrame('connected', {
          type: 'connected',
          schedule: {
            ...ctx.makeSchedule(0, ctx.scheduleCalendar.referenceWeekStartDate),
            ...ctx.groceryRows.snapshot(ctx.scheduleCalendar.referenceWeekStartDate),
          },
          demoGeneration: ctx.generation(),
        }),
      ]),
    });
  });

  // Food corrections share the serialized writer and retain every affected week.
  await page.route('**/api/foods/*/category', async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback();
    await ctx.processGroceryWrite(async () => {
      const foodId = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const result = ctx.groceryRows.reclassifyFood(foodId, route.request().postDataJSON());
      await ctx.fulfill(route, {
        status: result.status,
        ...('json' in result ? { json: result.json } : {}),
      });
      for (const captured of result.affected)
        await page.evaluate(
          (payload) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('grocery_updated', { data: JSON.stringify(payload) })
            ),
          { type: 'grocery_updated', ...captured }
        );
    });
  });

  // PATCH /api/ingredients/{normalizedKey}/category
  await page.route('**/api/ingredients/*/category', async (route) => {
    if (route.request().method() === 'PATCH') {
      await ctx.fulfill(route, { status: 204 });
    } else {
      await route.fallback();
    }
  });

  // GET /api/goto and PUT /api/goto
  // Per-test in-memory store for GOTO items

  await page.route('**/api/goto', async (route) => {
    if (route.request().method() === 'GET') {
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { items: ctx.gotoItems } }),
      });
    } else if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON();
      ctx.gotoItems = body.items || [];
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: body }),
      });
    } else {
      await route.fallback();
    }
  });

  // GET /api/goto/active
  await page.route('**/api/goto/active', async (route) => {
    const readyItem = ctx.gotoItems.find((i) => i.status === 'ready');
    if (readyItem) {
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: readyItem }),
      });
    } else {
      await ctx.fulfill(route, {
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Not found' }),
      });
    }
  });

  // GET /api/settings/{key} and POST /api/settings/{key}
  // Per-test in-memory store (reset each time setupCommonRoutes is called in beforeEach)
  const settingsStore: Record<string, unknown> = {
    // family_goto is now handled via /api/goto
  };
  await page.route('**/api/settings/*', async (route) => {
    const key = new URL(route.request().url()).pathname.split('/').pop()!;
    if (route.request().method() === 'GET') {
      if (settingsStore[key] == null) {
        await ctx.fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { key, value: null } }),
        });
      } else {
        await ctx.fulfill(route, {
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { key, value: settingsStore[key] } }),
        });
      }
    } else if (route.request().method() === 'POST') {
      if (key === 'supper_servings_default')
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Use PUT /api/schedule/servings.' },
        });
      if (key === 'food_vocabulary_publication')
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Use the reviewed vocabulary publication owner.' },
        });
      const body = route.request().postDataJSON();
      settingsStore[key] = body.value;
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { key, value: body.value } }),
      });
    } else await route.fallback();
  });

  // GET /api/captures/activity
  await page.route('**/api/captures/activity', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { items: [] } }),
    });
  });

  // GET /api/captures/failures (Task 18)
  await page.route('**/api/captures/failures', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { items: [] } }),
    });
  });

  // GET /api/captures/failures/*/details
  await page.route('**/api/captures/failures/*/details', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const parts = new URL(route.request().url()).pathname.split('/');
    const workflowInstanceId = parts[parts.length - 2] || MOCK_IDS.CAPTURE_FAILURE_URL;
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          workflowInstanceId,
          recipeId: null,
          sourceWorkflowId: 'url-import',
          sourceType: 'url',
          failedStep: 'extract_recipe',
          friendlyReason: "Couldn't read enough recipe details from that web page.",
          errorMessage: 'Upstream extraction timed out',
          stackTrace: 'at ExtractRecipeProcessor.ExecuteAsync()',
          retryCount: 0,
          lastFailedAt: FIXED_E2E_TIMESTAMP,
        },
      }),
    });
  });

  // POST /api/captures/failures/*/retry (Task 18)
  await page.route('**/api/captures/failures/*/retry', async (route) => {
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ data: { queued: true } }),
    });
  });

  // DELETE /api/captures/failures/{id} (Task 18)
  await page.route('**/api/captures/failures/*', async (route) => {
    if (route.request().method() !== 'DELETE') {
      await route.fallback();
      return;
    }
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          cleared: true,
          cleanupCommandId: MOCK_IDS.CLEANUP_COMMAND,
        },
      }),
    });
  });
}
