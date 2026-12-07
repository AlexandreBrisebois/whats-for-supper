import type { Route } from '@playwright/test';
import type { MockCommonContext, MockExtra } from '../context';

export async function registerGroceryRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;
  const groceryWeek = (route: Route) =>
    ctx.addDays(
      new URL(route.request().url()).searchParams.has('referenceWeekStartDate')
        ? ctx.readReference(new URL(route.request().url()))!
        : ctx.scheduleCalendar.currentWeekStartDate,
      Number(new URL(route.request().url()).pathname.split('/')[3]) * 7
    );
  const emitGroceryChecks = async (route: Route) => {
    const captured = ctx.groceryRows.snapshot(groceryWeek(route));
    await page.evaluate(
      (payload) =>
        (window as any).__sseSource?.dispatchEvent(
          new MessageEvent('grocery_updated', { data: JSON.stringify(payload) })
        ),
      {
        type: 'grocery_updated',
        weekOffset: Number(new URL(route.request().url()).pathname.split('/')[3]),
        ...captured,
      }
    );
  };
  for (const kind of ['item', 'bulk'] as const) {
    const suffix = kind === 'item' ? '/item' : '';
    await page.route(`**/api/schedule/*/grocery${suffix}**`, async (route) => {
      if (
        route.request().method() !== 'PATCH' ||
        !new RegExp(`^/api/schedule/[^/]+/grocery${suffix}$`).test(
          new URL(route.request().url()).pathname
        )
      )
        return route.fallback();
      if (!ctx.readReference(new URL(route.request().url())))
        return ctx.fulfill(route, { status: 400, json: { message: 'Invalid reference Monday.' } });
      await ctx.processGroceryWrite(async () => {
        const body = route.request().postDataJSON();
        const week = groceryWeek(route);
        const result = ctx.groceryRows.mutate(week, kind, body);
        const committed = result.status === 200 && !ctx.groceryRows.replayed;
        if (committed) ctx.scheduleRevision++;
        await ctx.fulfill(route, result);
        if (committed) await emitGroceryChecks(route);
      });
    });
  }

  // Stateful everyday grocery extras. These handlers intentionally preserve distinct
  // same-name occurrences and expose writes through subsequent schedule reads.
  await page.route(
    (url) => url.pathname === '/api/grocery-extras/suggestions',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const query =
        new URL(route.request().url()).searchParams.get('query')?.trim().toLowerCase() ?? '';
      if (query.length < 2)
        return ctx.fulfill(route, { status: 400, json: { message: 'Enter two characters.' } });
      const outstanding = new Set(
        [...ctx.groceryExtras.values()]
          .filter((x) => !x.removed && !x.checked)
          .map((x) => x.normalizedKey)
      );
      const latestByName = new Map<string, MockExtra>();
      for (const occurrence of ctx.groceryExtras.values()) {
        const latest = latestByName.get(occurrence.normalizedKey);
        if (!latest || occurrence.version >= latest.version)
          latestByName.set(occurrence.normalizedKey, occurrence);
      }
      const seen = new Set<string>();
      const names = ctx.extraHistory
        .filter((name) => {
          const key = name.trim().toLowerCase().replace(/\s+/g, ' ');
          if (
            seen.has(key) ||
            outstanding.has(key) ||
            latestByName.get(key)?.removed ||
            !key.includes(query)
          )
            return false;
          seen.add(key);
          return true;
        })
        .sort(
          (a, b) =>
            Number(!a.toLowerCase().startsWith(query)) - Number(!b.toLowerCase().startsWith(query))
        )
        .slice(0, 3);
      await ctx.fulfill(route, { status: 200, json: { names } });
    }
  );
  await page.route('**/api/grocery-extras/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.pathname.endsWith('/suggestions')) return route.fallback();

    const request = route.request();
    const id = decodeURIComponent(requestUrl.pathname.split('/').at(-1) ?? '');
    const current = ctx.groceryExtras.get(id);
    if (current?.removed)
      return ctx.fulfill(route, {
        status: 409,
        json: { message: 'Already removed.', absent: true },
      });
    if (!current) return ctx.fulfill(route, { status: 404, json: { message: 'Not found.' } });
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>;
      const fields = ['name', 'checked', 'grocerySection'].filter(
        (field) => body[field] !== undefined
      );
      if (
        fields.length !== 1 ||
        !Number.isInteger(body.expectedVersion) ||
        Number(body.expectedVersion) < 1 ||
        (fields[0] === 'name' &&
          (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 200)) ||
        (fields[0] === 'grocerySection' &&
          ![
            'Produce',
            'Deli',
            'Bakery',
            'Meat',
            'Seafood',
            'Dairy & Eggs',
            'Frozen',
            'Pantry',
            'Beverages',
            'Grocery',
          ].includes(String(body.grocerySection)))
      )
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Supply one valid current-week change.' },
        });
      if (
        body.weekStartDate !== current.occurrenceWeekStartDate ||
        current.occurrenceWeekStartDate !== ctx.scheduleCalendar.currentWeekStartDate ||
        body.expectedVersion !== current.version
      )
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Changed elsewhere.', absent: false, current },
        });
      const updated = { ...current, version: current.version + 1 };
      if (typeof body.name === 'string') {
        updated.name = body.name.trim();
        updated.normalizedKey = updated.name.toLowerCase().replace(/\s+/g, ' ');
        ctx.extraHistory.unshift(updated.name);
      }
      if (typeof body.checked === 'boolean') updated.checked = body.checked;
      if (typeof body.grocerySection === 'string') updated.grocerySection = body.grocerySection;
      ctx.groceryExtras.set(id, updated);
      ctx.scheduleRevision++;
      await ctx.emitExtras();
      return ctx.fulfill(route, { status: 200, json: updated });
    }
    if (request.method() === 'DELETE') {
      const url = new URL(request.url());
      const expected = Number(url.searchParams.get('expectedVersion'));
      if (!Number.isInteger(expected) || expected < 1)
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'expectedVersion must be positive.' },
        });
      if (
        url.searchParams.get('weekStartDate') !== current.occurrenceWeekStartDate ||
        current.occurrenceWeekStartDate !== ctx.scheduleCalendar.currentWeekStartDate
      )
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Current occurrence required.', absent: false, current },
        });
      if (expected !== current.version)
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'Changed elsewhere.', current },
        });
      ctx.groceryExtras.set(id, { ...current, removed: true, version: current.version + 1 });
      ctx.scheduleRevision++;
      await ctx.emitExtras();
      return ctx.fulfill(route, { status: 204 });
    }
    return route.fallback();
  });
  await page.route('**/api/grocery-extras', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as {
      clientId?: string;
      name?: string;
      weekStartDate?: string;
    };
    const name = body.name?.trim() ?? '';
    if (
      !name ||
      name.length > 200 ||
      !body.clientId ||
      body.weekStartDate !== ctx.scheduleCalendar.currentWeekStartDate
    )
      return ctx.fulfill(route, {
        status: 400,
        json: { message: 'Current week and name are required.' },
      });
    const replay = body.clientId && ctx.extraSubmissions.get(body.clientId);
    if (replay) {
      if (replay.name !== name || replay.week !== body.weekStartDate)
        return ctx.fulfill(route, {
          status: 409,
          json: {
            message: 'Client identity belongs to another submission.',
            current: ctx.groceryExtras.get(replay.id),
          },
        });
      if (ctx.groceryExtras.get(replay.id)?.removed)
        return ctx.fulfill(route, {
          status: 409,
          json: { message: 'The extra was removed.', absent: true, current: null },
        });
      return ctx.fulfill(route, { status: 200, json: ctx.groceryExtras.get(replay.id) });
    }
    const id = body.clientId ?? crypto.randomUUID();
    const extra: MockExtra = {
      id,
      lineageId: id,
      name,
      normalizedKey: name.toLowerCase().replace(/\s+/g, ' '),
      grocerySection: 'Grocery',
      checked: false,
      occurrenceWeekStartDate: body.weekStartDate,
      readOnly: false,
      source: 'extra',
      version: 1,
    };
    ctx.groceryExtras.set(id, extra);
    ctx.scheduleRevision++;
    if (body.clientId)
      ctx.extraSubmissions.set(body.clientId, { id, name, week: body.weekStartDate });
    ctx.extraHistory.unshift(name);
    await ctx.emitExtras();
    await ctx.fulfill(route, { status: 201, json: extra });
  });
}
