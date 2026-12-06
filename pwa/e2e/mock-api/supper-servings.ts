import type { Page, Route } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import type { RecipeDto } from '../../src/lib/api/generated/models/index';
import { builders, currentMonday, toDateStr } from '../../src/testing/builders';
import { MOCK_IDS } from '../../src/testing/mock-ids';
import { cookingProjection, structuredIngredientLines } from '../cooking-step-projection';
import { declaredPackageGroceryRows } from '../declared-package-grocery';
import { createGroceryRowState } from '../grocery-row-state';
import { dayAllRecipes, dayRecipe, syncSchedulePlans } from './plan-helpers';

export async function refuseDemoManagement(route: Route) {
  return route.fulfill({
    status: 403,
    json: {
      status: 403,
      code: 'DEMO_MANAGEMENT_UNAVAILABLE',
      message:
        'Baseline capture and manual household restores are unavailable in Demo Mode. Demo resets run on the automatic schedule.',
    },
  });
}

/** Stateful serving boundary. Explicit refresh controls let tests model durable work without timers. */
export async function mockSupperServings(
  page: Page,
  scheduleFor: (offset: number, reference: string) => any,
  options: {
    delayed?: boolean;
    failRefresh?: boolean;
    knownRecipe?: {
      id: string;
      basis: number;
      quantity: number;
      ingredient: string;
      unit: string;
      source?: {
        ingredients: string[];
        supplies: { name: string; quantity: number; unitText: string | null }[];
      };
    };
    readFamilyCount: () => number;
    readRecipe?: (id: string) => RecipeDto;
    bumpRevision?: () => number;
    rowState?: ReturnType<typeof createGroceryRowState>;
    checkState?: {
      read: (week: string) => Record<string, boolean>;
      write: (week: string, checks: Record<string, boolean>) => void;
    };
  }
) {
  const overrides = new Map<string, number>();
  const inherited = new Map<string, number | null>();
  const schedules = new Map<string, any>();
  const saved = new Map<string, any>();
  const projected = new Map<string, { groceryItems: any }>();
  const groceryRows = options.rowState ?? createGroceryRowState();
  const decorateGrocery = (schedule: any) => {
    const week = String(schedule.weekStartDate);
    const state = saved.get(week);
    if (state) schedule.groceryRefresh = state.groceryRefresh;
    const projection = projected.get(week);
    if (projection) schedule.groceryItems = projection.groceryItems;
    groceryRows.decorate(schedule);
  };

  const known = options.knownRecipe;
  const sourceText = known ? `${known.quantity} ${known.unit} ${known.ingredient}` : '';
  const sourceTexts = known?.source?.ingredients ?? (known ? [sourceText] : []);
  let currentTexts = [...sourceTexts];
  const knownLines = (target: number | null) => {
    const canonical = options.readRecipe?.(known!.id);
    if (canonical?.contentSchemaVersion === 2) return structuredIngredientLines(canonical, target);
    const supplies =
      known?.source?.supplies ??
      (known ? [{ name: known.ingredient, quantity: known.quantity, unitText: known.unit }] : []);
    const coherent =
      JSON.stringify(currentTexts.map((text) => text.trim())) ===
      JSON.stringify(sourceTexts.map((text) => text.trim()));
    const normalize = (text: string) =>
      text.normalize('NFC').toUpperCase().replace(/\s+/gu, ' ').trim();
    const candidates = supplies.map((supply) => {
      const name = normalize(supply.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(`(^|[^\\p{L}\\p{M}\\p{N}])${name}($|[^\\p{L}\\p{M}\\p{N}])`, 'u');
      return currentTexts.flatMap((text, index) => (pattern.test(normalize(text)) ? [index] : []));
    });
    return currentTexts.map((text, index) => {
      const bound = coherent
        ? supplies.find((_, i) => {
            const matches = candidates[i];
            return (
              matches?.length === 1 &&
              matches[0] === index &&
              candidates.filter((other) => other.includes(index)).length === 1
            );
          })
        : undefined;
      const unquantified = !bound && /to taste|for frying|au goût|pour frire/i.test(text);
      return {
        originalText: text,
        name: bound ? bound.name : text,
        quantity: bound ? bound.quantity * ((target ?? known!.basis) / known!.basis) : null,
        unitText: bound?.unitText ?? null,
        status: unquantified
          ? 'unquantified'
          : bound
            ? target == null
              ? 'original'
              : 'scaled'
            : 'unresolved',
        issues: bound || unquantified ? [] : [coherent ? 'unreliable_amount' : 'stale_source'],
      };
    });
  };
  // Generic sources share recipe GET/PATCH state. Text without coherent supply is never parsed into amounts.
  const recipeSource = (id: string) => options.readRecipe?.(id) ?? builders.recipe({ id });
  const basisFor = (id: string) =>
    id === known?.id ? known.basis : (recipeSource(id).servings ?? null);
  const linesFor = (id: string, target: number | null) =>
    recipeSource(id).contentSchemaVersion === 2
      ? structuredIngredientLines(recipeSource(id), target)
      : id === known?.id
        ? knownLines(target)
        : (recipeSource(id).ingredients ?? []).map((text) => {
            const unquantified =
              /to taste|for frying|au goût|au gout|pour la friture|pour frire/i.test(text);
            return {
              originalText: text,
              name: text,
              quantity: null,
              unitText: null,
              status: unquantified ? 'unquantified' : 'unresolved',
              issues: unquantified
                ? []
                : target != null && !(basisFor(id)! > 0)
                  ? ['missing_basis']
                  : ['unreliable_amount'],
            };
          });
  // Keep the stored choice separate from the effective automatic count for recovery and provenance.
  let savedUsual: number | null = null;
  const usual = () => {
    if (savedUsual !== null) return savedUsual;
    const count = options.readFamilyCount();
    return count > 0 ? count : null;
  };
  let sequence = 0;
  let loseSaveReply = false;
  const referenceDefault = toDateStr(currentMonday());
  const dateString = (value: unknown) => String(value ?? '');
  const add = (date: string, count: number) =>
    toDateStr(new Date(Date.parse(date + 'T00:00:00Z') + count * 86400000));
  const read = (offset: number, reference: string): any => {
    const schedule = scheduleFor(offset, reference);
    const monday = dateString(schedule.weekStartDate);
    const previous = saved.get(monday);
    schedules.set(monday, schedule);
    return {
      referenceWeekStartDate: reference,
      weekOffset: offset,
      weekStartDate: monday,
      defaultServings: usual(),
      defaultServingsSource: savedUsual === null ? 'family' : 'explicit',
      version: `${sequence}|${savedUsual === null ? `family:${usual()}` : `explicit:${savedUsual}`}|${JSON.stringify(
        schedule.days
          .filter(
            (day: any) =>
              day.preparation ||
              day.status === 2 ||
              day.status === 3 ||
              day.plan?.kind === 'hosting'
          )
          .map((day: any) => [
            dateString(day.date),
            day.status,
            day.id ?? null,
            dayRecipe(day)?.id ?? null,
            day.preparation?.preparedAtUtc ?? null,
            day.preparation?.servings ?? null,
            day.plan?.kind === 'hosting' ? day.plan.occasionId : null,
            day.plan?.kind === 'hosting' ? day.plan.headcount : null,
          ])
      )}`,
      days: schedule.days.map((day: any) => ({
        date: dateString(day.date),
        servings: day.preparation
          ? day.preparation.servings
          : day.plan?.kind === 'hosting'
            ? day.plan.headcount
            : (overrides.get(dateString(day.date)) ??
              (day.status === 2 || dateString(day.date) < dateString(schedule.calendar.today)
                ? (inherited.get(dateString(day.date)) ?? null)
                : usual())),
        overrideServings:
          day.plan?.kind === 'hosting'
            ? day.plan.headcount
            : (overrides.get(dateString(day.date)) ?? null),
        editable:
          day.plan?.kind !== 'hosting' &&
          (day.status !== 2 || dateString(day.date) === dateString(schedule.calendar.today)) &&
          day.status !== 3 &&
          !day.preparation &&
          dateString(day.date) >= dateString(schedule.calendar.today),
      })),
      groceryRefresh: previous?.groceryRefresh ?? {
        status: 'current',
        version: String(sequence),
        appliedVersion: String(sequence),
        resetSummaryVersion: null,
      },
    };
  };
  const groceryInputVersion = (schedule: any, state: any) =>
    JSON.stringify(
      schedule.days
        .filter((day: any) => dayAllRecipes(day).length > 0)
        .map((day: any) => {
          const target =
            day.status === 3
              ? null
              : (state.days.find((item: any) => item.date === String(day.date))?.servings ?? null);
          return [
            String(day.date),
            day.occurrenceId,
            day.status === 3 ? null : known?.basis,
            target,
            dayAllRecipes(day).map((recipe) => [
              recipe.id,
              recipe.id === known?.id
                ? knownLines(target)
                : recipe.id && recipeSource(recipe.id).contentSchemaVersion === 2
                  ? structuredIngredientLines(recipeSource(recipe.id), target)
                  : (recipe.ingredients ?? null),
            ]),
          ];
        })
    );
  const complete = (state: any, fail = false) => {
    const schedule = scheduleFor(state.weekOffset, state.referenceWeekStartDate);
    const previousProjection = projected.get(state.weekStartDate);
    const known = options.knownRecipe;
    if (previousProjection && fail) schedule.groceryItems = previousProjection.groceryItems;
    if (!fail) {
      const current = read(state.weekOffset, state.referenceWeekStartDate);
      const dayServings = (day: any) =>
        day.status === 3
          ? null
          : (current.days.find((item: any) => item.date === dateString(day.date))?.servings ??
            null);
      if (known) {
        const occurrences = schedule.days.filter((day: any) =>
          dayAllRecipes(day).some((r) => r.id === known.id)
        );
        const quantity = occurrences.reduce(
          (sum: number, day: any) => sum + (knownLines(dayServings(day))[0]?.quantity ?? 0),
          0
        );
        // The fixture's known unit is canonical; absent units share the unitless bucket.
        const unrelated = (schedule.groceryItems ?? []).flatMap((item: any) => {
          if (!item.recipeIds?.includes(known.id)) return [item];
          const recipeIds = item.recipeIds.filter((id: string) => id !== known.id);
          return recipeIds.length ? [{ ...item, recipeIds }] : [];
        });
        schedule.groceryItems = [
          ...unrelated,
          ...(occurrences.length === 0
            ? []
            : recipeSource(known.id).contentSchemaVersion === 2
              ? declaredPackageGroceryRows(
                  knownLines(null).map((line, index) => ({
                    displayName: line.name,
                    normalizedKey: line.name,
                    section: 'Pantry',
                    quantity: occurrences.reduce(
                      (sum: number, day: any) =>
                        sum + (knownLines(dayServings(day))[index]?.quantity ?? 0),
                      0
                    ),
                    quantityComplete: occurrences.every(
                      (day: any) => knownLines(dayServings(day))[index]?.quantity != null
                    ),
                    unitText: line.unitText,
                    recipeIds: [known.id],
                  })),
                  recipeSource(known.id).ingredientLines ?? [],
                  occurrences.map(dayServings),
                  recipeSource(known.id).servings ?? null
                )
              : currentTexts.length !== 1 || currentTexts[0] !== sourceText
                ? knownLines(null).map((line) => ({
                    displayName: line.name,
                    normalizedKey: line.name,
                    section: 'Pantry',
                    quantity: null,
                    quantityComplete: line.status !== 'unresolved',
                    unitText: null,
                    recipeIds: [known.id],
                  }))
                : [
                    {
                      displayName: known.ingredient,
                      normalizedKey: known.ingredient,
                      section: 'Pantry',
                      quantity,
                      quantityComplete: true,
                      unitText: known.unit,
                      recipeIds: [known.id],
                    },
                  ]),
        ];
      }
      const structuredIds: string[] = [
        ...new Set(
          (schedule.days as any[]).flatMap((day) =>
            dayAllRecipes(day)
              .map((r) => r.id)
              .filter(
                (id): id is string =>
                  typeof id === 'string' &&
                  id.length > 0 &&
                  id !== known?.id &&
                  recipeSource(id).contentSchemaVersion === 2
              )
          )
        ),
      ];
      for (const sid of structuredIds) {
        const source = recipeSource(sid);
        const sidOccurrences = schedule.days.filter((day: any) =>
          dayAllRecipes(day).some((r) => r.id === sid)
        );
        const baseLines = structuredIngredientLines(source, null);
        const unrelated = (schedule.groceryItems ?? []).flatMap((item: any) => {
          if (!item.recipeIds?.includes(sid)) return [item];
          const recipeIds = item.recipeIds.filter((id: string) => id !== sid);
          return recipeIds.length ? [{ ...item, recipeIds }] : [];
        });
        schedule.groceryItems = [
          ...unrelated,
          ...declaredPackageGroceryRows(
            baseLines.map((line, index) => ({
              displayName: line.name,
              normalizedKey: line.name,
              section: 'Pantry',
              quantity: sidOccurrences.reduce(
                (sum: number, day: any) =>
                  sum + (structuredIngredientLines(source, dayServings(day))[index]?.quantity ?? 0),
                0
              ),
              quantityComplete: sidOccurrences.every(
                (day: any) =>
                  structuredIngredientLines(source, dayServings(day))[index]?.quantity != null
              ),
              unitText: line.unitText,
              recipeIds: [sid],
              source: 'recipe',
              weekStartDate: state.weekStartDate,
              demandIdentity: `fixture:${line.name}`,
            })),
            source.ingredientLines ?? [],
            sidOccurrences.map(dayServings),
            source.servings ?? null
          ),
        ];
      }
    }
    state.groceryRefresh.status = fail ? 'failed' : 'current';
    if (!fail) {
      if (state.groceryRefresh.appliedVersion !== state.groceryRefresh.version)
        state.groceryRefresh.resetSummaryVersion = null;
      state.groceryRefresh.appliedVersion = state.groceryRefresh.version;
    }
    schedule.groceryRefresh = state.groceryRefresh;
    projected.set(state.weekStartDate, {
      groceryItems: schedule.groceryItems,
    });
  };
  const materialize = (schedule: any) => {
    let changed = false;
    for (const day of schedule.days) {
      const date = dateString(day.date);
      if (
        day.plan?.kind === 'hosting' ||
        (!dayRecipe(day) && !day.removalToken) ||
        day.preparation ||
        overrides.has(date) ||
        day.status === 2 ||
        day.status === 3 ||
        date < dateString(schedule.calendar.today)
      )
        continue;
      if (!inherited.has(date) || inherited.get(date) !== usual()) {
        inherited.set(date, usual());
        changed = true;
      }
    }
    if (changed) sequence++;
  };
  // Calendar handlers own movement policy. This owner only applies dated projection consequences.
  const calendarChanged = (
    dates: string[],
    reference: string,
    refreshNow = true,
    fail = options.failRefresh
  ) => {
    const weeks = [
      ...new Set(
        dates.map((date) => add(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7)))
      ),
    ];
    for (const monday of weeks) {
      const offset = Math.round((Date.parse(monday) - Date.parse(reference)) / 604800000);
      const schedule = scheduleFor(offset, reference);
      materialize(schedule);
      const state = read(offset, reference);
      const version = groceryInputVersion(schedule, state);
      if (state.groceryRefresh.version === version) continue;
      state.groceryRefresh = {
        ...state.groceryRefresh,
        status: 'updating',
        version,
        workflowId: randomUUID(),
      };
      saved.set(monday, state);
      if (refreshNow && !options.delayed) complete(state, fail);
    }
    return weeks.every((week) => saved.get(week)?.groceryRefresh.status === 'current');
  };
  const membershipChanged = async () => {
    if (savedUsual !== null) return;
    sequence++;
    const nextRev = options.bumpRevision?.();
    for (const schedule of schedules.values()) {
      const reference = dateString(schedule.calendar.referenceWeekStartDate);
      calendarChanged([dateString(schedule.weekStartDate)], reference, false);
      const current = syncSchedulePlans(scheduleFor(schedule.weekOffset, reference));
      if (nextRev !== undefined) current.revision = nextRev;
      decorateGrocery(current);
      await page
        .evaluate(
          (snapshot) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('week_updated', {
                data: JSON.stringify({ type: 'week_updated', schedule: snapshot }),
              })
            ),
          current
        )
        .catch(() => {});
    }
    if (!options.delayed) for (const state of saved.values()) complete(state, options.failRefresh);
  };
  const handleServings = async (route: Route) => {
    const method = route.request().method();
    const url = new URL(route.request().url());
    const body = method === 'GET' ? null : route.request().postDataJSON();
    if (url.pathname.endsWith('/refresh') && method === 'POST') {
      if (
        !Array.isArray(body?.weekStartDates) ||
        body.weekStartDates.some((day: string) => new Date(day + 'T00:00:00Z').getUTCDay() !== 1)
      )
        return route.fulfill({ status: 400, json: { message: 'Choose Monday weeks.' } });
      const refreshed: any[] = [];
      for (const day of body.weekStartDates) {
        const state = saved.get(day);
        if (state) {
          state.groceryRefresh = {
            ...state.groceryRefresh,
            status: 'updating',
            workflowId: randomUUID(),
          };
          refreshed.push(state);
        }
      }
      await route.fulfill({ status: 202 });
      if (!options.delayed) for (const state of refreshed) complete(state, options.failRefresh);
      return;
    }
    if (method !== 'GET' && method !== 'PUT') return route.fulfill({ status: 405 });
    const reference =
      body?.referenceWeekStartDate ??
      url.searchParams.get('referenceWeekStartDate') ??
      referenceDefault;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(reference) ||
      new Date(reference + 'T00:00:00Z').getUTCDay() !== 1
    )
      return route.fulfill({ status: 400 });
    const offset = body?.weekOffset ?? Number(url.searchParams.get('weekOffset') ?? 0);
    const state = read(offset, reference);
    if (method === 'GET') return route.fulfill({ json: { data: state } });
    if (body.expectedVersion !== state.version)
      return route.fulfill({ status: 409, json: { message: 'Portions changed.' } });
    const countValid = (value: unknown) =>
      value === null ||
      (Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 2147483647);
    if (
      !Array.isArray(body.days) ||
      new Set(body.days.map((day: any) => day.date)).size !== body.days.length ||
      body.days.some(
        (day: any) =>
          !countValid(day.servings) ||
          !state.days.find((savedDay: any) => savedDay.date === day.date)?.editable
      ) ||
      ('defaultServings' in body && !countValid(body.defaultServings))
    )
      return route.fulfill({ status: 400 });
    if ('defaultServings' in body) savedUsual = body.defaultServings;
    for (const day of body.days) {
      if (day.servings === null) overrides.delete(day.date);
      else overrides.set(day.date, day.servings);
      inherited.set(day.date, usual());
    }
    sequence++;
    const nextRev = options.bumpRevision?.();
    for (const schedule of schedules.values())
      materialize(scheduleFor(schedule.weekOffset, schedule.calendar.referenceWeekStartDate));
    const result = read(offset, reference);
    result.affectedWeekStartDates = [result.weekStartDate];
    result.groceryRefresh = {
      ...result.groceryRefresh,
      status: 'updating',
      version: groceryInputVersion(scheduleFor(offset, reference), result),
      workflowId: randomUUID(),
    };
    saved.set(result.weekStartDate, result);
    const affected = new Set([result.weekStartDate]);
    if ('defaultServings' in body) {
      for (const schedule of [...schedules.values()]) {
        calendarChanged([String(schedule.weekStartDate)], reference, false);
        if (saved.get(String(schedule.weekStartDate))?.groceryRefresh.status === 'updating')
          affected.add(String(schedule.weekStartDate));
      }
    }
    result.affectedWeekStartDates = [...affected];
    scheduleFor(offset, reference).groceryRefresh = result.groceryRefresh;
    if (loseSaveReply) {
      loseSaveReply = false;
      if (!options.delayed)
        for (const week of affected) complete(saved.get(week), options.failRefresh);
      await route.abort('connectionreset');
      return;
    }
    await route.fulfill({ json: { data: result } });
    for (const changedWeek of saved.keys()) {
      const changedOffset = Math.round(
        (Date.parse(changedWeek) - Date.parse(referenceDefault)) / 604800000
      );
      const schedule = syncSchedulePlans(scheduleFor(changedOffset, referenceDefault));
      if (nextRev !== undefined) schedule.revision = nextRev;
      await page
        .evaluate(
          (schedule) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('week_updated', {
                data: JSON.stringify({ type: 'week_updated', schedule }),
              })
            ),
          schedule
        )
        .catch(() => {});
    }
    if (!options.delayed)
      for (const week of affected) complete(saved.get(week), options.failRefresh);
  };
  const recipeChanged = async (id: string, changes: Partial<RecipeDto>) => {
    if (
      !known ||
      known.id !== id ||
      (!Object.hasOwn(changes, 'servings') && !Array.isArray(changes.ingredients))
    )
      return;
    if (Object.hasOwn(changes, 'servings')) known.basis = changes.servings!;
    if (Array.isArray(changes.ingredients)) currentTexts = changes.ingredients;
    for (const previous of [...schedules.values()]) {
      if (
        !previous.days.some(
          (day: any) =>
            dayRecipe(day)?.id === id && String(day.date) >= String(previous.calendar.today)
        )
      )
        continue;
      const reference = previous.calendar.referenceWeekStartDate;
      calendarChanged([String(previous.weekStartDate)], reference);
      const schedule = syncSchedulePlans(scheduleFor(previous.weekOffset, reference));
      const nextRev = options.bumpRevision?.();
      if (nextRev !== undefined) schedule.revision = nextRev;
      const state = saved.get(String(previous.weekStartDate));
      if (state) schedule.groceryRefresh = state.groceryRefresh;
      const projection = projected.get(String(previous.weekStartDate));
      if (projection) schedule.groceryItems = projection.groceryItems;
      await page
        .evaluate(
          (snapshot) =>
            (window as any).__sseSource?.dispatchEvent(
              new MessageEvent('week_updated', {
                data: JSON.stringify({ type: 'week_updated', schedule: snapshot }),
              })
            ),
          schedule
        )
        .catch(() => {});
    }
  };
  await page.route('**/api/recipes/*', async (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3];
    if (request.method() !== 'PATCH' || !known || known.id !== id) return route.fallback();
    const changes = request.postDataJSON();
    // Let the common handler reject before publishing a mock projection update.
    if (Object.hasOwn(changes, 'ingredientLines') || Object.hasOwn(changes, 'instructionSections'))
      return route.fallback();
    if (
      Object.hasOwn(changes, 'servings') &&
      (!Number.isInteger(changes.servings) || changes.servings < 1 || changes.servings > 2147483647)
    )
      return route.fulfill({
        status: 400,
        json: { message: 'Servings must be a positive whole number.' },
      });
    await route.fallback();
    await recipeChanged(id, changes);
  });
  const preparationContext = (date: string, id: string) => {
    const index = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const monday = add(date, -index);
    const offset = Math.round((Date.parse(monday) - Date.parse(referenceDefault)) / 604800000);
    const occurrence = scheduleFor(offset, referenceDefault).days.find(
      (day: any) => day.date === date
    );
    const day = read(offset, referenceDefault).days.find((day: any) => day.date === date);
    const version = createHash('sha256')
      .update(
        JSON.stringify([
          id,
          date,
          occurrence?.occurrenceId,
          basisFor(id),
          linesFor(id, day.servings),
          day.servings,
        ])
      )
      .digest('hex')
      .toUpperCase();
    const matchingDish =
      occurrence?.plan?.kind === 'meal' || occurrence?.plan?.kind === 'hosting'
        ? occurrence.plan.dishes?.find((dish: any) => dish.recipe?.id === id)
        : null;
    const dishPreparation =
      matchingDish?.preparation ??
      (occurrence?.preparation
        ? {
            preparedOn: occurrence.preparation.preparedOn,
            preparedAtUtc: occurrence.preparation.preparedAtUtc,
          }
        : null);
    return {
      preparationPlanToken: occurrence?.removalToken ?? null,
      preparationServingVersion: version,
      preparation: occurrence?.preparation ?? null,
      dishPreparation,
      targetServings: day.servings,
      baseServings: basisFor(id),
    };
  };
  const ingredientPreview = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const id = url.pathname.split('/')[3] ?? '';
    const target = Number(url.searchParams.get('targetServings'));
    if (![2, 4, 6].includes(target))
      return route.fulfill({ status: 400, json: { message: 'Choose two, four or six portions.' } });
    if (!Object.values(MOCK_IDS).includes(id as any))
      return route.fulfill({ status: 404, json: { message: 'Recipe not found.' } });
    const lines = linesFor(id, target);
    const unresolved = !(basisFor(id)! > 0) || lines.some((line) => line.status === 'unresolved');
    return route.fulfill({
      json: {
        contentRevision: recipeSource(id).contentRevision ?? 'legacy.mock',
        contextKey: JSON.stringify([
          id,
          recipeSource(id).contentRevision,
          route.request().url(),
          basisFor(id),
          target,
          linesFor(id, target),
        ]),
        instructionProjection: cookingProjection(recipeSource(id), target),
        recipeId: id,
        baseServings: basisFor(id),
        targetServings: target,
        factor: basisFor(id)! > 0 ? target / basisFor(id)! : null,
        version: JSON.stringify([id, basisFor(id), target, lines]),
        status: unresolved
          ? lines.some((line) => line.status === 'scaled')
            ? 'partial'
            : 'unresolved'
          : 'scaled',
        lines,
      },
    });
  };
  await page.route('**/api/recipes/*/ingredient-preview*', ingredientPreview);
  const ingredientProjection = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    const id = url.pathname.split('/')[3] ?? '';
    const date = url.searchParams.get('supperDate');
    if (
      !date ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !['proposed', 'assigned'].includes(url.searchParams.get('context') ?? '') ||
      url.searchParams.has('targetServings')
    )
      return route.fulfill({ status: 400, json: { message: 'Capture a proposed supper date.' } });
    const instant = new Date(`${date}T00:00:00Z`);
    const index = (instant.getUTCDay() + 6) % 7;
    const monday = add(date, -index);
    const offset = Math.round((Date.parse(monday) - Date.parse(referenceDefault)) / 604800000);
    const state = read(offset, referenceDefault);
    const day = state.days.find((item: any) => item.date === date);
    if (!day) return route.fulfill({ status: 400, json: { message: 'Date unavailable.' } });
    const context = url.searchParams.get('context');
    const occurrence = scheduleFor(offset, referenceDefault).days?.find(
      (item: any) => item.date === date
    );
    const hasAssignedDish =
      occurrence?.plan?.kind === 'meal' || occurrence?.plan?.kind === 'hosting'
        ? Boolean(occurrence.plan.dishes?.some((dish: any) => dish.recipe?.id === id))
        : dayRecipe(occurrence)?.id === id;
    if (
      context === 'assigned' &&
      (!url.searchParams.get('occurrenceId') ||
        occurrence?.occurrenceId !== url.searchParams.get('occurrenceId') ||
        !hasAssignedDish)
    )
      return route.fulfill({ status: 409, json: { message: 'That supper plan changed.' } });
    const target = context === 'assigned' && occurrence?.status === 3 ? null : day.servings;
    return route.fulfill({
      json: {
        ...(context === 'assigned'
          ? preparationContext(date, id)
          : {
              preparationPlanToken: null,
              preparationServingVersion: null,
              preparation: null,
              dishPreparation: null,
            }),
        contentRevision: recipeSource(id).contentRevision ?? 'legacy.mock',
        contextKey: JSON.stringify([
          id,
          recipeSource(id).contentRevision,
          route.request().url(),
          basisFor(id),
          target,
          linesFor(id, target),
        ]),
        instructionProjection: cookingProjection(recipeSource(id), target),
        recipeId: id,
        supperDate: date,
        context,
        occurrenceId: context === 'assigned' ? occurrence?.occurrenceId : null,
        baseServings: basisFor(id),
        targetServings: target,
        factor: target == null || !(basisFor(id)! > 0) ? null : target / basisFor(id)!,
        servingVersion: state.version,
        version: JSON.stringify([
          id,
          date,
          context,
          context === 'assigned' ? occurrence?.occurrenceId : null,
          basisFor(id),
          linesFor(id, target),
          target,
        ]),
        editable: day.editable,
        status:
          target == null
            ? 'original'
            : linesFor(id, target).some((line) => line.status === 'unresolved')
              ? linesFor(id, target).some((line) => line.status === 'scaled')
                ? 'partial'
                : 'unresolved'
              : 'scaled',
        lines: linesFor(id, target),
      },
    });
  };
  await page.route('**/api/recipes/*/ingredient-projection*', ingredientProjection);
  for (const suffix of ['grocery/item', 'grocery']) {
    await page.route(
      (url) => new RegExp(`^/api/schedule/[^/]+/${suffix}$`).test(url.pathname),
      async (route) => {
        if (route.request().method() !== 'PATCH') return route.fallback();
        const url = new URL(route.request().url());
        const offset = Number(url.pathname.split('/')[3]);
        const reference = url.searchParams.get('referenceWeekStartDate') ?? referenceDefault;
        const date = new Date(`${reference}T00:00:00Z`);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(reference) ||
          !Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0, 10) !== reference ||
          date.getUTCDay() !== 1
        )
          return route.fulfill({ status: 400, json: { message: 'Invalid reference Monday.' } });
        const schedule = scheduleFor(offset, reference);
        decorateGrocery(schedule);
        const body = route.request().postDataJSON();
        const result = groceryRows.mutate(
          String(schedule.weekStartDate),
          suffix.endsWith('/item') ? 'item' : 'bulk',
          body
        );
        if (result.status === 200) {
          options.bumpRevision?.();
          options.checkState?.write(
            String(schedule.weekStartDate),
            groceryRows.snapshot(String(schedule.weekStartDate)).groceryState
          );
        }
        await route.fulfill(result);
      }
    );
  }
  await page.route('**/api/schedule/servings*', handleServings);
  await page.route('**/api/schedule/servings/refresh*', handleServings);
  return {
    captureSnapshot: () =>
      structuredClone({
        savedUsual,
        sequence,
        overrides: [...overrides],
        inherited: [...inherited],
        saved: [...saved],
        projected: [...projected],
      }),
    restoreSnapshot: (snapshot: {
      savedUsual: number | null;
      sequence: number;
      overrides: [string, number][];
      inherited: [string, number | null][];
      saved: [string, any][];
      projected: [string, { groceryItems: any }][];
    }) => {
      savedUsual = snapshot.savedUsual;
      sequence = snapshot.sequence;
      overrides.clear();
      snapshot.overrides.forEach(([date, value]) => overrides.set(date, value));
      inherited.clear();
      snapshot.inherited.forEach(([date, value]) => inherited.set(date, value));
      saved.clear();
      snapshot.saved.forEach(([week, value]) => saved.set(week, value));
      projected.clear();
      snapshot.projected.forEach(([week, value]) => projected.set(week, value));
      schedules.clear();
    },
    membershipChanged,
    preparationContext,
    recipeChanged,
    ingredientProjection,
    ingredientPreview,
    calendarChanged,
    loseNextSaveReply: () => {
      loseSaveReply = true;
    },
    finishRefresh: (fail = false) => {
      for (const state of saved.values()) complete(state, fail);
    },
    decorateSchedule: decorateGrocery,
    syncHostingDate: (date: string, headcount: number | null) => {
      if (headcount === null) overrides.delete(date);
      else overrides.set(date, headcount);
      sequence++;
    },
  };
}
