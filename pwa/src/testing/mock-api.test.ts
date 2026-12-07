import { describe, expect, it, vi } from 'vitest';
import type { Page, Route } from '@playwright/test';
import { MOCK_IDS, builders, setupCommonRoutes } from '../../e2e/mock-api';
import { fractionCookingRecipe } from '../../e2e/cooking-step-fixture';
import { structuredRecipePatchIsValid } from '../../e2e/structured-content-input';
import { headlineDish } from '../lib/planner/supperPlan';
import { originalInstructions } from '../lib/recipes/instruction-draft';
describe('finite SSE fixture completion', () => {
  async function fixture(connectedOnce: boolean) {
    const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
    const page = {
      route: async (
        pattern: Parameters<Page['route']>[0],
        handler: (route: Route) => Promise<unknown>
      ) => {
        handlers.set(pattern, handler);
      },
      evaluate: vi.fn().mockResolvedValue(undefined),
    };
    const calendar = builders.deploymentCalendar({
      timeZone: 'America/Toronto',
      capturedAtUtc: '2026-10-12T01:30:00Z',
      today: '2026-10-11',
      currentWeekStartDate: '2026-10-05',
      referenceWeekStartDate: '2026-10-05',
      nextDayAtUtc: '2026-10-12T04:00:00Z',
    });
    const options = {
      demoMode: false,
      ...(connectedOnce ? { sseMode: 'connected-once' as const } : {}),
    };
    await setupCommonRoutes(page as unknown as Page, calendar, options);
    const stream = [...handlers].find(
      ([pattern]) => pattern instanceof RegExp && pattern.test('http://localhost/api/stream')
    )![1];
    const connect = async () => {
      const fulfill = vi.fn();
      await stream({ fulfill } as unknown as Route);
      const response = fulfill.mock.calls[0]?.[0];
      if (!response) throw new Error('Expected stream fulfill call');
      return response;
    };
    return { connect, calendar };
  }

  it('delivers the captured calendar once and completes later native reconnect requests with 204', async () => {
    const { connect, calendar } = await fixture(true);
    const first = await connect();
    expect(first.status).toBe(200);
    expect(first.contentType).toBe('text/event-stream');
    const connected = JSON.parse(first.body.split('data: ')[1].trim());
    expect(connected.schedule.calendar).toEqual(calendar);
    expect(connected.schedule.weekStartDate).toBe('2026-10-05');
    for (let i = 0; i < 2; i++) {
      const later = await connect();
      expect(later.status).toBe(204);
      expect(later.body).toBeUndefined();
    }
  });

  it('keeps the default reconnect snapshot behavior unchanged', async () => {
    const { connect } = await fixture(false);
    const replies = await Promise.all([connect(), connect(), connect()]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200]);
    for (const reply of replies) expect(reply.body).toContain('event: connected');
  });
});

async function sharedImportRoutes() {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (
        pattern: Parameters<Page['route']>[0],
        handler: (route: Route) => Promise<unknown>
      ) => {
        handlers.set(pattern, handler);
      }
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  await setupCommonRoutes(page as unknown as Page);
  return async (pattern: string, method: string, path: string, body?: unknown) => {
    const fulfill = vi.fn();
    await handlers.get(pattern)!({
      request: () => ({
        method: () => method,
        url: () => 'http://localhost' + path,
        postDataJSON: () => body,
      }),
      fulfill,
      fallback: vi.fn(),
    } as unknown as Route);
    const response = fulfill.mock.calls[0]?.[0];
    if (!response) throw new Error('Expected route fulfill call');
    return {
      status: response.status ?? 200,
      json: response.json ?? (typeof response.body === 'string' ? JSON.parse(response.body) : null),
      body: response.body,
      contentType: response.contentType,
    };
  };
}

const protectedSharedFacts = [
  'description',
  'amount',
  'amountText',
  'unit',
  'scaling',
  'package',
  'shopping',
];
function textOnlySharedBundle() {
  const bundle = structuredClone(builders.recipeShareBundle());
  Object.assign(bundle.recipe!, {
    name: 'Shared exact pasta',
    ingredients: ['⅓ cup flour', '2 eggs', 'oil'],
    instructions: [
      {
        name: 'Mix exactly',
        itemListElement: [{ text: 'Mix all the flour.' }, { text: 'Keep the wording.' }],
      },
    ],
    notes: 'Imported private note',
    rating: 3,
  });
  bundle.info!.recipeId = '09000000-0000-4000-8000-000000000011';
  return bundle;
}

it.each([4, null, 'omitted'] as const)(
  'shared import persists declared basis %j and canonical unknown facts through detail, editor and share',
  async (basis) => {
    const call = await sharedImportRoutes();
    const bundle = textOnlySharedBundle();
    if (basis === 'omitted') delete bundle.recipe!.servings;
    else bundle.recipe!.servings = basis;
    const result = await call(
      '**/api/recipes/import-bundle',
      'POST',
      '/api/recipes/import-bundle',
      bundle
    );
    expect(result.status).toBe(201);
    const imported = result.json.data;
    expect(imported.servings).toBe(basis === 'omitted' ? null : basis);
    expect(imported.contentSchemaVersion).toBe(2);
    expect(imported.id).toBe(bundle.info!.recipeId);
    expect(imported.contentRevision).toEqual(expect.any(String));
    expect(imported.ingredients).toEqual(bundle.recipe!.ingredients);
    expect(imported.ingredientLines).toHaveLength(3);
    expect(imported.ingredientLines.map((line: any) => line.description)).toEqual(
      bundle.recipe!.ingredients
    );
    for (const line of imported.ingredientLines)
      expect(line).toMatchObject({
        amount: null,
        amountText: null,
        unit: null,
        package: null,
        scaling: 'proportional',
        shopping: { name: line.description, foodId: null, mappingRevision: null },
        provenance: {
          origin: 'legacy_unknown',
          sourceRef: null,
          protectedFields: protectedSharedFacts,
        },
      });
    expect(imported.instructionSections[0].steps.map((step: any) => step.text)).toEqual([
      'Mix all the flour.',
      'Keep the wording.',
    ]);
    expect(
      imported.instructionSections[0].steps.every((step: any) => step.bindings.length === 0)
    ).toBe(true);
    const read = (await call('**/api/recipes/*', 'GET', '/api/recipes/' + imported.id)).json.recipe;
    expect(read).toMatchObject(imported);
    const originalIds = imported.ingredientLines.map((line: any) => line.id);
    const edited = await call('**/api/recipes/*', 'PATCH', '/api/recipes/' + imported.id, {
      expectedContentRevision: imported.contentRevision,
      ingredientLines: imported.ingredientLines.map(
        ({ provenance: _provenance, ...line }: any) => line
      ),
    });
    expect(edited.status).toBe(200);
    expect(edited.json.recipe.ingredientLines.map((line: any) => line.id)).toEqual(originalIds);
    expect(
      edited.json.recipe.ingredientLines.every(
        (line: any) => line.amount === null && line.provenance.sourceRef === null
      )
    ).toBe(true);
    const exported = (
      await call('**/api/recipes/*/share', 'GET', '/api/recipes/' + imported.id + '/share')
    ).json.data;
    expect(exported.recipe.ingredients).toEqual(bundle.recipe!.ingredients);
    expect(exported.recipe.instructions).toEqual(bundle.recipe!.instructions);
    expect(exported.recipe.servings).toBe(basis === 'omitted' ? null : basis);
    expect(exported.recipe.notes).toBeNull();
    expect(exported.recipe.rating).toBeNull();
    expect(exported.hero).toEqual(bundle.hero);
    expect(exported.originals).toEqual(bundle.originals);
    expect(JSON.stringify(exported)).not.toContain('legacy_unknown');
    expect(JSON.stringify(exported)).not.toContain('Imported private note');
    const hero = await call(
      '**/api/recipes/*/hero',
      'GET',
      '/api/recipes/' + imported.id + '/hero'
    );
    expect(hero.body).toEqual(Buffer.from(bundle.hero!.base64!, 'base64'));
    const original = await call(
      '**/api/recipes/*/original/*',
      'GET',
      '/api/recipes/' + imported.id + '/original/0'
    );
    const originalBase64 = bundle.originals?.[0]?.base64;
    if (!originalBase64) throw new Error('Expected original base64 in bundle');
    expect(original.body).toEqual(Buffer.from(originalBase64, 'base64'));
  }
);

it.each([0, -1])(
  'shared import rejects declared basis %s before creating saved membership',
  async (basis) => {
    const call = await sharedImportRoutes();
    const bundle = textOnlySharedBundle();
    bundle.recipe!.servings = basis;
    expect(
      (await call('**/api/recipes/import-bundle', 'POST', '/api/recipes/import-bundle', bundle))
        .status
    ).toBe(400);
    bundle.recipe!.servings = 4;
    const imported = (
      await call('**/api/recipes/import-bundle', 'POST', '/api/recipes/import-bundle', bundle)
    ).json.data;
    expect(imported.id).toBe(bundle.info!.recipeId);
    expect(imported.servings).toBe(4);
  }
);

it('shared import rejects unsupported version before saving any recipe', async () => {
  const call = await sharedImportRoutes();
  const bundle = textOnlySharedBundle();
  bundle.version = '1.1';
  expect(
    (await call('**/api/recipes/import-bundle', 'POST', '/api/recipes/import-bundle', bundle))
      .status
  ).toBe(400);
  bundle.version = '1.0';
  expect(
    (await call('**/api/recipes/import-bundle', 'POST', '/api/recipes/import-bundle', bundle)).json
      .data.id
  ).toBe(bundle.info!.recipeId);
});

it('shared imports keep separate local identities when requested recipe membership collides', async () => {
  const call = await sharedImportRoutes();
  const bundle = textOnlySharedBundle();
  bundle.info!.recipeId = MOCK_IDS.RECIPE_LASAGNA;
  const first = (
    await call('**/api/recipes/import-bundle', 'POST', '/api/recipes/import-bundle', bundle)
  ).json.data;
  const second = (
    await call('**/api/recipes/import-bundle', 'POST', '/api/recipes/import-bundle', bundle)
  ).json.data;
  expect(first.id).not.toBe(MOCK_IDS.RECIPE_LASAGNA);
  expect(second.id).not.toBe(first.id);
  const firstIds = new Set(first.ingredientLines.map((line: any) => line.id));
  expect(second.ingredientLines.every((line: any) => !firstIds.has(line.id))).toBe(true);
  expect(
    (await call('**/api/recipes/*', 'GET', '/api/recipes/' + first.id)).json.recipe.contentRevision
  ).toBe(first.contentRevision);
});

it('fraction binding negatives retain valid saved ingredient, section and step identities', () => {
  const recipe = fractionCookingRecipe();
  expect(
    structuredRecipePatchIsValid({
      ingredientLines: recipe.ingredientLines.map(
        ({ provenance: _provenance, ...line }: any) => line
      ),
      instructionSections: originalInstructions(recipe),
    })
  ).toBe(true);
  // These are the intended negative proofs, independent of row identity validity.
  const steps = recipe.instructionSections[0].steps;
  expect(steps[2].bindings[0].payload.fraction.d).toBe('0');
  expect(steps[3].bindings[0].validatedTextRevision).not.toBe(steps[3].textRevision);
});

it('workflow reset mock returns the existing recovery-busy contract and preserves method routing', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  await setupCommonRoutes(page as unknown as Page, undefined, { busy: true });
  const fulfill = vi.fn();
  const fallback = vi.fn();
  const call = async (method: string) =>
    handlers.get('**/api/workflows/tasks/*/reset')!({
      request: () => ({
        method: () => method,
        url: () => `http://localhost/api/workflows/tasks/${MOCK_IDS.RECIPE_LASAGNA}/reset`,
      }),
      fulfill,
      fallback,
    } as unknown as Route);
  await call('GET');
  expect(fallback).toHaveBeenCalledOnce();
  expect(fulfill).not.toHaveBeenCalled();
  await call('POST');
  const response = fulfill.mock.calls[0]?.[0];
  if (!response) throw new Error('Expected route fulfill call');
  expect(response.status).toBe(503);
  expect(response.headers['Retry-After']).toBe('5');
  expect(JSON.parse(response.body)).toEqual({
    errorCode: 'RECOVERY_BUSY',
    message: expect.any(String),
  });
});

it('share mock returns 200 bundle without retired pending-publication conflict', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  await setupCommonRoutes(page as unknown as Page);
  const fulfill = vi.fn();
  const request = {
    request: () => ({
      method: () => 'GET',
      url: () => `http://localhost/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/share`,
    }),
    fulfill,
  } as unknown as Route;
  await handlers.get('**/api/recipes/*/share')!(request);
  expect(fulfill.mock.calls[0]?.[0]?.status).toBe(200);
});

it('share mock exports current saved text and scrubs household fields after editing', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  await setupCommonRoutes(page as unknown as Page);
  const id = MOCK_IDS.RECIPE_LASAGNA;
  const fulfill = vi.fn();
  await handlers.get('**/api/recipes/*')!({
    request: () => ({
      method: () => 'PATCH',
      url: () => `http://localhost/api/recipes/${id}`,
      postDataJSON: () => ({
        name: 'Current saved name',
        ingredients: ['⅓ cup flour', 'oil'],
        recipeInstructions: [
          {
            '@type': 'HowToSection',
            name: 'Current section',
            itemListElement: [{ '@type': 'HowToStep', text: 'Current corrected step' }],
          },
        ],
        notes: 'Private note',
        rating: 3,
        servings: 3,
      }),
    }),
    fulfill,
  } as unknown as Route);
  fulfill.mockClear();
  await handlers.get('**/api/recipes/*/share')!({
    request: () => ({ method: () => 'GET', url: () => `http://localhost/api/recipes/${id}/share` }),
    fulfill,
  } as unknown as Route);
  const reply = fulfill.mock.calls[0]?.[0];
  if (!reply) throw new Error('Expected share fulfill call');
  const bundle = JSON.parse(reply.body).data;
  expect(bundle.recipe.name).toBe('Current saved name');
  expect(bundle.recipe.ingredients).toEqual(['⅓ cup flour', 'oil']);
  expect(bundle.recipe.instructions[0].itemListElement[0].text).toBe('Current corrected step');
  expect(bundle.recipe.notes).toBeNull();
  expect(bundle.recipe.rating).toBeNull();
  expect(bundle.recipe.servings).toBe(3);
  expect(JSON.stringify(bundle)).not.toContain('Private note');
});

it.each([
  { ingredientName: 'Water', checked: true },
  {
    rowId: MOCK_IDS.GROCERY_ROW_01,
    weekStartDate: '2026-05-04',
    expectedRowVersion: '1',
    checked: true,
    clientMutationId: MOCK_IDS.GROCERY_ROW_02,
  },
  {
    rowId: MOCK_IDS.GROCERY_ROW_01,
    weekStartDate: '2026-05-11',
    expectedRowVersion: '1',
    checked: true,
    clientMutationId: MOCK_IDS.GROCERY_ROW_02,
  },
])(
  'grocery mocks reject missing, absent or wrong-week row guards without a write: %j',
  async (body) => {
    const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
    const page = {
      route: vi.fn(
        async (
          pattern: Parameters<Page['route']>[0],
          handler: (route: Route) => Promise<unknown>
        ) => handlers.set(pattern, handler)
      ),
      evaluate: vi.fn().mockResolvedValue(undefined),
    };
    await setupCommonRoutes(page as unknown as Page);
    const fulfill = vi.fn().mockResolvedValue(undefined);
    await handlers.get('**/api/schedule/*/grocery/item**')!({
      request: () => ({
        method: () => 'PATCH',
        url: () => 'http://localhost/api/schedule/0/grocery/item',
        postDataJSON: () => body,
      }),
      fulfill,
    } as unknown as Route);
    expect(fulfill.mock.calls[0]?.[0]?.status).toBe(409);
  }
);

it('projects the actual legacy-supply mock handler without zipping missing ingredient lines', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  const id = MOCK_IDS.RECIPE_SPAGHETTI;
  await setupCommonRoutes(page as unknown as Page, undefined, {
    supperServings: {
      knownRecipe: {
        id,
        basis: 4,
        quantity: 12,
        ingredient: 'shells',
        unit: '',
        source: {
          ingredients: [
            '12 shells',
            '1 onion',
            '1 lime',
            '450 g beef',
            'salt',
            '1 g cumin\u0338',
            '1 g salt to taste',
          ],
          supplies: [
            { name: 'beef', quantity: 450, unitText: 'g' },
            { name: 'shells', quantity: 12, unitText: null },
            { name: 'onion', quantity: 1, unitText: null },
            { name: 'cumin', quantity: 1, unitText: 'g' },
            { name: 'salt to taste', quantity: 1, unitText: 'g' },
          ],
        },
      },
    },
  });
  for (const count of [2, 4, 6]) {
    const fulfill = vi.fn();
    await handlers.get('**/api/recipes/*/ingredient-preview*')!({
      request: () => ({
        method: () => 'GET',
        url: () => `http://localhost/api/recipes/${id}/ingredient-preview?targetServings=${count}`,
      }),
      fulfill,
    } as unknown as Route);
    const body = fulfill.mock.calls[0]?.[0]?.json;
    if (!body) throw new Error('Expected ingredient-preview json payload');
    expect(body.status).toBe('partial');
    expect(body.lines.map((line: { quantity: number | null }) => line.quantity)).toEqual([
      (12 * count) / 4,
      count / 4,
      null,
      (450 * count) / 4,
      null,
      null,
      count / 4,
    ]);
    expect(body.lines[2].originalText).toBe('1 lime');
    expect(body.lines[6].status).toBe('scaled');
  }
});

async function assignmentWithNotificationError(error: Error, scheduleNotification = false) {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(error),
  };
  if (scheduleNotification)
    page.evaluate.mockReset().mockRejectedValueOnce(error).mockResolvedValue(undefined);
  await setupCommonRoutes(page as unknown as Page);
  const fulfill = vi.fn().mockResolvedValue(undefined);
  const route = {
    request: () => ({
      method: () => 'POST',
      url: () => 'http://localhost/api/schedule/assign',
      postDataJSON: () => ({ weekOffset: 1, dayIndex: 2, recipeId: MOCK_IDS.RECIPE_CHICKEN }),
    }),
    fulfill,
  } as unknown as Route;
  return { handlers, fulfill, assign: () => handlers.get('**/api/schedule/assign**')!(route) };
}

describe('stateful mock post-commit session notifications', () => {
  it.each(['', '.'])(
    'preserves committed state when navigation drops a notification (%s)',
    async (suffix) => {
      const { handlers, fulfill, assign } = await assignmentWithNotificationError(
        new Error(
          `page.evaluate: Execution context was destroyed, most likely because of a navigation${suffix}`
        )
      );
      await expect(assign()).resolves.toBeUndefined();
      expect(fulfill).toHaveBeenCalled();
      const read = vi.fn();
      await handlers.get('**/api/discovery/session')!({
        request: () => ({ method: () => 'GET' }),
        fulfill: read,
      } as unknown as Route);
      expect(read.mock.calls[0]?.[0]?.json.data.revision).toBe(1);
      const url = new URL('http://localhost/api/schedule?weekOffset=1');
      const scheduleHandler = [...handlers].find(
        ([pattern]) => typeof pattern === 'function' && pattern(url)
      )![1];
      const schedule = vi.fn();
      await scheduleHandler({
        request: () => ({ method: () => 'GET', url: () => url.href }),
        fulfill: schedule,
      } as unknown as Route);
      expect(schedule.mock.calls[0]?.[0]?.json.data.days[2].plan.kind).toBe('meal');
      expect(headlineDish(schedule.mock.calls[0]?.[0]?.json.data.days[2].plan)?.recipe.id).toBe(
        MOCK_IDS.RECIPE_CHICKEN
      );
    }
  );

  it('preserves committed assignment and readable schedule when navigation drops its week notification', async () => {
    const { handlers, assign } = await assignmentWithNotificationError(
      new Error(
        'page.evaluate: Execution context was destroyed, most likely because of a navigation.'
      ),
      true
    );
    await expect(assign()).resolves.toBeUndefined();
    const url = new URL('http://localhost/api/schedule?weekOffset=1');
    const handler = [...handlers].find(
      ([pattern]) => typeof pattern === 'function' && pattern(url)
    )![1];
    const fulfill = vi.fn();
    await handler({
      request: () => ({ method: () => 'GET', url: () => url.href }),
      fulfill,
    } as unknown as Route);
    expect(fulfill.mock.calls[0]?.[0]?.json.data.days[2].plan.kind).toBe('meal');
    expect(headlineDish(fulfill.mock.calls[0]?.[0]?.json.data.days[2].plan)?.recipe.id).toBe(
      MOCK_IDS.RECIPE_CHICKEN
    );
  });

  it.each([false, true])(
    'surfaces unexpected notification errors (schedule=%s)',
    async (scheduleNotification) => {
      const error = new Error('page.evaluate: snapshot serialization failed');
      const { assign } = await assignmentWithNotificationError(error, scheduleNotification);
      await expect(assign()).rejects.toBe(error);
    }
  );
});

async function recipeDetailHandler() {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  await setupCommonRoutes(page as unknown as Page);
  return async (method: 'GET' | 'PATCH', id: string, body?: Record<string, unknown>) => {
    const fulfill = vi.fn().mockResolvedValue(undefined);
    const fallback = vi.fn();
    await handlers.get('**/api/recipes/*')!({
      request: () => ({
        method: () => method,
        url: () => `http://localhost/api/recipes/${id}`,
        postDataJSON: () => body,
      }),
      fulfill,
      fallback,
    } as unknown as Route);
    expect(fallback).not.toHaveBeenCalled();
    expect(fulfill).toHaveBeenCalledTimes(1);
    const response = fulfill.mock.calls[0]?.[0];
    if (!response) throw new Error('Expected route fulfill call');
    return { status: response.status ?? 200, json: response.json ?? JSON.parse(response.body) };
  };
}

describe('recipe detail mock servings contract', () => {
  it('serves current contributor titles through existing PATCH and GET without changing the recipe basis', async () => {
    const call = await recipeDetailHandler();
    const id = MOCK_IDS.RECIPE_LASAGNA;
    const before = await call('GET', id);
    expect((await call('PATCH', id, { name: 'Lunch-only pasta' })).status).toBe(200);
    const current = await call('GET', id);
    expect(current.json.recipe.name).toBe('Lunch-only pasta');
    expect(current.json.recipe.servings).toBe(before.json.recipe.servings);
    expect((await call('GET', id)).json).toEqual(current.json);
  });

  it('validates supplied counts and preserves omission on PATCH then GET', async () => {
    const call = await recipeDetailHandler();
    const id = MOCK_IDS.RECIPE_LASAGNA;
    for (const servings of [null, 0, -1, 1.5, 2147483648, '3', true]) {
      expect((await call('PATCH', id, { servings })).status).toBe(400);
      expect((await call('GET', id)).json.recipe.servings).toBe(4);
    }
    expect((await call('PATCH', id, { servings: 1 })).status).toBe(200);
    expect((await call('PATCH', id, { notes: 'keep' })).status).toBe(200);
    const read = await call('GET', id);
    expect(read.status).toBe(200);
    expect(read.json.recipe.servings).toBe(1);
    expect(read.json.recipe.notes).toBe('keep');
  });

  it.each([
    { recipeId: MOCK_IDS.RECIPE_LASAGNA, servings: 4 },
    { recipeId: MOCK_IDS.RECIPE_CARBONARA, servings: null },
  ])(
    'preserves $servings across unrelated PATCH and GET with its existing envelope',
    async ({ recipeId, servings }) => {
      const call = await recipeDetailHandler();
      const before = await call('GET', recipeId);
      const patched = await call('PATCH', recipeId, { ingredients: ['510 g beef', '340 g pasta'] });
      const after = await call('GET', recipeId);
      expect(before.status).toBe(200);
      expect(patched.status).toBe(200);
      expect(after.status).toBe(200);
      expect(before.json.recipe.servings).toBe(servings);
      expect(after.json.recipe.servings).toBe(servings);
      expect(after.json.recipe.ingredients).toEqual(['510 g beef', '340 g pasta']);
      expect(after.json.updatedAt).toBeTruthy();
    }
  );
});
