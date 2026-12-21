import { MOCK_IDS } from '../../../src/testing/mock-ids';
import type { MockCommonContext } from '../context';
import { FIXED_E2E_TIMESTAMP } from '../schedule/plans';
import { buildSseBody, buildSseFrame } from '../sse';

export async function registerSystemAndCaptureRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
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

  let connectedSent = false;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) connectedSent = false;
  });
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

  await page.route('**/api/ingredients/*/category', async (route) => {
    if (route.request().method() === 'PATCH') {
      await ctx.fulfill(route, { status: 204 });
    } else {
      await route.fallback();
    }
  });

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

  const settingsStore: Record<string, unknown> = {};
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
      if (key === 'capture_pace')
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Use PUT /api/settings/capture-pace.' },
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

  await page.route('**/api/settings/capture-pace', async (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      return ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { pace: ctx.capturePace } }),
      });
    }
    if (method === 'PUT') {
      if (ctx.recoveryOptions.capturePacePutFailure?.()) {
        return ctx.fulfill(route, {
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Failed to save import speed.' }),
        });
      }
      const body = route.request().postDataJSON() as { pace?: unknown } | null;
      if (body?.pace !== 'fast' && body?.pace !== 'economy') {
        return ctx.fulfill(route, {
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Invalid capture pace. Expected fast or economy.' }),
        });
      }
      ctx.capturePace = body.pace;
      return ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: { pace: ctx.capturePace } }),
      });
    }
    return route.fallback();
  });

  await page.route('**/api/settings/ai-status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          aiStatus: ctx.aiStatus,
          aiPausedReason: ctx.aiPausedReason,
          checkedAt: FIXED_E2E_TIMESTAMP,
        },
      }),
    });
  });

  await page.route('**/api/settings/ai-status/check', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const extendedOptions = ctx.recoveryOptions as typeof ctx.recoveryOptions & {
      aiCheckNextStatus?: 'unconfigured' | 'paused' | 'active';
    };
    const nextStatus = extendedOptions.aiCheckNextStatus ?? 'active';
    ctx.aiStatus = nextStatus;
    ctx.aiPausedReason = nextStatus === 'paused' ? (ctx.aiPausedReason ?? 'limit_reached') : null;
    return ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          aiStatus: ctx.aiStatus,
          aiPausedReason: ctx.aiPausedReason,
          checkedAt: FIXED_E2E_TIMESTAMP,
        },
      }),
    });
  });

  await page.route('**/api/settings/ai-status/fill-unfinished', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (ctx.aiStatus !== 'active') {
      return ctx.fulfill(route, {
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Automatic recipe reading is currently unavailable.' }),
      });
    }
    return ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ data: { queuedCount: 2 } }),
    });
  });

  await page.route('**/api/captures/activity', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: { items: ctx.captureActivity } }),
    });
  });

  await page.route('**/api/captures/batch/flush', async (route) => {
    if (route.request().method() !== 'POST') {
      return route.fallback();
    }
    ctx.batchFlushCalls += 1;
    const forcedStatus = ctx.recoveryOptions.batchFlushStatus?.();
    if (forcedStatus === 403) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'DEMO_AI_UNAVAILABLE',
          message:
            'AI recipe import and generation are unavailable in Demo Mode. Explore the prepared recipes instead.',
        },
      });
    }
    if (forcedStatus === 503) {
      return ctx.fulfill(route, {
        status: 503,
        json: {
          errorCode: 'RECOVERY_BUSY',
          message: 'Online recovery coordination is busy.',
          retryAfterSeconds: 5,
        },
      });
    }
    let flushedItems = 0;
    for (const item of ctx.captureActivity) {
      if (item.stage === 'queued_batch' && item.batchSubstate === 'collecting') {
        item.batchSubstate = 'submitted';
        flushedItems += 1;
      }
    }
    return ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          flushedBuckets: flushedItems > 0 ? 1 : 0,
          flushedItems,
        },
      }),
    });
  });

  await page.route('**/api/captures/*/process-now', async (route) => {
    if (route.request().method() !== 'POST') {
      return route.fallback();
    }
    const parts = new URL(route.request().url()).pathname.split('/');
    const id = parts[parts.length - 2] ?? '';
    const forcedStatus = ctx.recoveryOptions.processNowStatus?.(id);
    if (forcedStatus === 403) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'DEMO_AI_UNAVAILABLE',
          message:
            'AI recipe import and generation are unavailable in Demo Mode. Explore the prepared recipes instead.',
        },
      });
    }
    if (forcedStatus === 503) {
      return ctx.fulfill(route, {
        status: 503,
        json: {
          errorCode: 'RECOVERY_BUSY',
          message: 'Online recovery coordination is busy.',
          retryAfterSeconds: 5,
        },
      });
    }
    if (forcedStatus === 409) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          errorCode: 'CAPTURE_NOT_PROMOTABLE',
          message: 'Capture workflow is not in a promotable queued-batch state.',
        },
      });
    }
    const item = ctx.captureActivity.find(
      (entry) => entry.workflowInstanceId === id || entry.id === id
    );
    if (!item) {
      return ctx.fulfill(route, {
        status: 404,
        json: { message: 'Capture workflow not found.' },
      });
    }
    if (item.stage !== 'queued_batch') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          errorCode: 'CAPTURE_NOT_PROMOTABLE',
          message: 'Capture workflow is not in a promotable queued-batch state.',
        },
      });
    }
    item.stage = 'preparing';
    item.batchSubstate = null;
    item.canProcessNow = false;
    item.stepName = 'generate_hero';
    item.stepLabel = 'Creating photo';
    return ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({
        data: {
          promoted: true,
          workflowInstanceId: item.workflowInstanceId ?? item.id,
          recipeId: item.recipeId ?? null,
        },
      }),
    });
  });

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

  await page.route('**/api/captures/failures/*/retry', async (route) => {
    await ctx.fulfill(route, {
      status: 202,
      contentType: 'application/json',
      body: JSON.stringify({ data: { queued: true } }),
    });
  });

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
