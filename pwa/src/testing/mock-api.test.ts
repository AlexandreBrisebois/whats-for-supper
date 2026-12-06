import { describe, expect, it, vi } from 'vitest';
import type { Page, Route } from '@playwright/test';
import {
  MOCK_IDS,
  builders,
  mockNonCookingSchedule,
  mockSseWithSlotUpdate,
  setupCommonRoutes,
} from '../../e2e/mock-api';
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

describe('usual portions and shared family mock state', () => {
  it('preserves equal explicit choice, resets to automatic and conflicts after membership changes', async () => {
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
    const common = await setupCommonRoutes(page as unknown as Page, undefined, {
      supperServings: { delayed: true },
    });
    const call = async (pattern: string, method: string, path: string, body?: unknown) => {
      const fulfill = vi.fn();
      await handlers.get(pattern)!({
        request: () => ({
          method: () => method,
          url: () => `http://localhost${path}`,
          postDataJSON: () => body,
        }),
        fulfill,
        fallback: vi.fn(),
        continue: vi.fn(),
      } as unknown as Route);
      const response = fulfill.mock.calls[0]?.[0];
      if (!response) throw new Error('Expected route fulfill call');
      return {
        status: response.status ?? 200,
        json: response.json ?? (response.body ? JSON.parse(response.body) : null),
      };
    };
    const get = async () =>
      (await call('**/api/schedule/servings*', 'GET', '/api/schedule/servings')).json.data;
    const save = (state: any, extra: object) =>
      call('**/api/schedule/servings*', 'PUT', '/api/schedule/servings', {
        referenceWeekStartDate: state.referenceWeekStartDate,
        weekOffset: 0,
        expectedVersion: state.version,
        days: [],
        ...extra,
      });
    const family = async () => (await call('**/api/family', 'GET', '/api/family')).json.data;
    expect(common.readFamilyCount()).toBe(2);
    const initial = await get();
    expect(initial.defaultServings).toBe(2);
    expect(initial.defaultServingsSource).toBe('family');
    expect((await save(initial, { defaultServings: 2 })).status).toBe(200);
    const explicit = await get();
    expect(explicit.defaultServingsSource).toBe('explicit');
    expect(explicit.version).not.toBe(initial.version);
    const added = await call('**/api/family', 'POST', '/api/family', { name: 'Taylor' });
    expect(added.status).toBe(201);
    expect(await family()).toHaveLength(3);
    expect(common.readFamilyCount()).toBe(3);
    expect((await get()).defaultServings).toBe(2);
    expect((await get()).version).toBe(explicit.version);
    await save(await get(), { defaultServings: null });
    const automatic = await get();
    expect(automatic.defaultServings).toBe(3);
    expect(automatic.defaultServingsSource).toBe('family');
    await call('**/api/family/*', 'DELETE', `/api/family/${added.json.data.id}`);
    expect(await family()).toHaveLength(2);
    expect((await save(automatic, { defaultServings: 8 })).status).toBe(409);
    expect((await get()).defaultServings).toBe(2);
    await save(await get(), {});
    expect((await get()).defaultServingsSource).toBe('family');
    expect(page.evaluate).toHaveBeenCalled();
    for (const member of await family())
      await call('**/api/family/*', 'DELETE', `/api/family/${member.id}`);
    expect(common.readFamilyCount()).toBe(0);
    expect(await family()).toHaveLength(0);
    expect((await get()).defaultServings).toBeNull();
    expect((await get()).defaultServingsSource).toBe('family');
    await save(await get(), { defaultServings: 4 });
    const explicitBackup = await call(
      '**/api/management/recovery/snapshots',
      'POST',
      '/api/management/recovery/snapshots'
    );
    await save(await get(), { defaultServings: null });
    await call(
      '**/api/management/recovery/restore/*',
      'POST',
      `/api/management/recovery/restore/${explicitBackup.json.snapshotId}`
    );
    expect((await get()).defaultServings).toBe(4);
    expect((await get()).defaultServingsSource).toBe('explicit');
    await save(await get(), { defaultServings: null });
    const automaticBackup = await call(
      '**/api/management/recovery/snapshots',
      'POST',
      '/api/management/recovery/snapshots'
    );
    await call('**/api/family', 'POST', '/api/family', { name: 'After automatic backup' });
    await save(await get(), { defaultServings: 7 });
    await call(
      '**/api/management/recovery/restore/*',
      'POST',
      `/api/management/recovery/restore/${automaticBackup.json.snapshotId}`
    );
    expect(await family()).toHaveLength(0);
    expect((await get()).defaultServings).toBeNull();
    expect((await get()).defaultServingsSource).toBe('family');
  });
});

it.each(['ingredientLines', 'instructionSections'])(
  'canonical %s stays gated atomically before qualified cutover',
  async (collection) => {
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
    const id = MOCK_IDS.RECIPE_SPAGHETTI;
    const read = async () => {
      const fulfill = vi.fn().mockResolvedValue(undefined);
      await handlers.get('**/api/recipes/*')!({
        request: () => ({ method: () => 'GET', url: () => `http://localhost/api/recipes/${id}` }),
        fulfill,
      } as unknown as Route);
      const reply = fulfill.mock.calls[0]?.[0];
      if (!reply) throw new Error('Expected recipe GET fulfill call');
      return reply.json ?? JSON.parse(reply.body);
    };
    const before = await read();
    expect(before.recipe.contentSchemaVersion).toBeNull();
    expect(before.recipe.ingredientLines).toBeNull();
    expect(before.recipe.instructionSections).toBeNull();
    const fulfill = vi.fn().mockResolvedValue(undefined);
    await handlers.get('**/api/recipes/*')!({
      request: () => ({
        method: () => 'PATCH',
        url: () => `http://localhost/api/recipes/${id}`,
        postDataJSON: () => ({
          name: 'Cannot partially apply',
          servings: 7,
          expectedContentRevision: 'not-activated',
          [collection]: [],
        }),
      }),
      fulfill,
    } as unknown as Route);
    const reply = fulfill.mock.calls[0]?.[0];
    if (!reply) throw new Error('Expected recipe PATCH fulfill call');
    expect(reply.status).toBe(409);
    expect(reply.json.code).toBe('recipe_content_conflict');
    expect(reply.json.upgradeRequired).toBe(true);
    expect(reply.json.currentContentRevision).toBeTruthy();
    expect((await read()).recipe).toEqual(before.recipe);
  }
);

it.each([
  {
    clientId: 'row',
    description: 'pasta',
    amount: { kind: 'scalar', value: { n: '2', d: '4' } },
    amountText: '1/2',
    unit: null,
    scaling: 'proportional',
    package: null,
    shopping: { name: 'pasta', foodId: null, mappingRevision: null },
  },
  {
    clientId: 'row',
    description: 'pasta',
    amount: null,
    amountText: null,
    scaling: 'proportional',
    package: null,
    shopping: { name: 'pasta', foodId: null, mappingRevision: null },
  },
])('canonical mock rejects invalid supplied facts atomically: %j', async (row) => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  await setupCommonRoutes(page as unknown as Page);
  const fulfill = vi.fn().mockResolvedValue(undefined);
  await handlers.get('**/api/recipes/*')!({
    request: () => ({
      method: () => 'PATCH',
      url: () => `http://localhost/api/recipes/${MOCK_IDS.RECIPE_SPAGHETTI}`,
      postDataJSON: () => ({ name: 'Cannot save', ingredientLines: [row] }),
    }),
    fulfill,
  } as unknown as Route);
  expect(fulfill.mock.calls[0]?.[0]?.status).toBe(400);
});

it.each([false, true])(
  'original upload mock retains truthful append state (pending=%s)',
  async (pending) => {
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
    await setupCommonRoutes(page as unknown as Page, undefined, {
      recipePublicationPending: () => pending,
    } as Parameters<typeof setupCommonRoutes>[2]);
    const url = `http://localhost/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`;
    const read = async () => {
      const fulfill = vi.fn().mockResolvedValue(undefined);
      await handlers.get('**/api/recipes/*')!({
        request: () => ({ method: () => 'GET', url: () => url }),
        fulfill,
      } as unknown as Route);
      const reply = fulfill.mock.calls[0]?.[0];
      if (!reply) throw new Error('Expected recipe GET fulfill call');
      return JSON.parse(reply.body).recipe;
    };
    const before = await read();
    const fulfill = vi.fn().mockResolvedValue(undefined);
    await handlers.get('**/api/recipes/*/originals')!({
      request: () => ({ method: () => 'POST', url: () => `${url}/originals` }),
      fulfill,
    } as unknown as Route);
    const response = fulfill.mock.calls[0]?.[0];
    if (!response) throw new Error('Expected route fulfill call');
    expect(response.status).toBe(201);
    const after = await read();
    expect(JSON.parse(response.body).data.id).toBe(before.imageCount ?? 0);
    expect(after.imageCount).toBe((before.imageCount ?? 0) + 1);
    expect(after.images).toEqual([...(before.images ?? []), before.imageCount ?? 0]);
    expect(after.finishedDishIndex).toBe(before.finishedDishIndex);
  }
);

it('isolated canonical editor saves exact rows atomically and subsequent reads retain the authoritative revision', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  const row = {
    id: MOCK_IDS.RECIPE_CARBONARA,
    description: 'pasta',
    amount: { kind: 'scalar', value: { n: '200', d: '1' } },
    amountText: '200',
    unit: { text: 'g', definitionId: null },
    scaling: 'proportional',
    package: null,
    shopping: { name: 'pasta', foodId: null, mappingRevision: null },
  };
  const id = MOCK_IDS.RECIPE_LASAGNA;
  await setupCommonRoutes(page as unknown as Page, undefined, {
    structuredEditor: {
      id,
      contentSchemaVersion: 2,
      contentRevision: 'initial',
      servings: 4,
      ingredients: ['200 g pasta'],
      ingredientLines: [row],
    } as any,
  });
  const call = async (method: string, body?: unknown) => {
    const fulfill = vi.fn();
    await handlers.get('**/api/recipes/*')!({
      request: () => ({
        method: () => method,
        url: () => `http://localhost/api/recipes/${id}`,
        postDataJSON: () => body,
      }),
      fulfill,
    } as unknown as Route);
    const reply = fulfill.mock.calls[0]?.[0];
    if (!reply) throw new Error('Expected route fulfill call');
    return { status: reply.status ?? 200, body: reply.json ?? JSON.parse(reply.body) };
  };
  const saved = await call('PATCH', {
    name: 'Saved',
    rating: 3,
    isDiscoverable: true,
    mealTypes: ['Supper'],
    expectedContentRevision: 'initial',
    ingredientLines: [
      { ...row, amountText: '250', amount: { kind: 'scalar', value: { n: '250', d: '1' } } },
    ],
  });
  expect(saved.status).toBe(200);
  expect(saved.body.recipe.rating).toBe(3);
  expect(saved.body.recipe.isDiscoverable).toBe(true);
  expect(saved.body.recipe.ingredients).toEqual(['250 g pasta']);
  expect(saved.body.recipe.ingredientLines[0].id).toBe(row.id);
  expect(saved.body.recipe.contentRevision).not.toBe('initial');
  expect(
    (
      await call('PATCH', {
        name: 'Stale',
        expectedContentRevision: 'initial',
        ingredientLines: [],
      })
    ).status
  ).toBe(409);
  expect((await call('PATCH', { name: 'Old editor', ingredients: ['old'] })).status).toBe(409);
  const reread = await call('GET');
  expect(reread.body.recipe.name).toBe('Saved');
  expect(reread.body.recipe.contentRevision).toBe(saved.body.recipe.contentRevision);
  expect(reread.body.recipe.ingredients).toEqual(['250 g pasta']);
  for (const invalid of [{ rating: 4 }, { mealTypes: ['Lunch'], isDiscoverable: true }]) {
    expect(
      (
        await call('PATCH', {
          expectedContentRevision: saved.body.recipe.contentRevision,
          name: 'Invalid',
          ingredientLines: [],
          ...invalid,
        })
      ).status
    ).toBe(400);
    expect((await call('GET')).body.recipe).toEqual(reread.body.recipe);
  }
  const basis = await call('PATCH', {
    expectedContentRevision: saved.body.recipe.contentRevision,
    servings: 5,
    rating: 2,
  });
  expect(basis.status).toBe(200);
  expect(basis.body.recipe.servings).toBe(5);
  expect(basis.body.recipe.rating).toBe(2);
  expect(basis.body.recipe.ingredientLines).toEqual(saved.body.recipe.ingredientLines);
});

it('known-recipe recompute replaces its source rows once and preserves unrelated contributors', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  const id = MOCK_IDS.RECIPE_CARBONARA;
  const control = await setupCommonRoutes(page as unknown as Page, undefined, {
    supperServings: {
      knownRecipe: { id, basis: 2, quantity: 200, ingredient: 'pasta', unit: 'g' },
    },
  });
  const assign = async (recipeId: string, dayIndex: number) => {
    const fulfill = vi.fn();
    await handlers.get('**/api/schedule/assign**')!({
      request: () => ({
        method: () => 'POST',
        url: () => 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04',
        postDataJSON: () => ({ weekOffset: 0, dayIndex, recipeId }),
      }),
      fulfill,
    } as unknown as Route);
    expect(fulfill).toHaveBeenCalledOnce();
  };
  await assign(id, 2);
  let snapshot = control.groceryRows.snapshot('2026-05-04');
  expect(snapshot.groceryItems).toHaveLength(1);
  expect(snapshot.groceryItems[0]).toMatchObject({
    normalizedKey: 'pasta',
    quantity: { kind: 'scalar', value: { n: '200', d: '1' } },
    recipeIds: [id],
  });
  const rowId = snapshot.groceryItems[0]?.rowId;
  if (!rowId) throw new Error('Expected grocery row');
  await assign(MOCK_IDS.RECIPE_LASAGNA, 1);
  snapshot = control.groceryRows.snapshot('2026-05-04');
  const projected = snapshot.groceryItems.filter((row) => row.recipeIds?.includes(id));
  expect(projected).toHaveLength(1);
  expect(projected[0]?.rowId).toBe(rowId);
  const unrelated = snapshot.groceryItems.filter((row) => row.rowId !== rowId);
  expect(unrelated.length).toBeGreaterThan(0);
  for (const row of unrelated) expect(row.recipeIds).toEqual([MOCK_IDS.RECIPE_LASAGNA]);
});

it('reported-only search finds an incomplete flagged recipe without promoting it or losing its flag on detail read', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  const recipe = builders.recipe({
    id: MOCK_IDS.RECIPE_LASAGNA,
    isReady: false,
    importIssue: {
      reasons: ['ingredients', 'steps'],
      note: null,
      status: 'reported',
      isReimporting: false,
    },
  });
  await setupCommonRoutes(page as unknown as Page, undefined, { structuredEditor: recipe });
  const fulfill = vi.fn();
  const call = async (filters: Record<string, unknown>) => {
    fulfill.mockClear();
    await handlers.get('**/api/recipes/search')!({
      request: () => ({ method: () => 'POST', postDataJSON: () => ({ query: '', filters }) }),
      fulfill,
    } as unknown as Route);
    const result = fulfill.mock.calls[0]?.[0];
    if (!result) throw new Error('Expected search fulfill call');
    return result.json ?? JSON.parse(result.body);
  };
  expect((await call({})).data.results.some((item: any) => item.id === recipe.id)).toBe(false);
  const reported = (await call({ reportedOnly: true })).data;
  expect(reported.topPick).toBeNull();
  expect(reported.results).toEqual([
    expect.objectContaining({ id: recipe.id, importIssueStatus: 'reported' }),
  ]);
  fulfill.mockClear();
  await handlers.get('**/api/recipes/*')!({
    request: () => ({
      method: () => 'GET',
      url: () => `http://localhost/api/recipes/${recipe.id}`,
    }),
    fulfill,
  } as unknown as Route);
  const result = fulfill.mock.calls[0]?.[0];
  if (!result) throw new Error('Expected recipe detail fulfill call');
  expect(JSON.parse(result.body).recipe.importIssue).toEqual(recipe.importIssue);
});

it('food category mock preserves checks and conflicts on stale revisions across weeks', async () => {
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
  const common = await setupCommonRoutes(page as unknown as Page);
  const foodId = '09000000-0000-4000-8000-000000000001';
  const weeks = ['2026-11-09', '2026-11-16'] as const;
  const row = {
    foodId,
    displayName: 'onion',
    normalizedKey: 'onion',
    section: 'Produce',
    quantity: 2,
    quantityComplete: true,
    unitText: 'piece',
    categoryScope: 'food',
    categoryStatus: 'conflict',
    categoryRevision: null,
    categoryChoices: [{ normalizedKey: 'oignon', grocerySection: 'Pantry', source: 'legacy' }],
  };
  for (const weekStartDate of weeks)
    common.groceryRows.decorate({ weekStartDate, groceryItems: [{ ...row }] });
  const initial = common.groceryRows.snapshot(weeks[0]);
  const item = initial.groceryItems[0];
  if (!item) throw new Error('Expected initial grocery item');
  const checkedBody = {
    clientMutationId: '09000000-0000-4000-8000-000000000002',
    weekStartDate: weeks[0],
    rowId: item.rowId,
    expectedRowVersion: item.rowVersion,
    checked: true,
  };
  expect(common.groceryRows.mutate(weeks[0], 'item', checkedBody).status).toBe(200);
  const before = weeks.map((week) => common.groceryRows.snapshot(week));
  const call = async (body: unknown) => {
    const fulfill = vi.fn();
    const handler = handlers.get('**/api/foods/*/category');
    if (!handler) return { status: 404 };
    await handler({
      request: () => ({
        method: () => 'PATCH',
        url: () => `http://localhost/api/foods/${foodId}/category`,
        postDataJSON: () => body,
      }),
      fulfill,
      fallback: vi.fn(),
    } as unknown as Route);
    const response = fulfill.mock.calls[0]?.[0];
    if (!response) throw new Error('Expected route fulfill call');
    return { status: response.status ?? 200, json: response.json };
  };
  expect((await call({ grocerySection: 'Produce', expectedCategoryRevision: null })).status).toBe(
    204
  );
  const after = weeks.map((week) => common.groceryRows.snapshot(week));
  for (let i = 0; i < weeks.length; i++) {
    const beforeWeek = before[i];
    const afterWeek = after[i];
    const beforeItem = beforeWeek?.groceryItems[0];
    const afterItem = afterWeek?.groceryItems[0];
    if (!beforeWeek || !afterWeek || !beforeItem || !afterItem) {
      throw new Error(`Expected snapshot and item at week index ${i}`);
    }
    expect(afterWeek.groceryListVersion).toBe(beforeWeek.groceryListVersion);
    expect(afterWeek.groceryState).toEqual(beforeWeek.groceryState);
    expect(afterItem.rowVersion).toBe(beforeItem.rowVersion);
    expect(BigInt(afterWeek.presentationVersion)).toBeGreaterThan(
      BigInt(beforeWeek.presentationVersion)
    );
    expect(afterItem).toMatchObject({
      categoryStatus: 'resolved',
      categoryChoices: row.categoryChoices,
    });
    expect(afterItem.categoryRevision).toBeTruthy();
  }
  expect((await call({ grocerySection: 'Pantry', expectedCategoryRevision: null })).status).toBe(
    409
  );
  expect((await call({ grocerySection: 'Pantry' })).status).toBe(409);
  expect(weeks.map((week) => common.groceryRows.snapshot(week))).toEqual(after);
  expect(page.evaluate).toHaveBeenCalledTimes(2);
  expect(
    (
      await call({
        grocerySection: 'Pantry',
        expectedCategoryRevision: after[0]?.groceryItems[0]?.categoryRevision,
      })
    ).status
  ).toBe(204);
  expect(common.groceryRows.snapshot(weeks[0]).groceryState).toEqual(before[0]?.groceryState);
  expect(common.groceryRows.snapshot(weeks[0]).groceryListVersion).not.toBe(
    after[0]?.groceryListVersion
  );
  common.groceryRows.decorate({ weekStartDate: weeks[0], groceryItems: [{ ...row }] });
  expect(common.groceryRows.snapshot(weeks[0]).groceryItems[0]?.section).toBe('Pantry');
  const replay = common.groceryRows.mutate(weeks[0], 'item', checkedBody);
  expect(replay.json).toMatchObject({
    rows: [
      {
        section: 'Pantry',
        categoryRevision: common.groceryRows.snapshot(weeks[0]).groceryItems[0]?.categoryRevision,
      },
    ],
  });
});

it('recovery preflight is read-only and stale destination revisions reject before household replacement', async () => {
  const handlers = new Map<Parameters<Page['route']>[0], (route: Route) => Promise<unknown>>();
  const page = {
    route: vi.fn(
      async (pattern: Parameters<Page['route']>[0], handler: (route: Route) => Promise<unknown>) =>
        handlers.set(pattern, handler)
    ),
    evaluate: vi.fn().mockResolvedValue(undefined),
  };
  let revision = 'a'.repeat(64);
  const destination = () => ({
    version: 1,
    revision,
    generation: null,
    membershipSha256: 'b'.repeat(64),
    overridesSha256: 'c'.repeat(64),
    historySha256: 'd'.repeat(64),
    documents: [{ revision: 'fixture.destination', sha256: 'f'.repeat(64) }],
  });
  const common = await setupCommonRoutes(page as unknown as Page, undefined, {
    recoveryDestination: destination,
    recoveryRequiresExpectedDestinationRevision: true,
  });
  const call = async (pattern: string, method: string, path: string, body?: unknown) => {
    const fulfill = vi.fn();
    const fallback = vi.fn();
    const handler = handlers.get(pattern);
    expect(handler).toBeDefined();
    await handler!({
      request: () => ({
        method: () => method,
        url: () => `http://localhost${path}`,
        postDataJSON: () => body,
      }),
      fulfill,
      fallback,
      continue: vi.fn(),
    } as unknown as Route);
    const response = fulfill.mock.calls[0]?.[0];
    return response
      ? {
          status: response.status ?? 200,
          json: response.json ?? JSON.parse(response.body),
          fallback,
        }
      : { status: null, json: null, fallback };
  };
  const saved = await call(
    '**/api/management/recovery/snapshots',
    'POST',
    '/api/management/recovery/snapshots'
  );
  await call('**/api/family', 'POST', '/api/family', { name: 'Protected later member' });
  const count = common.readFamilyCount();
  const path = `/api/management/recovery/restore/${saved.json.snapshotId}`;
  const preflight = await call(
    '**/api/management/recovery/restore/*/preflight',
    'GET',
    `${path}/preflight`
  );
  expect(preflight.status).toBe(200);
  expect(preflight.json).toEqual({
    snapshotId: saved.json.snapshotId,
    manifestSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    destination: destination(),
    requiresExpectedDestinationRevision: true,
  });
  expect(common.readFamilyCount()).toBe(count);
  const wrongMethod = await call(
    '**/api/management/recovery/restore/*/preflight',
    'POST',
    `${path}/preflight`
  );
  expect(wrongMethod.fallback).toHaveBeenCalledOnce();
  revision = 'e'.repeat(64);
  expect(
    (
      await call('**/api/management/recovery/restore/*', 'POST', path, {
        expectedDestinationRevision: preflight.json.destination.revision,
      })
    ).status
  ).toBe(409);
  expect((await call('**/api/management/recovery/restore/*', 'POST', path)).status).toBe(409);
  expect(
    (
      await call('**/api/management/recovery/restore/*', 'POST', path, {
        expectedDestinationRevision: revision,
        invented: true,
      })
    ).status
  ).toBe(400);
  expect(common.readFamilyCount()).toBe(count);
  expect(
    (
      await call('**/api/management/recovery/restore/*', 'POST', path, {
        expectedDestinationRevision: revision,
      })
    ).status
  ).toBe(200);
  expect(common.readFamilyCount()).toBe(count - 1);
});

it.each(['item', 'bulk'] as const)(
  'common exact restore advances the grocery epoch before old %s write or receipt replay',
  async (kind) => {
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
    const common = await setupCommonRoutes(page as unknown as Page);
    const schedule = { ...builders.scheduleDays(), groceryItems: builders.groceryItems(['Onion']) };
    common.groceryRows.decorate(schedule);
    const initial = common.groceryRows.snapshot(schedule.weekStartDate);
    const row = initial.groceryItems[0];
    if (!row) throw new Error('Expected initial grocery row');
    const body: Record<string, unknown> = {
      weekStartDate: initial.weekStartDate,
      clientMutationId: MOCK_IDS.RECIPE_TACOS,
      expectedPresentationEpoch: initial.presentationEpoch,
      ...(kind === 'item'
        ? { rowId: row.rowId, expectedRowVersion: row.rowVersion, checked: true }
        : { expectedListVersion: initial.groceryListVersion, checks: { [row.rowId]: true } }),
    };
    const call = async (pattern: string, method: string, path: string, input?: unknown) => {
      const fulfill = vi.fn();
      await handlers.get(pattern)!({
        request: () => ({
          method: () => method,
          url: () => `http://localhost${path}`,
          postDataJSON: () => input,
        }),
        fulfill,
        fallback: vi.fn(),
        continue: vi.fn(),
      } as unknown as Route);
      const response = fulfill.mock.calls[0]?.[0];
      if (!response) throw new Error('Expected route fulfill call');
      return { status: response.status ?? 200, json: response.json ?? JSON.parse(response.body) };
    };
    const pattern = `**/api/schedule/*/grocery${kind === 'item' ? '/item' : ''}**`;
    const path = `/api/schedule/0/grocery${kind === 'item' ? '/item' : ''}?referenceWeekStartDate=${initial.weekStartDate}`;
    expect((await call(pattern, 'PATCH', path, body)).status).toBe(200);
    const saved = await call(
      '**/api/management/recovery/snapshots',
      'POST',
      '/api/management/recovery/snapshots'
    );
    const restore = `/api/management/recovery/restore/${saved.json.snapshotId}`;
    expect((await call('**/api/management/recovery/restore/*', 'POST', restore)).status).toBe(200);
    const restored = common.groceryRows.snapshot(initial.weekStartDate);
    expect(restored.presentationEpoch).not.toBe(initial.presentationEpoch);
    const preflight = await call(
      '**/api/management/recovery/restore/*/preflight',
      'GET',
      `${restore}/preflight`
    );
    expect(preflight.json.destination.generation).toBe(
      restored.presentationEpoch.replaceAll('-', '')
    );
    expect(await call(pattern, 'PATCH', path, body)).toMatchObject({
      status: 409,
      json: { code: 'epoch_conflict' },
    });
    const fresh = {
      ...body,
      clientMutationId: MOCK_IDS.RECIPE_LASAGNA,
      expectedRowVersion: restored.groceryItems[0]?.rowVersion,
      expectedListVersion: restored.groceryListVersion,
    };
    expect(await call(pattern, 'PATCH', path, fresh)).toMatchObject({
      status: 409,
      json: { code: 'epoch_conflict' },
    });
    expect(common.groceryRows.snapshot(initial.weekStartDate)).toEqual(restored);
    expect(
      (
        await call(pattern, 'PATCH', path, {
          ...fresh,
          expectedPresentationEpoch: restored.presentationEpoch,
        })
      ).status
    ).toBe(200);
  }
);

describe('retire-recipe-category mock API parity', () => {
  async function setupMockHandlers() {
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
    await setupCommonRoutes(page as unknown as Page);
    const findHandler = (urlStr: string) => {
      const url = new URL(urlStr);
      for (const [pattern, handler] of [...handlers.entries()].reverse()) {
        if (typeof pattern === 'function' && pattern(url)) return handler;
        if (
          typeof pattern === 'string' &&
          pattern === '**/api/discovery*' &&
          url.pathname === '/api/discovery'
        )
          return handler;
        if (
          typeof pattern === 'string' &&
          pattern === '**/api/recipes/*' &&
          /^\/api\/recipes\/[^/]+$/.test(url.pathname)
        )
          return handler;
        if (
          typeof pattern === 'string' &&
          pattern === '**/api/recipes/*/share' &&
          /^\/api\/recipes\/[^/]+\/share$/.test(url.pathname)
        )
          return handler;
        if (
          typeof pattern === 'string' &&
          pattern === '**/api/recipes/import-bundle' &&
          url.pathname === '/api/recipes/import-bundle'
        )
          return handler;
      }
      return undefined;
    };
    const call = async (method: string, urlStr: string, body?: unknown) => {
      const handler = findHandler(urlStr);
      if (!handler) throw new Error(`No handler for ${method} ${urlStr}`);
      const fulfill = vi.fn();
      await handler({
        request: () => ({
          method: () => method,
          url: () => urlStr,
          headers: () => ({ 'x-family-member-id': MOCK_IDS.MEMBER_ALEX }),
          postDataJSON: () => body,
        }),
        fulfill,
        fallback: vi.fn(),
        continue: vi.fn(),
      } as unknown as Route);
      const reply = fulfill.mock.calls[0]?.[0];
      if (!reply) throw new Error(`Expected fulfill for ${method} ${urlStr}`);
      return { status: reply.status ?? 200, body: reply.json ?? JSON.parse(reply.body) };
    };
    return { call };
  }

  it('filters GET /api/discovery by mealType and omits category on RecipeDto responses', async () => {
    const { call } = await setupMockHandlers();

    const supperRes = await call('GET', 'http://localhost/api/discovery?mealType=Supper');
    expect(supperRes.status).toBe(200);
    expect(supperRes.body.data.length).toBeGreaterThan(0);
    for (const item of supperRes.body.data) {
      expect('category' in item).toBe(false);
    }

    const lunchRes = await call('GET', 'http://localhost/api/discovery?mealType=Lunch');
    expect(lunchRes.status).toBe(200);
    expect(lunchRes.body.data).toEqual([]);

    const omittedRes = await call('GET', 'http://localhost/api/discovery');
    expect(omittedRes.status).toBe(200);
    expect(omittedRes.body.data.length).toBe(supperRes.body.data.length);

    const detailRes = await call('GET', `http://localhost/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`);
    expect('category' in detailRes.body.recipe).toBe(false);

    const shareRes = await call(
      'GET',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}/share`
    );
    expect('category' in shareRes.body.data.recipe).toBe(false);

    const legacyImportRes = await call('POST', 'http://localhost/api/recipes/import-bundle', {
      version: '1.0',
      recipe: {
        name: 'Legacy Dinner Lasagna',
        ingredients: ['Pasta'],
        instructions: [{ name: 'Bake', itemListElement: [{ text: 'Bake 30m' }] }],
        category: 'Dinner',
        isSynthesized: false,
      },
      info: { exportedAtUtc: '2026-05-01T00:00:00Z', bundleSource: 'wfs-share' },
      originals: [],
    });
    expect(legacyImportRes.status).toBe(201);
    expect('category' in legacyImportRes.body.data).toBe(false);
    expect(legacyImportRes.body.data.mealTypes).toEqual(['Supper']);
  });
});

describe('unify-supper-plan-model mock-api plan emission', () => {
  it('emits explicit plan across schedule, bootstrap, SSE connected, week_updated, and slot_updated', async () => {
    const empty = builders.scheduleDays();
    for (const day of empty.days) {
      expect(day.plan).toEqual({ kind: 'empty' });
    }

    const routes: Array<{
      pattern: Parameters<Page['route']>[0];
      handler: (route: Route) => Promise<unknown>;
    }> = [];
    const evaluate = vi.fn().mockResolvedValue(undefined);
    const page = {
      route: vi.fn(
        async (
          pattern: Parameters<Page['route']>[0],
          handler: (route: Route) => Promise<unknown>
        ) => {
          routes.push({ pattern, handler });
        }
      ),
      evaluate,
      context: () => ({
        cookies: async () => [{ name: 'h_access', value: 'ok' }],
      }),
    };
    await setupCommonRoutes(page as unknown as Page);

    const call = async (method: string, urlString: string, body?: unknown) => {
      const url = new URL(urlString);
      for (let i = routes.length - 1; i >= 0; i--) {
        const entry = routes[i]!;
        const matches =
          typeof entry.pattern === 'function'
            ? entry.pattern(url)
            : entry.pattern instanceof RegExp
              ? entry.pattern.test(url.href)
              : typeof entry.pattern === 'string'
                ? new RegExp(
                    '^' +
                      entry.pattern
                        .split('**')
                        .map((part) =>
                          part
                            .split('*')
                            .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
                            .join('[^/]*')
                        )
                        .join('.*') +
                      '$'
                  ).test(url.href)
                : false;
        if (!matches) continue;
        let result: any;
        let fellBack = false;
        await entry.handler({
          request: () => ({
            method: () => method,
            url: () => url.href,
            headers: () => ({ 'x-family-member-id': MOCK_IDS.MEMBER_ALEX }),
            postDataJSON: () => body,
          }),
          fulfill: async (value: any) => {
            result = value;
          },
          fallback: async () => {
            fellBack = true;
          },
          continue: async () => {
            fellBack = true;
          },
        } as unknown as Route);
        if (!fellBack) {
          return {
            status: result?.status ?? 200,
            json:
              result?.json ??
              (result?.body && result?.contentType !== 'text/event-stream'
                ? JSON.parse(result.body)
                : undefined),
            body: result?.body,
          };
        }
      }
      throw new Error(`No route matched ${method} ${urlString}`);
    };

    // Assign meal on Tuesday (dayIndex 1)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 1,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
    });
    const weekUpdatedPayload = evaluate.mock.calls.find(([, arg]) => Array.isArray(arg?.days))?.[1];
    expect(weekUpdatedPayload.days[1].plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: expect.objectContaining({ id: MOCK_IDS.RECIPE_CHICKEN }) }],
    });

    // Save non-cooking plans on Wednesday (default) and Thursday (mystery), plus slot_updated
    evaluate.mockClear();
    await call('POST', 'http://localhost/api/schedule/day/2026-05-06/validate', {
      status: 3,
    });
    const slotDefault = evaluate.mock.calls.find(([, arg]) => arg?.date === '2026-05-06')?.[1];
    expect(slotDefault.plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'order_in', customLabel: null },
    });

    evaluate.mockClear();
    await call('POST', 'http://localhost/api/schedule/day/2026-05-07/validate', {
      status: 3,
      nonCooking: { kind: 'mystery', customLabel: null },
    });
    const slotMystery = evaluate.mock.calls.find(([, arg]) => arg?.date === '2026-05-07')?.[1];
    expect(slotMystery.plan).toEqual({ kind: 'mystery' });

    // GET /api/schedule, GET /api/bootstrap, and SSE connected all emit matching plans
    const sched = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(sched.days[0].plan).toEqual({ kind: 'empty' });
    expect(sched.days[1].plan.kind).toBe('meal');
    expect(headlineDish(sched.days[1].plan)?.recipe.id).toBe(MOCK_IDS.RECIPE_CHICKEN);
    expect(sched.days[2].plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'order_in', customLabel: null },
    });
    expect(sched.days[3].plan).toEqual({ kind: 'mystery' });

    const bootstrap = (await call('GET', 'http://localhost/api/bootstrap')).json.data;
    expect(bootstrap.currentWeek.days.map((d: any) => d.plan.kind)).toEqual([
      'empty',
      'meal',
      'notCooking',
      'mystery',
      'empty',
      'empty',
      'empty',
    ]);

    const streamRes = await call('GET', 'http://localhost/api/stream');
    const connectedJson = JSON.parse(String(streamRes.body).split('data: ')[1]!.split('\n\n')[0]!);
    expect(connectedJson.schedule.days.map((d: any) => d.plan.kind)).toEqual([
      'empty',
      'meal',
      'notCooking',
      'mystery',
      'empty',
      'empty',
      'empty',
    ]);
  });

  it('syncs mutated schedule days in mockNonCookingSchedule and emits plan in mockSseWithSlotUpdate', async () => {
    const routes: Array<{
      pattern: Parameters<Page['route']>[0];
      handler: (route: Route) => Promise<unknown>;
    }> = [];
    const page = {
      route: vi.fn(
        async (
          pattern: Parameters<Page['route']>[0],
          handler: (route: Route) => Promise<unknown>
        ) => {
          routes.push({ pattern, handler });
        }
      ),
      evaluate: vi.fn().mockResolvedValue(undefined),
    };

    const schedule = builders.scheduleDays();
    schedule.days[0]!.status = 3;
    schedule.days[0]!.plan = {
      kind: 'notCooking',
      notCooking: { kind: 'eating_out', customLabel: 'Bistro' },
    } as any;
    schedule.days[1]!.plan = {
      kind: 'meal',
      dishes: [{ role: 'main', recipe: builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_LASAGNA }) }],
    } as any;
    await mockNonCookingSchedule(page as unknown as Page, schedule as any);

    const scheduleHandler = routes.find(
      (r) => typeof r.pattern === 'string' && r.pattern === '**/api/schedule**'
    )!.handler;
    const callSched = async (method: string, path: string, body?: unknown) => {
      const fulfill = vi.fn();
      await scheduleHandler({
        request: () => ({
          method: () => method,
          url: () => 'http://localhost' + path,
          postDataJSON: () => body,
        }),
        fulfill,
        fallback: vi.fn(),
      } as unknown as Route);
      return fulfill.mock.calls[0]?.[0];
    };

    const read = (await callSched('GET', '/api/schedule')).json.data;
    expect(read.days[0].plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'eating_out', customLabel: 'Bistro' },
    });
    expect(read.days[1].plan.kind).toBe('meal');
    expect(headlineDish(read.days[1].plan)?.recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);

    await callSched('POST', '/api/schedule/move', { fromIndex: 1, toIndex: 2 });
    const afterMove = (await callSched('GET', '/api/schedule')).json.data;
    expect(afterMove.days[1].plan).toEqual({ kind: 'empty' });
    expect(afterMove.days[2].plan.kind).toBe('meal');
    expect(headlineDish(afterMove.days[2].plan)?.recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);

    await callSched('DELETE', `/api/schedule/day/${afterMove.days[0].date}/remove`);
    const afterRemove = (await callSched('GET', '/api/schedule')).json.data;
    expect(afterRemove.days[0].plan).toEqual({ kind: 'empty' });

    const recipe = builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_CHICKEN });
    await mockSseWithSlotUpdate(page as unknown as Page, {
      date: '2026-05-04',
      plan: { kind: 'meal', dishes: [{ role: 'main', recipe }] } as any,
      status: 0,
    });
    const sseHandler = routes.at(-1)!.handler;
    const sseFulfill = vi.fn();
    await sseHandler({ fulfill: sseFulfill } as unknown as Route);
    const body = String(sseFulfill.mock.calls[0]?.[0]?.body);
    const slotFrame = JSON.parse(body.split('event: slot_updated\ndata: ')[1]!.split('\n\n')[0]!);
    expect(slotFrame.plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe }],
    });
    expect(slotFrame.recipe).toBeUndefined();
    expect(slotFrame.nonCooking).toBeUndefined();
  });
});

function createHostingHarness(
  options?: Parameters<typeof setupCommonRoutes>[2] & {
    withAuthCookie?: boolean;
  }
) {
  const routes: Array<{
    pattern: Parameters<Page['route']>[0];
    handler: (route: Route) => Promise<unknown>;
  }> = [];
  const evaluate = vi.fn().mockResolvedValue(undefined);
  const hasCookie = options?.withAuthCookie ?? true;
  const page = {
    route: vi.fn(
      async (
        pattern: Parameters<Page['route']>[0],
        handler: (route: Route) => Promise<unknown>
      ) => {
        routes.push({ pattern, handler });
      }
    ),
    evaluate,
    context: () => ({
      cookies: async () => (hasCookie ? [{ name: 'h_access', value: 'ok' }] : []),
    }),
  };

  const call = async (
    method: string,
    urlString: string,
    body?: unknown,
    headers: Record<string, string> = { 'x-family-member-id': MOCK_IDS.MEMBER_ALEX }
  ) => {
    const url = new URL(urlString);
    for (let i = routes.length - 1; i >= 0; i--) {
      const entry = routes[i]!;
      const matches =
        typeof entry.pattern === 'function'
          ? entry.pattern(url)
          : entry.pattern instanceof RegExp
            ? entry.pattern.test(url.href)
            : typeof entry.pattern === 'string'
              ? new RegExp(
                  '^' +
                    entry.pattern
                      .split('**')
                      .map((part) =>
                        part
                          .split('*')
                          .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
                          .join('[^/]*')
                      )
                      .join('.*') +
                    '$'
                ).test(url.href)
              : false;
      if (!matches) continue;
      let result: any;
      let fellBack = false;
      await entry.handler({
        request: () => ({
          method: () => method,
          url: () => url.href,
          headers: () => headers,
          postDataJSON: () => body,
        }),
        fulfill: async (value: any) => {
          result = value;
        },
        fallback: async () => {
          fellBack = true;
        },
        continue: async () => {
          fellBack = true;
        },
      } as unknown as Route);
      if (!fellBack) {
        return {
          status: result?.status ?? 200,
          headers: result?.headers ?? {},
          json:
            result?.json ??
            (result?.body && result?.contentType !== 'text/event-stream'
              ? JSON.parse(result.body)
              : undefined),
          body: result?.body,
        };
      }
    }
    throw new Error(`No route matched ${method} ${urlString}`);
  };

  return { page, routes, evaluate, call };
}

describe('hosting occasion Slice 1 mock routes', () => {
  const createHarness = createHostingHarness;

  it('returns setup defaults and rejects unauthorized or guest-token household calls', async () => {
    const authed = createHarness();
    await setupCommonRoutes(authed.page as unknown as Page);

    const defaults = await authed.call('GET', 'http://localhost/api/hosting/setup-defaults');
    expect(defaults.status).toBe(200);
    expect(defaults.json.data.members).toEqual([
      {
        familyMemberId: MOCK_IDS.MEMBER_ALEX,
        displayName: 'Alex',
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
      {
        familyMemberId: MOCK_IDS.MEMBER_JORDAN,
        displayName: 'Jordan',
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
    ]);

    const guestBearer = await authed.call(
      'GET',
      'http://localhost/api/hosting/setup-defaults',
      undefined,
      { authorization: 'Bearer t_mock_guest_token' }
    );
    expect(guestBearer.status).toBe(401);

    const guestSecret = await authed.call(
      'GET',
      'http://localhost/api/hosting/setup-defaults',
      undefined,
      { 'x-hearth-secret': 't_mock_guest_token' }
    );
    expect(guestSecret.status).toBe(401);

    const unauthed = createHarness({ withAuthCookie: false });
    await setupCommonRoutes(unauthed.page as unknown as Page);
    const missingAuth = await unauthed.call(
      'GET',
      'http://localhost/api/hosting/setup-defaults',
      undefined,
      {}
    );
    expect(missingAuth.status).toBe(401);
  });

  it('creates hosting occasions, enforces validation/conflicts/idempotency, and surfaces HostingPlanDto in bootstrap & schedule', async () => {
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    // Rejects >80 scalar title
    const tooLong = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'A'.repeat(81),
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(tooLong.status).toBe(400);

    // Rejects past date
    const past = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-03',
      title: 'Too late',
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(past.status).toBe(400);

    // Blank title falls back to "We're hosting"
    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: '   ',
      guests: [{ name: 'Grandma', dietaryRestrictions: null }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    expect(created.json.data.title).toBe("We're hosting");
    expect(created.json.data.status).toBe('open');
    expect(created.json.data.canShare).toBe(false);
    expect(created.json.data.headcount).toBe(3);
    expect(created.json.data.participants).toHaveLength(3);

    // Replay with same mutationId returns same occasion without 409
    const replayed = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: '   ',
      guests: [{ name: 'Grandma', dietaryRestrictions: null }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(replayed.status).toBe(201);
    expect(replayed.json.data.id).toBe(created.json.data.id);

    // Second occasion on same date returns 409
    const dupDate = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'Conflict',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440002',
    });
    expect(dupDate.status).toBe(409);

    // Occupied recipe date returns 409
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 1,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
    });
    const occupiedDate = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-05',
      title: 'Occupied',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440003',
    });
    expect(occupiedDate.status).toBe(409);

    // Surface HostingPlanDto on GET /api/schedule and GET /api/bootstrap
    const schedule = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(schedule.days[5].plan).toMatchObject({
      kind: 'hosting',
      occasionId: created.json.data.id,
      title: "We're hosting",
      status: 'open',
      canShare: false,
      votedCount: 0,
      voterCount: 3,
      headcount: 3,
    });

    const bootstrap = (await call('GET', 'http://localhost/api/bootstrap')).json.data;
    expect(bootstrap.currentWeek.days[5].plan).toMatchObject({
      kind: 'hosting',
      occasionId: created.json.data.id,
      status: 'open',
    });
  });

  it('supports candidates, deterministic links, anonymous scrubbed guest reads, and idempotent voting', async () => {
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: "Grandma's Birthday",
      excludedFamilyMemberIds: [MOCK_IDS.MEMBER_JORDAN],
      guests: [{ name: 'Grandma' }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');
    const jordan = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    );
    expect(grandma).toBeDefined();
    expect(jordan.included).toBe(false);

    // GET /api/hosting/{id} and 404
    const fetched = await call('GET', `http://localhost/api/hosting/${occasionId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.data.title).toBe("Grandma's Birthday");
    const missing = await call(
      'GET',
      'http://localhost/api/hosting/aa0e8400-e29b-41d4-a716-446655449999'
    );
    expect(missing.status).toBe(404);

    // Add 1st dish -> canShare false; re-add keeps 1 copy; add 2nd dish -> canShare true
    const cand1 = await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440010',
    });
    expect(cand1.status).toBe(200);
    expect(cand1.json.data.canShare).toBe(false);
    expect(cand1.json.data.shortlist).toHaveLength(1);

    const readd = await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440011',
    });
    expect(readd.status).toBe(200);
    expect(readd.json.data.shortlist).toHaveLength(1);

    const cand2 = await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440012',
    });
    expect(cand2.status).toBe(200);
    expect(cand2.json.data.canShare).toBe(true);
    expect(cand2.json.data.shortlist).toHaveLength(2);

    const schedAfterCands = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(schedAfterCands.days[5].plan.canShare).toBe(true);

    // Excluded household member cannot receive link (404)
    const jordanLink = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${jordan.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440013' }
    );
    expect(jordanLink.status).toBe(404);

    // Issue deterministic link for Grandma
    const link1 = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440014' }
    );
    const link2 = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440015' }
    );
    expect(link1.status).toBe(200);
    expect(link1.json.data.token).toBe(link2.json.data.token);
    expect(link1.json.data.token).not.toContain('.');
    expect(link1.json.data.path).toBe(`/hosting/${link1.json.data.token}`);

    // Guest token rejected on household endpoints
    const guestOnHousehold = await call(
      'GET',
      `http://localhost/api/hosting/${occasionId}`,
      undefined,
      { authorization: `Bearer ${link1.json.data.token}` }
    );
    expect(guestOnHousehold.status).toBe(401);

    // Unknown token -> 200 expired / notActive
    const unknownGuest = await call(
      'GET',
      'http://localhost/api/hosting/guest/t_mock_unknown',
      undefined,
      {}
    );
    expect(unknownGuest.status).toBe(200);
    expect(unknownGuest.json.data.state).toBe('expired');
    expect(unknownGuest.json.data.expiredReason).toBe('notActive');

    // Anonymous guest read (no household headers/cookies)
    const anonHarness = createHarness({ withAuthCookie: false });
    // Reuse same routes via original page routes? Use empty headers on `call` directly (guest route doesn't read cookies)
    const guestRead = await call(
      'GET',
      `http://localhost/api/hosting/guest/${link1.json.data.token}`,
      undefined,
      {}
    );
    expect(guestRead.status).toBe(200);
    expect(guestRead.json.data.state).toBe('voting');
    expect(guestRead.json.data.me.hasVoted).toBe(false);
    expect(guestRead.json.data.dishes).toHaveLength(2);
    for (const dish of guestRead.json.data.dishes) {
      expect(Object.keys(dish).sort()).toEqual([
        'description',
        'heroUrl',
        'ingredientLines',
        'myVote',
        'recipeId',
        'title',
      ]);
      expect(dish.totalTimeDisplay).toBeUndefined();
      expect(dish.voteCount).toBeUndefined();
      expect(dish.notes).toBeUndefined();
      expect(dish.rating).toBeUndefined();
      expect(dish.instructions).toBeUndefined();
    }

    // Opening link transitioned Grandma from notYet -> opened in overview
    const afterOpen = await call('GET', `http://localhost/api/hosting/${occasionId}`);
    const grandmaAfterOpen = afterOpen.json.data.participants.find((p: any) => p.id === grandma.id);
    expect(grandmaAfterOpen.status).toBe('opened');

    // Vote on unknown dish -> 404; inactive token -> 410
    const badDish = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_CARBONARA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440016' },
      {}
    );
    expect(badDish.status).toBe(404);

    const badTokenVote = await call(
      'PUT',
      `http://localhost/api/hosting/guest/t_mock_unknown/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440017' },
      {}
    );
    expect(badTokenVote.status).toBe(410);

    // Vote 1st dish -> hasVoted true, hasCompletedOnce false, status still opened
    const vote1 = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440018' },
      {}
    );
    expect(vote1.status).toBe(200);
    expect(vote1.json.data.hasCompletedOnce).toBe(false);

    // Idempotent replay + overwrite vote on same dish (no double counting)
    const vote1Replay = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440018' },
      {}
    );
    expect(vote1Replay.status).toBe(200);

    const vote1Change = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440019' },
      {}
    );
    expect(vote1Change.status).toBe(200);
    expect(vote1Change.json.data.vote).toBe('pass');

    const guestMid = await call(
      'GET',
      `http://localhost/api/hosting/guest/${link1.json.data.token}`,
      undefined,
      {}
    );
    expect(guestMid.json.data.me.hasVoted).toBe(true);
    expect(guestMid.json.data.dishes[0].myVote).toBe('pass');

    // Vote 2nd dish -> status becomes 'voted' and schedule votedCount becomes 1
    const vote2 = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440020' },
      {}
    );
    expect(vote2.status).toBe(200);
    expect(vote2.json.data.hasCompletedOnce).toBe(true);

    const afterVoted = await call('GET', `http://localhost/api/hosting/${occasionId}`);
    expect(afterVoted.json.data.participants.find((p: any) => p.id === grandma.id).status).toBe(
      'voted'
    );
    expect(
      afterVoted.json.data.shortlist.find((d: any) => d.recipeId === MOCK_IDS.RECIPE_LASAGNA)
        .voteCount
    ).toBe(1);

    const schedAfterVote = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(schedAfterVote.days[5].plan.votedCount).toBe(1);
    expect(schedAfterVote.days[5].plan.voterCount).toBe(2);
    void anonHarness;
  });

  it('enforces X-Demo-Generation on hosting mutations and returns it on guest GET in demoMode', async () => {
    let gen = '11111111-1111-4111-8111-111111111111';
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page, undefined, {
      demoMode: true,
      demoGeneration: () => gen,
    });

    const staleCreate = await call(
      'POST',
      'http://localhost/api/hosting',
      {
        supperDate: '2026-05-09',
        title: 'Demo Supper',
        guests: [{ name: 'Grandma' }],
        mutationId: MOCK_IDS.HOSTING_MUTATION_01,
      },
      { 'x-demo-generation': 'stale-gen' }
    );
    expect(staleCreate.status).toBe(412);

    const created = await call(
      'POST',
      'http://localhost/api/hosting',
      {
        supperDate: '2026-05-09',
        title: 'Demo Supper',
        guests: [{ name: 'Grandma' }],
        mutationId: MOCK_IDS.HOSTING_MUTATION_01,
      },
      { 'x-demo-generation': gen }
    );
    expect(created.status).toBe(201);
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');

    await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/candidates`,
      {
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440030',
      },
      { 'x-demo-generation': gen }
    );
    const link = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440031' },
      { 'x-demo-generation': gen }
    );

    const guestGet = await call(
      'GET',
      `http://localhost/api/hosting/guest/${link.json.data.token}`,
      undefined,
      {}
    );
    expect(guestGet.status).toBe(200);
    expect(guestGet.headers['X-Demo-Generation']).toBe(gen);

    gen = '22222222-2222-4222-8222-222222222222';
    const staleVote = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440032' },
      { 'x-demo-generation': '11111111-1111-4111-8111-111111111111' }
    );
    expect(staleVote.status).toBe(412);
  });

  it('supports PATCH title/member toggles, participant add/remove, candidate removal, and dietary restrictions with SSE & portions sync', async () => {
    const { page, call, evaluate } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'Saturday Supper',
      guests: [{ name: 'Grandma', dietaryRestrictions: 'no peanuts' }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');
    expect(created.json.data.headcount).toBe(3);
    expect(created.json.data.portions).toBe(3);

    // SupperServings marks hosting date read-only with headcount and rejects PUT edits
    const servingsInitial = (
      await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0')
    ).json.data;
    const hostingDayServing = servingsInitial.days.find((d: any) => d.date === '2026-05-09');
    expect(hostingDayServing).toMatchObject({
      date: '2026-05-09',
      servings: 3,
      overrideServings: 3,
      editable: false,
    });
    const rejectedServingPut = await call('PUT', 'http://localhost/api/schedule/servings', {
      referenceWeekStartDate: servingsInitial.referenceWeekStartDate,
      weekOffset: 0,
      expectedVersion: servingsInitial.version,
      days: [{ date: '2026-05-09', servings: 8 }],
    });
    expect(rejectedServingPut.status).toBe(400);

    // PATCH validation: single-intent & length
    expect(
      (
        await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
          title: 'Both',
          toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
          included: false,
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440040',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
          title: 'A'.repeat(81),
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440041',
        })
      ).status
    ).toBe(400);

    // PATCH title + idempotent replay
    evaluate.mockClear();
    const patchedTitle = await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      title: '  Updated Supper  ',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440042',
    });
    expect(patchedTitle.status).toBe(200);
    expect(patchedTitle.json.data.title).toBe('Updated Supper');
    const titleReplay = await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      title: '  Updated Supper  ',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440042',
    });
    expect(titleReplay.status).toBe(200);
    expect(
      evaluate.mock.calls.some(
        ([, payload]) => payload?.type === 'hosting_updated' && payload.revision != null
      )
    ).toBe(true);

    // Issue Jordan's link, toggle Jordan out -> link becomes notActive; toggle back in -> active again
    const jordan = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    );
    const jordanLink = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${jordan.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440043' }
    );
    expect(jordanLink.status).toBe(200);

    const toggledOut = await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
      included: false,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440044',
    });
    expect(toggledOut.status).toBe(200);
    expect(toggledOut.json.data.headcount).toBe(2);
    expect(toggledOut.json.data.portions).toBe(2);

    const jordanReadOut = await call(
      'GET',
      `http://localhost/api/hosting/guest/${jordanLink.json.data.token}`,
      undefined,
      {}
    );
    expect(jordanReadOut.json.data.state).toBe('expired');
    expect(jordanReadOut.json.data.expiredReason).toBe('notActive');

    const jordanWriteOut = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${jordanLink.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440045' },
      {}
    );
    expect(jordanWriteOut.status).toBe(410);

    // SupperServings reflects updated headcount=2
    const servingsAfterToggle = (
      await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0')
    ).json.data;
    expect(servingsAfterToggle.days.find((d: any) => d.date === '2026-05-09').servings).toBe(2);

    await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
      included: true,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440046',
    });
    const jordanReadBack = await call(
      'GET',
      `http://localhost/api/hosting/guest/${jordanLink.json.data.token}`,
      undefined,
      {}
    );
    expect(jordanReadBack.json.data.state).toBe('voting');

    // POST /participants: invalid name (400), duplicate case-insensitive (409), dietary >200 (400), valid (200)
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/participants`, {
          name: '   ',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440047',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/participants`, {
          name: 'grandma',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440048',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/participants`, {
          name: 'Grandpa',
          dietaryRestrictions: 'x'.repeat(201),
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440049',
        })
      ).status
    ).toBe(400);

    const addedGrandpa = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants`,
      {
        name: 'Grandpa',
        dietaryRestrictions: 'no shellfish',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440050',
      }
    );
    expect(addedGrandpa.status).toBe(200);
    expect(addedGrandpa.json.data.headcount).toBe(4);
    const grandpa = addedGrandpa.json.data.participants.find(
      (p: any) => p.displayName === 'Grandpa'
    );
    expect(grandpa.dietaryRestrictions).toBe('no shellfish');

    // Add 2 dishes, Grandma & Grandpa vote, then remove 1 candidate -> clears only that dish's votes & drops canShare
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440051',
    });
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440052',
    });
    const grandmaLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440053',
        }
      )
    ).json.data;
    const grandpaLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${grandpa.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440054',
        }
      )
    ).json.data;

    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440055' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandpaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440056' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandpaLink.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440057' },
      {}
    );

    const removedCandidate = await call(
      'DELETE',
      `http://localhost/api/hosting/${occasionId}/candidates/${MOCK_IDS.RECIPE_CHICKEN}`,
      undefined,
      {
        'x-family-member-id': MOCK_IDS.MEMBER_ALEX,
        'x-mutation-id': 'cc0e8400-e29b-41d4-a716-446655440058',
      }
    );
    expect(removedCandidate.status).toBe(200);
    expect(removedCandidate.json.data.canShare).toBe(false);
    expect(removedCandidate.json.data.shortlist).toHaveLength(1);
    expect(removedCandidate.json.data.tally[0].likes).toBe(2);

    // Host updates dietary restrictions -> emits hosting_updated with revision: null
    evaluate.mockClear();
    const dietaryInvalid = await call(
      'PUT',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/dietary-restrictions`,
      { dietaryRestrictions: 'z'.repeat(201), mutationId: 'cc0e8400-e29b-41d4-a716-446655440059' }
    );
    expect(dietaryInvalid.status).toBe(400);

    const dietarySaved = await call(
      'PUT',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/dietary-restrictions`,
      {
        dietaryRestrictions: 'no peanuts, no sesame',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440060',
      }
    );
    expect(dietarySaved.status).toBe(200);
    expect(
      dietarySaved.json.data.participants.find((p: any) => p.id === grandma.id).dietaryRestrictions
    ).toBe('no peanuts, no sesame');
    const dietaryEvents = evaluate.mock.calls.map(([, payload]) => payload);
    expect(dietaryEvents).toEqual([
      expect.objectContaining({
        type: 'hosting_updated',
        occasionId,
        revision: null,
      }),
    ]);

    // DELETE guest revokes token, drops votes & dietary restrictions, updates headcount/portions
    const deletedGrandpa = await call(
      'DELETE',
      `http://localhost/api/hosting/${occasionId}/participants/${grandpa.id}`,
      undefined,
      {
        'x-family-member-id': MOCK_IDS.MEMBER_ALEX,
        'x-mutation-id': 'cc0e8400-e29b-41d4-a716-446655440061',
      }
    );
    expect(deletedGrandpa.status).toBe(200);
    expect(deletedGrandpa.json.data.headcount).toBe(3);
    expect(deletedGrandpa.json.data.tally[0].likes).toBe(1);
    expect(deletedGrandpa.json.data.participants.some((p: any) => p.id === grandpa.id)).toBe(false);

    // Replay DELETE with same X-Mutation-Id returns 200
    const deletedGrandpaReplay = await call(
      'DELETE',
      `http://localhost/api/hosting/${occasionId}/participants/${grandpa.id}`,
      undefined,
      {
        'x-family-member-id': MOCK_IDS.MEMBER_ALEX,
        'x-mutation-id': 'cc0e8400-e29b-41d4-a716-446655440061',
      }
    );
    expect(deletedGrandpaReplay.status).toBe(200);

    // Revoked guest link -> expired/notActive on GET and 410 on write
    const revokedRead = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandpaLink.token}`,
      undefined,
      {}
    );
    expect(revokedRead.json.data.state).toBe('expired');
    expect(revokedRead.json.data.expiredReason).toBe('notActive');

    const revokedWrite = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandpaLink.token}/dietary-restrictions`,
      { dietaryRestrictions: 'anything', mutationId: 'cc0e8400-e29b-41d4-a716-446655440062' },
      {}
    );
    expect(revokedWrite.status).toBe(410);
  });

  it('handles guest dietary restrictions, X-Hosting-Grant handoff, plus-one throttling (429), newDishIds, and no dietary leaks', async () => {
    const { page, call, evaluate } = createHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'Family Feast',
      guests: [
        { name: 'Grandma', dietaryRestrictions: 'no dairy' },
        { name: 'Grandpa', dietaryRestrictions: null },
        { name: 'Uncle Sam', dietaryRestrictions: 'celiac' },
      ],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');
    const grandpa = created.json.data.participants.find((p: any) => p.displayName === 'Grandpa');
    const uncleSam = created.json.data.participants.find((p: any) => p.displayName === 'Uncle Sam');
    const alex = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_ALEX
    );

    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440070',
    });
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440071',
    });

    const grandmaLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440072',
        }
      )
    ).json.data;
    const uncleLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${uncleSam.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440073',
        }
      )
    ).json.data;

    // Uncle Sam finishes voting -> hasCompletedOnce true, newDishIds empty
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${uncleLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440074' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${uncleLink.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440075' },
      {}
    );

    // Grandma finishes voting too; check otherGuests excludes household members and never leaks dietaryRestrictions
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440076' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440077' },
      {}
    );

    const grandmaView = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandmaLink.token}`,
      undefined,
      {}
    );
    expect(grandmaView.json.data.me.hasCompletedOnce).toBe(true);
    expect(grandmaView.json.data.newDishIds).toEqual([]);
    expect(grandmaView.json.data.otherGuests).toEqual([
      { participantId: grandpa.id, name: 'Grandpa', voted: false },
      { participantId: uncleSam.id, name: 'Uncle Sam', voted: true },
    ]);
    expect(JSON.stringify(grandmaView.json.data.otherGuests)).not.toContain('celiac');

    // Add 3rd dish after Grandma completed -> newDishIds contains only that new dish
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440078',
    });
    const grandmaAfterNewDish = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandmaLink.token}`,
      undefined,
      {}
    );
    expect(grandmaAfterNewDish.json.data.me.hasCompletedOnce).toBe(true);
    expect(grandmaAfterNewDish.json.data.newDishIds).toEqual([MOCK_IDS.RECIPE_CARBONARA]);

    // Owner updates own dietary restrictions -> emits hosting_updated (revision: null)
    evaluate.mockClear();
    const ownerDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/dietary-restrictions`,
      {
        dietaryRestrictions: 'no dairy, no soy',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440079',
      },
      {}
    );
    expect(ownerDietary.status).toBe(200);
    expect(ownerDietary.json.data.dietaryRestrictions).toBe('no dairy, no soy');
    expect(evaluate.mock.calls.map(([, p]) => p)).toEqual([
      expect.objectContaining({ type: 'hosting_updated', revision: null }),
    ]);

    // Handoff rejects household member (409) and Voted target (409)
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
          { participantId: alex.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440080' },
          {}
        )
      ).status
    ).toBe(409);

    // Make Uncle Sam voted on all 3 dishes, then handoff to Uncle Sam returns 409
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${uncleLink.token}/votes/${MOCK_IDS.RECIPE_CARBONARA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440081' },
      {}
    );
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
          { participantId: uncleSam.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440082' },
          {}
        )
      ).status
    ).toBe(409);

    // Valid handoff to Grandpa -> returns h_mock_ grant
    const handoff = await call(
      'POST',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
      { participantId: grandpa.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440083' },
      {}
    );
    expect(handoff.status).toBe(200);
    const grant = handoff.json.data.grant;
    expect(grant).toMatch(/^h_mock_/);
    expect(handoff.json.data).toMatchObject({
      targetParticipantId: grandpa.id,
      targetName: 'Grandpa',
      hasDietaryRestrictions: false,
      unvotedRecipeIds: [
        MOCK_IDS.RECIPE_LASAGNA,
        MOCK_IDS.RECIPE_CHICKEN,
        MOCK_IDS.RECIPE_CARBONARA,
      ],
    });

    // Grant cannot call GET, POST /handoff, or POST /plus-ones (403)
    expect(
      (
        await call('GET', `http://localhost/api/hosting/guest/${grandmaLink.token}`, undefined, {
          'x-hosting-grant': grant,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
          { participantId: grandpa.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440084' },
          { 'x-hosting-grant': grant }
        )
      ).status
    ).toBe(403);
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
          { name: 'Someone', mutationId: 'cc0e8400-e29b-41d4-a716-446655440085' },
          { 'x-hosting-grant': grant }
        )
      ).status
    ).toBe(403);

    // Grant can vote as Grandpa
    const borrowedVote = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440086' },
      { 'x-hosting-grant': grant }
    );
    expect(borrowedVote.status).toBe(200);

    // Grant can set dietary restrictions once when none recorded, then 409 on overwrite
    const borrowedDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/dietary-restrictions`,
      { dietaryRestrictions: 'no nuts', mutationId: 'cc0e8400-e29b-41d4-a716-446655440087' },
      { 'x-hosting-grant': grant }
    );
    expect(borrowedDietary.status).toBe(200);
    const borrowedDietaryOverwrite = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/dietary-restrictions`,
      { dietaryRestrictions: 'vegan', mutationId: 'cc0e8400-e29b-41d4-a716-446655440088' },
      { 'x-hosting-grant': grant }
    );
    expect(borrowedDietaryOverwrite.status).toBe(409);

    // Plus-one creation + throttle (12/min, replay does NOT double-count, 13th -> 429 with Retry-After)
    const plusOne1 = await call(
      'POST',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
      {
        name: 'Cousin Alex',
        dietaryRestrictions: 'vegetarian',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440101',
      },
      {}
    );
    expect(plusOne1.status).toBe(201);
    expect(plusOne1.json.data).toMatchObject({
      targetName: 'Cousin Alex',
      hasDietaryRestrictions: true,
    });

    // Replay same mutationId does not consume extra quota
    for (let r = 0; r < 5; r++) {
      const replay = await call(
        'POST',
        `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
        {
          name: 'Cousin Alex',
          dietaryRestrictions: 'vegetarian',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440101',
        },
        {}
      );
      expect(replay.status).toBe(201);
    }

    // Create 11 more distinct plus-ones (total 12)
    for (let i = 2; i <= 12; i++) {
      const res = await call(
        'POST',
        `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
        {
          name: `Plus One ${i}`,
          mutationId: `cc0e8400-e29b-41d4-a716-4466554401${String(i).padStart(2, '0')}`,
        },
        {}
      );
      expect(res.status).toBe(201);
    }

    // 13th distinct plus-one returns 429 with Retry-After
    const throttled = await call(
      'POST',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
      {
        name: 'Plus One 13',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440199',
      },
      {}
    );
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers['Retry-After'])).toBeGreaterThanOrEqual(1);

    // Owner dietary restrictions still work when occasion is Chosen (via seeded Chosen occasion)
    const chosenOccasion = mock.seedHostingOccasion({
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Chosen Feast',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [{ name: 'Late Guest', kind: 'guest', dietaryRestrictions: null }],
    });
    const lateGuest = chosenOccasion.participants[0]!;
    const lateDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/t_mock_${lateGuest.id}/dietary-restrictions`,
      { dietaryRestrictions: 'gluten free', mutationId: 'cc0e8400-e29b-41d4-a716-446655440200' },
      {}
    );
    expect(lateDietary.status).toBe(200);
    expect(lateDietary.json.data.dietaryRestrictions).toBe('gluten free');
    // Chosen protects the active chosen dish from deletion (409), while allowing post-choice candidate add & unchosen removal without resetting voted status
    chosenOccasion.votes[lateGuest.id] = { [MOCK_IDS.RECIPE_LASAGNA]: 'like' };
    expect(
      (
        await call(
          'DELETE',
          `http://localhost/api/hosting/${chosenOccasion.id}/candidates/${MOCK_IDS.RECIPE_LASAGNA}`
        )
      ).status
    ).toBe(409);

    const addedAfterChosen = await call(
      'POST',
      `http://localhost/api/hosting/${chosenOccasion.id}/candidates`,
      {
        recipeId: MOCK_IDS.RECIPE_CHICKEN,
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440201',
      }
    );
    expect(addedAfterChosen.status).toBe(200);
    const lateGuestInOverview = addedAfterChosen.json.data.participants.find(
      (p: { id: string }) => p.id === lateGuest.id
    );
    expect(lateGuestInOverview.status).toBe('voted');

    const removedUnchosen = await call(
      'DELETE',
      `http://localhost/api/hosting/${chosenOccasion.id}/candidates/${MOCK_IDS.RECIPE_CHICKEN}`
    );
    expect(removedUnchosen.status).toBe(200);
    expect(removedUnchosen.json.data.shortlist).toHaveLength(1);
  });

  it('serves GET /api/hosting/past-guests empty by default, then filters seeded past/cancelled occasions newest-first and omits unvoted cancelled plus-ones', async () => {
    const emptyHarness = createHarness();
    await setupCommonRoutes(emptyHarness.page as unknown as Page);
    const emptyPast = await emptyHarness.call('GET', 'http://localhost/api/hosting/past-guests');
    expect(emptyPast.status).toBe(200);
    expect(emptyPast.json.data.occasions).toEqual([]);

    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page, undefined, {
      hostingOccasions: [
        {
          id: 'aa0e8400-e29b-41d4-a716-446655440010',
          supperDate: '2026-04-01',
          status: 'chosen',
          title: 'Spring Dinner',
          participants: [
            {
              name: 'Alex',
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              dietaryRestrictions: 'no cilantro',
            },
            { name: 'Grandma', kind: 'guest', dietaryRestrictions: 'no peanuts' },
          ],
        },
        {
          id: 'aa0e8400-e29b-41d4-a716-446655440011',
          supperDate: '2026-05-10',
          status: 'cancelled',
          title: 'Cancelled Picnic',
          shortlist: [MOCK_IDS.RECIPE_LASAGNA],
          participants: [
            { id: 'bb0e8400-e29b-41d4-a716-446655440020', name: 'Grandpa', kind: 'guest' },
            {
              id: 'bb0e8400-e29b-41d4-a716-446655440021',
              name: 'Unvoted PlusOne',
              kind: 'guest',
              addedBy: 'bb0e8400-e29b-41d4-a716-446655440020',
            },
            {
              id: 'bb0e8400-e29b-41d4-a716-446655440022',
              name: 'Voted PlusOne',
              kind: 'guest',
              addedBy: 'bb0e8400-e29b-41d4-a716-446655440020',
              votes: { [MOCK_IDS.RECIPE_LASAGNA]: 'like' },
            },
          ],
        },
        {
          id: 'aa0e8400-e29b-41d4-a716-446655440012',
          supperDate: '2026-05-12',
          status: 'open',
          title: 'Future Open Supper',
          participants: [{ name: 'Future Guest', kind: 'guest' }],
        },
      ],
    });

    const allPast = await call('GET', 'http://localhost/api/hosting/past-guests');
    expect(allPast.status).toBe(200);
    expect(allPast.json.data.occasions.map((o: any) => o.title)).toEqual([
      'Cancelled Picnic',
      'Spring Dinner',
    ]);
    expect(allPast.json.data.occasions[0].guests).toEqual([
      { name: 'Grandpa', dietaryRestrictions: null },
      { name: 'Voted PlusOne', dietaryRestrictions: null },
    ]);
    expect(allPast.json.data.occasions[1].guests).toEqual([
      { name: 'Grandma', dietaryRestrictions: 'no peanuts' },
    ]);

    const filtered = await call(
      'GET',
      'http://localhost/api/hosting/past-guests?q=spring&excludeOccasionId=aa0e8400-e29b-41d4-a716-446655440011'
    );
    expect(filtered.json.data.occasions).toHaveLength(1);
    expect(filtered.json.data.occasions[0].title).toBe('Spring Dinner');

    const excluded = await call(
      'GET',
      'http://localhost/api/hosting/past-guests?excludeOccasionId=aa0e8400-e29b-41d4-a716-446655440010'
    );
    expect(excluded.json.data.occasions.map((o: any) => o.title)).toEqual(['Cancelled Picnic']);

    // setup-defaults prefills Alex's dietary note from Spring Dinner
    const defaults = await call('GET', 'http://localhost/api/hosting/setup-defaults');
    expect(
      defaults.json.data.members.find((m: any) => m.familyMemberId === MOCK_IDS.MEMBER_ALEX)
    ).toMatchObject({
      dietaryRestrictions: 'no cilantro',
      dietaryRestrictionsFrom: 'Spring Dinner',
    });
  });
});

describe('hosting occasion Slice 3 mock routes', () => {
  it('supports household GET/POST votes, scoped link sync, idempotency, chosenRecipeId, choose, and put/dish promotion', async () => {
    const { page, evaluate, call } = createHostingHarness();
    await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: "Grandma's Birthday",
      guests: [{ name: 'Grandma' }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    expect(created.json.data.chosenRecipeId).toBeNull();
    const occasionId = created.json.data.id;
    const alex = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_ALEX
    );
    const jordan = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    );
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');

    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440301',
    });
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440302',
    });

    // Exclude Jordan -> GET votes returns 404 for excluded member & external guest
    await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
      included: false,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440303',
    });
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/${occasionId}/votes?participantId=${jordan.id}`
        )
      ).status
    ).toBe(404);
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/${occasionId}/votes?participantId=${grandma.id}`
        )
      ).status
    ).toBe(404);

    // Included member Alex votes in-app -> emits hosting_updated + week_updated and syncs scoped link
    evaluate.mockClear();
    const vote1 = await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
      participantId: alex.id,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      vote: 'like',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440304',
    });
    expect(vote1.status).toBe(200);
    expect(vote1.json.data.myVotes).toEqual({ [MOCK_IDS.RECIPE_LASAGNA]: 'like' });
    const sseNames = evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated');
    expect(sseNames).toContain('hosting_updated');
    expect(sseNames).toContain('week_updated');

    // Replay same mutationId does not error or duplicate
    evaluate.mockClear();
    const vote1Replay = await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
      participantId: alex.id,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      vote: 'pass',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440304',
    });
    expect(vote1Replay.status).toBe(200);
    expect(vote1Replay.json.data.myVotes[MOCK_IDS.RECIPE_LASAGNA]).toBe('like');
    expect(evaluate).not.toHaveBeenCalled();

    // Complete Alex's votes -> At the table status is 'voted' and HostingPlanDto.votedCount === 1
    const vote2 = await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
      participantId: alex.id,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      vote: 'pass',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440305',
    });
    expect(vote2.status).toBe(200);
    expect(vote2.json.data.participants.find((p: any) => p.id === alex.id).status).toBe('voted');

    const alexVotesRead = await call(
      'GET',
      `http://localhost/api/hosting/${occasionId}/votes?participantId=${alex.id}`
    );
    expect(alexVotesRead.status).toBe(200);
    expect(alexVotesRead.json.data).toEqual({
      participantId: alex.id,
      displayName: 'Alex',
      votes: {
        [MOCK_IDS.RECIPE_LASAGNA]: 'like',
        [MOCK_IDS.RECIPE_CHICKEN]: 'pass',
      },
    });

    const alexLink = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${alex.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440306' }
    );
    const alexGuestView = await call(
      'GET',
      `http://localhost/api/hosting/guest/${alexLink.json.data.token}`,
      undefined,
      {}
    );
    expect(alexGuestView.json.data.me.hasVoted).toBe(true);
    expect(alexGuestView.json.data.dishes.map((d: any) => [d.recipeId, d.myVote])).toEqual([
      [MOCK_IDS.RECIPE_LASAGNA, 'like'],
      [MOCK_IDS.RECIPE_CHICKEN, 'pass'],
    ]);

    const scheduleOpen = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satOpen = scheduleOpen.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(satOpen.plan).toMatchObject({
      kind: 'hosting',
      status: 'open',
      votedCount: 1,
      voterCount: 2,
      dishes: null,
    });

    // PUT /dish before Chosen -> 409
    expect(
      (
        await call('PUT', `http://localhost/api/hosting/${occasionId}/dish`, {
          recipeId: MOCK_IDS.RECIPE_CARBONARA,
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440307',
        })
      ).status
    ).toBe(409);

    // Choose with mismatched expectedStatus -> 409 with currentStatus
    const mismatchChoose = await call('POST', `http://localhost/api/hosting/${occasionId}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'chosen',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440308',
    });
    expect(mismatchChoose.status).toBe(409);
    expect(mismatchChoose.json.currentStatus).toBe('open');

    // Choose winner -> sets Chosen, chosenRecipeId, HostingPlanDto.dishes, emits hosting_updated + week_updated
    evaluate.mockClear();
    const chosen = await call('POST', `http://localhost/api/hosting/${occasionId}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'open',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440309',
    });
    expect(chosen.status).toBe(200);
    expect(chosen.json.data.status).toBe('chosen');
    expect(chosen.json.data.chosenRecipeId).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    // Replay same choose mutationId returns 200 idempotently even though status is now chosen
    const chosenReplay = await call('POST', `http://localhost/api/hosting/${occasionId}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'open',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440309',
    });
    expect(chosenReplay.status).toBe(200);

    // Subsequent household vote when Chosen -> 409
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
          participantId: alex.id,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          vote: 'pass',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440310',
        })
      ).status
    ).toBe(409);

    // Add two sides to Chosen hosting day
    const scheduleChosen = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satChosen = scheduleChosen.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(satChosen.plan.dishes).toHaveLength(1);
    const occurrenceId = satChosen.occurrenceId;

    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { occurrenceId }
    );
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CARBONARA}`,
      { occurrenceId }
    );

    // Promote existing side (CHICKEN) via PUT /api/hosting/{id}/dish -> deduplicates and keeps other side
    evaluate.mockClear();
    const promotedDish = await call('PUT', `http://localhost/api/hosting/${occasionId}/dish`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440311',
    });
    expect(promotedDish.status).toBe(200);
    expect(promotedDish.json.data.chosenRecipeId).toBe(MOCK_IDS.RECIPE_CHICKEN);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const scheduleAfterPromote = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satAfterPromote = scheduleAfterPromote.json.data.days.find(
      (d: any) => d.date === '2026-05-09'
    );
    expect(satAfterPromote.plan.kind).toBe('hosting');
    expect(satAfterPromote.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_CHICKEN,
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CARBONARA,
    ]);

    // Replace headline with a new recipe (SPAGHETTI) -> keeps LASAGNA and CARBONARA sides
    const replacedDish = await call('PUT', `http://localhost/api/hosting/${occasionId}/dish`, {
      recipeId: MOCK_IDS.RECIPE_SPAGHETTI,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440312',
    });
    expect(replacedDish.status).toBe(200);
    expect(replacedDish.json.data.chosenRecipeId).toBe(MOCK_IDS.RECIPE_SPAGHETTI);
    const scheduleAfterReplace = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satAfterReplace = scheduleAfterReplace.json.data.days.find(
      (d: any) => d.date === '2026-05-09'
    );
    expect(satAfterReplace.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_SPAGHETTI,
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CARBONARA,
    ]);

    // Guest Menu Reveal includes the headline dish and all accompanying dishes in order
    const menuReveal = await call(
      'GET',
      `http://localhost/api/hosting/guest/${alexLink.json.data.token}`,
      undefined,
      {}
    );
    expect(menuReveal.json.data.state).toBe('menuReveal');
    expect(menuReveal.json.data.menu?.recipeId).toBe(MOCK_IDS.RECIPE_SPAGHETTI);
    expect(menuReveal.json.data.menu?.dishes.map((d: any) => d.recipeId)).toEqual([
      MOCK_IDS.RECIPE_SPAGHETTI,
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CARBONARA,
    ]);
    expect(menuReveal.json.data.dishes).toEqual([]);
  });

  it('enforces Chosen hosting dish endpoint guards (no main auto-promotion, no headline delete/promote, Open 409)', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // Open hosting entry refuses dish endpoints with 409
    const openOccasion = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440030',
      supperDate: '2026-05-08',
      status: 'open',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const openSched = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const openDay = openSched.json.data.days.find((d: any) => d.date === '2026-05-08');
    expect(
      (
        await call(
          'PUT',
          `http://localhost/api/schedule/day/2026-05-08/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
          {
            occurrenceId: openDay.occurrenceId,
          }
        )
      ).status
    ).toBe(409);

    // Patch CARBONARA as a 'Sides' recipe and choose it as Chosen headline
    await call('PATCH', `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`, {
      mealTypes: ['Sides'],
    });
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440031',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Sides Headline Supper',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
      ],
    });
    const chosenSched = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const chosenDay = chosenSched.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(chosenDay.plan.dishes[0].role).toBe('side');

    // Adding a 'main' recipe (LASAGNA) does NOT auto-promote over the non-main Chosen headline
    const addedSide = await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { occurrenceId: chosenDay.occurrenceId }
    );
    expect(addedSide.status).toBe(200);
    expect(addedSide.json.data.plan.kind).toBe('hosting');
    expect(addedSide.json.data.plan.status).toBe('chosen');
    expect(addedSide.json.data.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_CARBONARA,
      MOCK_IDS.RECIPE_LASAGNA,
    ]);

    // PUT with headline: true is refused (409)
    expect(
      (
        await call(
          'PUT',
          `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_LASAGNA}`,
          { occurrenceId: chosenDay.occurrenceId, headline: true }
        )
      ).status
    ).toBe(409);

    // DELETE on headline is refused (409)
    expect(
      (
        await call(
          'DELETE',
          `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CARBONARA}?occurrenceId=${chosenDay.occurrenceId}`
        )
      ).status
    ).toBe(409);

    // DELETE on non-headline side succeeds and keeps kind: 'hosting'
    const removedSide = await call(
      'DELETE',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_LASAGNA}?occurrenceId=${chosenDay.occurrenceId}`
    );
    expect(removedSide.status).toBe(200);
    expect(removedSide.json.data.plan.kind).toBe('hosting');
    expect(removedSide.json.data.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_CARBONARA,
    ]);

    expect(openOccasion.id).toBe('aa0e8400-e29b-41d4-a716-446655440030');
  });

  it('cancels Open and Chosen (keep vs clear), resets portions override, retains tokens as cancelled, and validates expectedStatus', async () => {
    const { page, evaluate, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // 1. Open cancel
    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440040',
      supperDate: '2026-05-08',
      status: 'open',
      title: 'Open Cancel',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
      ],
    });
    const openGrandma = openOcc.participants.find((p) => p.name === 'Grandma')!;

    // Mismatched expectedStatus -> 409
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${openOcc.id}/cancel`, {
          expectedStatus: 'chosen',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440401',
        })
      ).status
    ).toBe(409);

    evaluate.mockClear();
    const cancelledOpen = await call('POST', `http://localhost/api/hosting/${openOcc.id}/cancel`, {
      expectedStatus: 'open',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440402',
    });
    expect(cancelledOpen.status).toBe(200);
    expect(cancelledOpen.json.data.status).toBe('cancelled');
    expect(cancelledOpen.json.data.chosenRecipeId).toBeNull();
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const openSchedAfter = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    expect(openSchedAfter.json.data.days.find((d: any) => d.date === '2026-05-08').plan).toEqual({
      kind: 'empty',
    });
    const openServingsAfter = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      openServingsAfter.json.data.days.find((d: any) => d.date === '2026-05-08')
    ).toMatchObject({ overrideServings: null, editable: true, servings: 2 });

    // Token retained -> guest read returns expired/cancelled (not notActive)
    const guestCancelled = await call(
      'GET',
      `http://localhost/api/hosting/guest/t_mock_${openGrandma.id}`,
      undefined,
      {}
    );
    expect(guestCancelled.json.data.state).toBe('expired');
    expect(guestCancelled.json.data.expiredReason).toBe('cancelled');

    // 2. Chosen cancel with keep
    const keepOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440041',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Keep Dish Party',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
      ],
    });
    const keepSchedBefore = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const keepOccId = keepSchedBefore.json.data.days.find(
      (d: any) => d.date === '2026-05-09'
    ).occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { occurrenceId: keepOccId }
    );

    // Missing dishDisposition on Chosen -> 400
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${keepOcc.id}/cancel`, {
          expectedStatus: 'chosen',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440403',
        })
      ).status
    ).toBe(400);

    const cancelledKeep = await call('POST', `http://localhost/api/hosting/${keepOcc.id}/cancel`, {
      expectedStatus: 'chosen',
      dishDisposition: 'keep',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440404',
    });
    expect(cancelledKeep.status).toBe(200);
    expect(cancelledKeep.json.data.status).toBe('cancelled');
    expect(cancelledKeep.json.data.chosenRecipeId).toBeNull();

    const keepSchedAfter = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satKeep = keepSchedAfter.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(satKeep.plan.kind).toBe('meal');
    expect(satKeep.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
    ]);
    const keepServingsAfter = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      keepServingsAfter.json.data.days.find((d: any) => d.date === '2026-05-09')
    ).toMatchObject({ overrideServings: null, editable: true, servings: 2 });

    // 3. Chosen cancel with clear
    const clearOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440042',
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Clear Day Party',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
      ],
    });
    const cancelledClear = await call(
      'POST',
      `http://localhost/api/hosting/${clearOcc.id}/cancel`,
      {
        expectedStatus: 'chosen',
        dishDisposition: 'clear',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440405',
      }
    );
    expect(cancelledClear.status).toBe(200);
    // Replay returns 200 idempotently
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${clearOcc.id}/cancel`, {
          expectedStatus: 'chosen',
          dishDisposition: 'clear',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440405',
        })
      ).status
    ).toBe(200);
    const clearSchedAfter = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    expect(clearSchedAfter.json.data.days.find((d: any) => d.date === '2026-05-10').plan).toEqual({
      kind: 'empty',
    });
    const clearServingsAfter = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      clearServingsAfter.json.data.days.find((d: any) => d.date === '2026-05-10')
    ).toMatchObject({ overrideServings: null, editable: true, servings: 2 });
  });

  it('enforces guest expiry precedence and write rules across Chosen, supperPassed, cancelled, and notActive', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const pastOpen = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440050',
      supperDate: '2026-05-01',
      status: 'open',
      title: 'Past Open',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      issueLinks: true,
      participants: [{ name: 'Past Guest', kind: 'guest' }],
    });
    const pastGuest = pastOpen.participants[0]!;

    const pastCancelled = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440051',
      supperDate: '2026-05-02',
      status: 'cancelled',
      title: 'Past Cancelled',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      issueLinks: true,
      participants: [
        { name: 'Active Cancelled', kind: 'guest' },
        { name: 'Removed Cancelled', kind: 'guest', active: false },
      ],
    });
    const activeCancelled = pastCancelled.participants[0]!;

    const futureChosen = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440052',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Chosen Supper',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [{ name: 'Chosen Guest', kind: 'guest' }],
    });
    const chosenGuest = futureChosen.participants[0]!;

    // Read precedence
    expect(
      (await call('GET', 'http://localhost/api/hosting/guest/t_mock_missing', undefined, {})).json
        .data.expiredReason
    ).toBe('notActive');
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/t_mock_${activeCancelled.id}`,
          undefined,
          {}
        )
      ).json.data.expiredReason
    ).toBe('cancelled');
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/t_mock_${pastGuest.id}`,
          undefined,
          {}
        )
      ).json.data.expiredReason
    ).toBe('supperPassed');

    // Writes: PUT /votes in Chosen -> 409; in supperPassed / cancelled / notActive -> 410
    expect(
      (
        await call(
          'PUT',
          `http://localhost/api/hosting/guest/t_mock_${chosenGuest.id}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
          { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440501' },
          {}
        )
      ).status
    ).toBe(409);
    for (const tok of [
      `t_mock_${pastGuest.id}`,
      `t_mock_${activeCancelled.id}`,
      't_mock_missing',
    ]) {
      expect(
        (
          await call(
            'PUT',
            `http://localhost/api/hosting/guest/${tok}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
            { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440502' },
            {}
          )
        ).status
      ).toBe(410);
      expect(
        (
          await call(
            'PUT',
            `http://localhost/api/hosting/guest/${tok}/dietary-restrictions`,
            { dietaryRestrictions: 'no nuts', mutationId: 'cc0e8400-e29b-41d4-a716-446655440503' },
            {}
          )
        ).status
      ).toBe(410);
    }

    // PUT /dietary-restrictions succeeds in Chosen
    const chosenDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/t_mock_${chosenGuest.id}/dietary-restrictions`,
      { dietaryRestrictions: 'no soy', mutationId: 'cc0e8400-e29b-41d4-a716-446655440504' },
      {}
    );
    expect(chosenDietary.status).toBe(200);
    expect(chosenDietary.json.data.dietaryRestrictions).toBe('no soy');
  });

  it('heals Open shortlist on recipe deletion, blocks Chosen headline/side deletion with exact messages, and updates hosting on family member deletion even with explicit portions', async () => {
    const { page, evaluate, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // Seed Chosen occasion on Sat, May 9 and Open occasion on Fri, May 8
    const chosenOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440060',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: "Grandma's Birthday",
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Jordan', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_JORDAN },
        { name: 'Grandma', kind: 'guest' },
      ],
    });
    const sched0 = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satOccId = sched0.json.data.days.find((d: any) => d.date === '2026-05-09').occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { occurrenceId: satOccId }
    );

    // Headline deletion refused with 409 and exact headline message
    const delHeadline = await call(
      'DELETE',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`
    );
    expect(delHeadline.status).toBe(409);
    expect(delHeadline.json).toMatchObject({
      errorCode: 'RECIPE_ASSIGNED_TO_PLANNER',
      occasionId: chosenOcc.id,
      occasionTitle: "Grandma's Birthday",
      occasionRole: 'headline',
      message: "Used for Grandma's Birthday on Sat, May 9 — change the dish first.",
    });

    // Side deletion refused with 409 and exact side message
    const delSide = await call('DELETE', `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CHICKEN}`);
    expect(delSide.status).toBe(409);
    expect(delSide.json).toMatchObject({
      errorCode: 'RECIPE_ASSIGNED_TO_PLANNER',
      occasionId: chosenOcc.id,
      occasionTitle: "Grandma's Birthday",
      occasionRole: 'side',
      message: "Used for Grandma's Birthday on Sat, May 9 — remove it in Planner first.",
    });

    // Open shortlist recipe deletion succeeds and heals shortlist/tally/votes without vacuous Voted
    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440061',
      supperDate: '2026-05-08',
      status: 'open',
      title: 'Friday Tasting',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      issueLinks: true,
      participants: [
        {
          name: 'Alex',
          kind: 'household',
          familyMemberId: MOCK_IDS.MEMBER_ALEX,
          votes: { [MOCK_IDS.RECIPE_CARBONARA]: 'like' },
        },
      ],
    });
    const beforeDel = await call('GET', `http://localhost/api/hosting/${openOcc.id}`);
    expect(beforeDel.json.data.participants[0].status).toBe('voted');

    evaluate.mockClear();
    const delShortlist = await call(
      'DELETE',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`
    );
    expect(delShortlist.status).toBe(200);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const afterDel = await call('GET', `http://localhost/api/hosting/${openOcc.id}`);
    expect(afterDel.json.data.shortlist).toEqual([]);
    expect(afterDel.json.data.tally).toEqual([]);
    expect(afterDel.json.data.myVotes).toEqual({});
    // 0 live dishes never vacuously marks participant as 'voted'
    expect(afterDel.json.data.participants[0].status).toBe('notYet');

    // Set explicit usual portions, then delete Jordan -> upcoming hosting updates headcount, portions, schedule, and emits hosting_updated + week_updated
    const servingsState = await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0');
    await call('PUT', 'http://localhost/api/schedule/servings', {
      referenceWeekStartDate: '2026-05-04',
      weekOffset: 0,
      expectedVersion: servingsState.json.data.version,
      defaultServings: 4,
      days: [],
    });

    const jordanParticipant = chosenOcc.participants.find(
      (p) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    )!;
    evaluate.mockClear();
    const delJordan = await call('DELETE', `http://localhost/api/family/${MOCK_IDS.MEMBER_JORDAN}`);
    expect(delJordan.status).toBe(204);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const chosenAfterMemberDel = await call('GET', `http://localhost/api/hosting/${chosenOcc.id}`);
    expect(chosenAfterMemberDel.json.data.headcount).toBe(2);
    expect(chosenAfterMemberDel.json.data.portions).toBe(2);
    expect(
      chosenAfterMemberDel.json.data.participants.some(
        (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
      )
    ).toBe(false);

    const servingsAfterMemberDel = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      servingsAfterMemberDel.json.data.days.find((d: any) => d.date === '2026-05-09')
    ).toMatchObject({ servings: 2, overrideServings: 2, editable: false });

    // Deleted member's scoped token is now notActive
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/t_mock_${jordanParticipant.id}`,
          undefined,
          {}
        )
      ).json.data.expiredReason
    ).toBe('notActive');
  });
});

describe('hosting occasion Slice 4 mock routes', () => {
  it('validates POST /api/hosting/{id}/date inputs, status, and 409 conflict codes without mutating state', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440101',
      supperDate: '2026-05-09',
      status: 'open',
      title: "Grandma's Birthday",
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
      ],
    });
    const otherOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440102',
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Sunday Brunch',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const cancelledOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440103',
      supperDate: '2026-05-12',
      status: 'cancelled',
      title: 'Cancelled Dinner',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });

    // Assign a supper on 2026-05-06 (Wed)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    const sched0 = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    const wedToken = sched0.days[2].removalToken;

    // Guest bearer rejected with 401
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/${openOcc.id}/date`,
          { date: '2026-05-08', mutationId: 'dd0e8400-e29b-41d4-a716-446655440001' },
          { authorization: 'Bearer t_mock_guest' }
        )
      ).status
    ).toBe(401);

    // Past date rejected with 400
    const pastRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-03',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440002',
    });
    expect(pastRes.status).toBe(400);
    expect(pastRes.json.code).toBe('INVALID_SUPPER_DATE');

    // Same date rejected with 400
    const sameRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-09',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440003',
    });
    expect(sameRes.status).toBe(400);
    expect(sameRes.json.code).toBe('SAME_DATE');

    // Cancelled occasion refused with 409
    const cancelledRes = await call(
      'POST',
      `http://localhost/api/hosting/${cancelledOcc.id}/date`,
      {
        date: '2026-05-13',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440004',
      }
    );
    expect(cancelledRes.status).toBe(409);
    expect(cancelledRes.json.code).toBe('OCCASION_CANCELLED');

    // Target date holding another active occasion refused with 409 TARGET_DATE_HAS_OCCASION
    const hasOccRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: otherOcc.supperDate,
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440005',
    });
    expect(hasOccRes.status).toBe(409);
    expect(hasOccRes.json.code).toBe('TARGET_DATE_HAS_OCCASION');

    // Target date occupied without displaced -> 409 TARGET_DATE_OCCUPIED without mutation
    const noDisplacedRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-06',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440006',
    });
    expect(noDisplacedRes.status).toBe(409);
    expect(noDisplacedRes.json.code).toBe('TARGET_DATE_OCCUPIED');

    // Stale expectedPlanToken -> 409 TARGET_DATE_OCCUPIED without mutation
    const staleTokenRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-06',
      displaced: {
        action: 'drop',
        expectedPlanToken: `v1.${'A'.repeat(43)}`,
      },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440007',
    });
    expect(staleTokenRes.status).toBe(409);
    expect(staleTokenRes.json.code).toBe('TARGET_DATE_OCCUPIED');

    // Stale expectedPlanToken on an empty date -> 409 TARGET_DATE_OCCUPIED
    const staleOnEmptyRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-08',
      displaced: {
        action: 'drop',
        expectedPlanToken: wedToken,
      },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440008',
    });
    expect(staleOnEmptyRes.status).toBe(409);
    expect(staleOnEmptyRes.json.code).toBe('TARGET_DATE_OCCUPIED');

    // State untouched across all failed calls
    expect(
      (await call('GET', `http://localhost/api/hosting/${openOcc.id}`)).json.data.supperDate
    ).toBe('2026-05-09');
    const schedAfter = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(schedAfter.days[2].plan.kind).toBe('meal');
    expect(schedAfter.days[5].plan.kind).toBe('hosting');
    expect(schedAfter.days[6].plan.kind).toBe('hosting');

    // Moving onto a cancelled occasion's date (2026-05-12) succeeds!
    const ontoCancelledDate = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/date`,
      {
        date: '2026-05-12',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440009',
      }
    );
    expect(ontoCancelledDate.status).toBe(200);
    expect(ontoCancelledDate.json.data.overview.supperDate).toBe('2026-05-12');
    expect(ontoCancelledDate.json.data.displacedDestinationDate).toBeNull();
  });

  it('moves Open and Chosen occasions (with sides) to free dates, moves portions, preserves issuedForDate semantics, and emits SSE for both weeks', async () => {
    const { page, evaluate, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440110',
      supperDate: '2026-05-09',
      status: 'open',
      title: 'Saturday Vote',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
        { name: 'Aunt May', kind: 'guest' },
      ],
    });
    const grandma = openOcc.participants.find((p) => p.name === 'Grandma')!;
    const grandpa = openOcc.participants.find((p) => p.name === 'Grandpa')!;
    const auntMay = openOcc.participants.find((p) => p.name === 'Aunt May')!;

    // Issue link for Grandma (before move) and issue+open for Grandpa (before move); leave Aunt May unissued
    const grandmaLink = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/participants/${grandma.id}/link`,
      { mutationId: 'dd0e8400-e29b-41d4-a716-446655440010' }
    );
    const grandpaLink = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/participants/${grandpa.id}/link`,
      { mutationId: 'dd0e8400-e29b-41d4-a716-446655440011' }
    );
    const grandpaFirstOpen = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandpaLink.json.data.token}`,
      undefined,
      {}
    );
    expect(grandpaFirstOpen.json.data.occasion.dateChanged).toBe(false);

    // Move Open occasion from week 0 (2026-05-09) to week 1 (2026-05-15)
    evaluate.mockClear();
    const moveRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-15',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440012',
    });
    expect(moveRes.status).toBe(200);
    expect(moveRes.json.data.displacedDestinationDate).toBeNull();
    expect(moveRes.json.data.overview).toMatchObject({
      id: openOcc.id,
      supperDate: '2026-05-15',
      headcount: 4,
      portions: 4,
    });

    // Idempotent replay returns same result without changing version
    const replayRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-15',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440012',
    });
    expect(replayRes.status).toBe(200);
    expect(replayRes.json.data.overview.version).toBe(moveRes.json.data.overview.version);

    // SSE emitted hosting_updated + week_updated for both week 0 (2026-05-04) and week 1 (2026-05-11)
    const hostingEvents = evaluate.mock.calls
      .map(([, arg]) => arg as any)
      .filter((p) => p?.type === 'hosting_updated');
    const weekUpdatedMondays = evaluate.mock.calls
      .map(([, arg]) => arg as any)
      .filter((p) => Array.isArray(p?.days))
      .map((p) => p.weekStartDate);
    expect(hostingEvents).toHaveLength(1);
    expect(hostingEvents[0]).toMatchObject({
      occasionId: openOcc.id,
      supperDate: '2026-05-15',
      weekStartDate: '2026-05-11',
    });
    expect(weekUpdatedMondays).toEqual(expect.arrayContaining(['2026-05-04', '2026-05-11']));

    // Portions moved from 2026-05-09 to 2026-05-15 and vacated override cleared on 2026-05-09
    const serv0 = (await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0')).json
      .data;
    const serv1 = (await call('GET', 'http://localhost/api/schedule/servings?weekOffset=1')).json
      .data;
    expect(serv0.days.find((d: any) => d.date === '2026-05-09')).toMatchObject({
      overrideServings: null,
      editable: true,
    });
    expect(serv1.days.find((d: any) => d.date === '2026-05-15')).toMatchObject({
      servings: 4,
      overrideServings: 4,
      editable: false,
    });

    // Grandma (issued before move) and Grandpa (opened before move) see dateChanged: true
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/${grandmaLink.json.data.token}`,
          undefined,
          {}
        )
      ).json.data.occasion
    ).toMatchObject({ supperDate: '2026-05-15', dateChanged: true });
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/${grandpaLink.json.data.token}`,
          undefined,
          {}
        )
      ).json.data.occasion
    ).toMatchObject({ supperDate: '2026-05-15', dateChanged: true });

    // Aunt May (never issued/opened before move) gets dateChanged: false even after issuing & opening now
    const auntMayLink = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/participants/${auntMay.id}/link`,
      { mutationId: 'dd0e8400-e29b-41d4-a716-446655440013' }
    );
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/${auntMayLink.json.data.token}`,
          undefined,
          {}
        )
      ).json.data.occasion
    ).toMatchObject({ supperDate: '2026-05-15', dateChanged: false });

    // Choose winner, add a side, then move Chosen occasion to 2026-05-16 -> dishes & sides move together
    await call('POST', `http://localhost/api/hosting/${openOcc.id}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'open',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440014',
    });
    const sched1Before = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json
      .data;
    const friDay = sched1Before.days.find((d: any) => d.date === '2026-05-15');
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-15/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      {
        occurrenceId: friDay.occurrenceId,
      }
    );

    const moveChosen = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-16',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440015',
    });
    expect(moveChosen.status).toBe(200);

    const sched1After = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json.data;
    expect(sched1After.days.find((d: any) => d.date === '2026-05-15').plan).toEqual({
      kind: 'empty',
    });
    const satAfter = sched1After.days.find((d: any) => d.date === '2026-05-16');
    expect(satAfter.occurrenceId).toBe(friDay.occurrenceId);
    expect(satAfter.plan.kind).toBe('hosting');
    expect(satAfter.plan.status).toBe('chosen');
    expect(satAfter.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
    ]);
  });

  it('handles displaced suppers atomically across tomorrow (with anchored skip), next_week (with cookedDisposition), and drop', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const occ = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440120',
      supperDate: '2026-05-05',
      status: 'open',
      title: 'Moved Supper',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    // Another active hosting occasion (Cooked Chosen) on Sat 2026-05-09
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440121',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Anchored Chosen Hosting',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    await call('POST', 'http://localhost/api/schedule/day/2026-05-09/validate', {
      status: 2,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });

    // Wed 2026-05-06: multi-dish meal (LASAGNA + CHICKEN)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    const wedOccId = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[2].occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-06/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      {
        occurrenceId: wedOccId,
      }
    );

    // Thu 2026-05-07: Mystery (anchored!)
    await call('POST', 'http://localhost/api/schedule/day/2026-05-07/validate', {
      status: 3,
      nonCooking: { kind: 'mystery', customLabel: null },
    });
    // Fri 2026-05-08: movable meal (CARBONARA)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 4,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });
    // Sat 2026-05-09: Cooked Chosen Hosting (anchored!)
    // Sun 2026-05-10: empty!

    const wedToken = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[2].removalToken;

    // 1. Displaced 'tomorrow': occ moves to 2026-05-06; multi-dish Wed skips Thu Mystery -> lands Fri 2026-05-08; Fri Carbonara skips Sat Cooked Hosting -> lands Sun 2026-05-10!
    const moveTomorrowRes = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-06',
      displaced: { action: 'tomorrow', expectedPlanToken: wedToken },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440020',
    });
    expect(moveTomorrowRes.status).toBe(200);
    expect(moveTomorrowRes.json.data.displacedDestinationDate).toBe('2026-05-08');

    const afterTomorrow = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(afterTomorrow.days[1].plan).toEqual({ kind: 'empty' });
    expect(afterTomorrow.days[2].plan.kind).toBe('hosting');
    expect(afterTomorrow.days[3].plan).toEqual({ kind: 'mystery' });
    expect(afterTomorrow.days[4].plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
    ]);
    expect(afterTomorrow.days[5].plan.kind).toBe('hosting');
    expect(afterTomorrow.days[6].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CARBONARA);

    // 2. Displaced 'next_week' with cookedDisposition: 'preserve' vs 'reset'
    // Mark Sun 2026-05-10 (CARBONARA) Cooked, occupy Mon 2026-05-11 with a meal, and put an active hosting occasion on Tue 2026-05-12
    await call('POST', 'http://localhost/api/schedule/day/2026-05-10/validate', {
      status: 2,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 1,
      dayIndex: 0,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440122',
      supperDate: '2026-05-12',
      status: 'open',
      title: 'Tuesday Hosting',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const sunToken = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[6].removalToken;

    // Cooked meal on Sun cannot be moved with displaced 'tomorrow' -> 409 without mutating
    const cookedTomorrowFail = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-10',
      displaced: { action: 'tomorrow', expectedPlanToken: sunToken },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440021',
    });
    expect(cookedTomorrowFail.status).toBe(409);

    // Displaced 'next_week' with cookedDisposition: 'preserve' skips Mon (occupied) and Tue (hosting) -> lands Wed 2026-05-13 keeping status: 2
    const moveNextWeekRes = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-10',
      displaced: {
        action: 'next_week',
        expectedPlanToken: sunToken,
        cookedDisposition: 'preserve',
      },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440022',
    });
    expect(moveNextWeekRes.status).toBe(200);
    expect(moveNextWeekRes.json.data.displacedDestinationDate).toBe('2026-05-13');

    const sched1 = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json.data;
    expect(sched1.days[2].date).toBe('2026-05-13');
    expect(sched1.days[2].status).toBe(2);
    expect(sched1.days[2].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CARBONARA);

    // 3. Displaced 'drop' on Fri 2026-05-08 (currently multi-dish meal)
    const friToken = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[4].removalToken;
    const dropRes = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-08',
      displaced: { action: 'drop', expectedPlanToken: friToken },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440023',
    });
    expect(dropRes.status).toBe(200);
    expect(dropRes.json.data.displacedDestinationDate).toBeNull();

    const finalSched0 = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(finalSched0.days[6].plan).toEqual({ kind: 'empty' });
    expect(finalSched0.days[4].plan.kind).toBe('hosting');
    expect(finalSched0.days[4].plan.occasionId).toBe(occ.id);

    // 4. Moving a chosen hosting occasion with prepared dishes honors top-level cookedDisposition ('preserve' vs 'reset')
    const chosenWithPrep = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440129',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Prepped Hosting',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const satDay = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[5];
    const satOccId = satDay.occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      {
        occurrenceId: satOccId,
      }
    );
    const satAfterDish = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[5];
    const projRes = await call(
      'GET',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CHICKEN}/ingredient-projection?context=assigned&supperDate=2026-05-09&occurrenceId=${satOccId}`
    );
    const prepRes = await call('POST', 'http://localhost/api/schedule/day/2026-05-09/prepare', {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      expectedOccurrenceId: satOccId,
      expectedPlanToken: satAfterDish.removalToken,
      expectedServingVersion: projRes.json.preparationServingVersion,
    });
    expect(prepRes.status).toBe(200);

    const preserveHostMove = await call(
      'POST',
      `http://localhost/api/hosting/${chosenWithPrep.id}/date`,
      {
        date: '2026-05-10',
        cookedDisposition: 'preserve',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440024',
      }
    );
    expect(preserveHostMove.status).toBe(200);
    const afterPreserve = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data.days[6];
    expect(afterPreserve.plan.dishes[1].preparation).toBeTruthy();

    const resetHostMove = await call(
      'POST',
      `http://localhost/api/hosting/${chosenWithPrep.id}/date`,
      {
        date: '2026-05-14',
        cookedDisposition: 'reset',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440025',
      }
    );
    expect(resetHostMove.status).toBe(200);
    const afterReset = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json.data
      .days[3];
    expect(afterReset.plan.dishes[1].preparation ?? null).toBeNull();
  });

  it('keeps hosting days anchored during POST /api/schedule/move (tomorrow skip + actual destinationDate, defer 409/skip, swap 409)', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // Seed Open hosting on Tue 2026-05-05 and Cooked Chosen hosting on Sun 2026-05-10
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440130',
      supperDate: '2026-05-05',
      status: 'open',
      title: 'Tuesday Open Hosting',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440131',
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Sunday Chosen Hosting',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    await call('POST', 'http://localhost/api/schedule/day/2026-05-10/validate', {
      status: 2,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });

    // Next week Mon 2026-05-11 has an Open hosting occasion too (so defer skips it)
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440132',
      supperDate: '2026-05-11',
      status: 'open',
      title: 'Next Monday Hosting',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });

    // Assign LASAGNA on Mon 2026-05-04, CHICKEN on Wed 2026-05-06, Order In on Sat 2026-05-09, LASAGNA on Fri 2026-05-08
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 0,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 4,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    await call('POST', 'http://localhost/api/schedule/day/2026-05-09/validate', {
      status: 3,
      nonCooking: { kind: 'order_in', customLabel: null },
    });

    // 1. Swap refuses Open source (dayIndex 1), Chosen source (dayIndex 6), and hosting targets with 409
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 1,
          toIndex: 3,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'swap',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 6,
          toIndex: 3,
          recipeId: MOCK_IDS.RECIPE_CARBONARA,
          intent: 'swap',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 0,
          toIndex: 1,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'swap',
        })
      ).status
    ).toBe(409);

    // 2. Defer refuses Open or Chosen hosting source with 409
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 1,
          sourceDate: '2026-05-05',
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'defer',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 6,
          sourceDate: '2026-05-10',
          recipeId: MOCK_IDS.RECIPE_CARBONARA,
          intent: 'defer',
        })
      ).status
    ).toBe(409);

    // 3. Tomorrow refuses hosting source with 409
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 1,
          toIndex: 2,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'tomorrow',
        })
      ).status
    ).toBe(409);

    // 4. Tomorrow from Mon 2026-05-04 jumps over Tue Hosting (2026-05-05) -> lands on Wed 2026-05-06, pushing Wed CHICKEN to Thu 2026-05-07!
    const monTomorrow = await call(
      'POST',
      'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04',
      {
        weekOffset: 0,
        fromIndex: 0,
        toIndex: 1,
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        intent: 'tomorrow',
      }
    );
    expect(monTomorrow.status).toBe(200);
    expect(monTomorrow.json.data).toMatchObject({
      moved: true,
      sourceDate: '2026-05-04',
      destinationDate: '2026-05-06',
    });

    const schedAfterMon = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(schedAfterMon.days[0].plan).toEqual({ kind: 'empty' });
    expect(schedAfterMon.days[1].plan.kind).toBe('hosting');
    expect(schedAfterMon.days[2].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(schedAfterMon.days[3].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CHICKEN);

    // 5. Tomorrow from Fri 2026-05-08 jumps over Sat Order In, Sun Cooked Chosen Hosting, AND Mon Next-Week Hosting -> lands Tue 2026-05-12!
    const friTomorrow = await call(
      'POST',
      'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04',
      {
        weekOffset: 0,
        fromIndex: 4,
        toIndex: 5,
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        intent: 'tomorrow',
      }
    );
    expect(friTomorrow.status).toBe(200);
    expect(friTomorrow.json.data).toMatchObject({
      moved: true,
      sourceDate: '2026-05-08',
      destinationDate: '2026-05-12',
      affectedWeekStartDates: ['2026-05-04', '2026-05-11'],
    });

    // 6. Defer from Thu 2026-05-07 (CHICKEN) skips Mon Next-Week Hosting (2026-05-11) and Tue occupied (2026-05-12) -> lands Wed 2026-05-13!
    const thuDefer = await call(
      'POST',
      'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04',
      {
        weekOffset: 0,
        fromIndex: 3,
        sourceDate: '2026-05-07',
        recipeId: MOCK_IDS.RECIPE_CHICKEN,
        intent: 'defer',
      }
    );
    expect(thuDefer.status).toBe(200);
    expect(thuDefer.json.data).toMatchObject({
      moved: true,
      sourceDate: '2026-05-07',
      destinationDate: '2026-05-13',
      scheduledWeekOffset: 1,
    });
  });
});
