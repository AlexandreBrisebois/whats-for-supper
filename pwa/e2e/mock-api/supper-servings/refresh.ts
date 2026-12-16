import type { Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { RecipeDto } from '../../../src/lib/api/generated/models/index';
import { structuredIngredientLines } from '../cooking-step-projection';
import { declaredPackageGroceryRows } from '../grocery/declared-package';
import { dayAllRecipes, dayRecipe, syncSchedulePlans } from '../schedule/plans';
import { addDays, dateString, type ServingsStore } from './overrides';
import type { ProjectionHandlers } from './projection';

export function createRefreshHandlers(
  page: Page,
  store: ServingsStore,
  projection: ProjectionHandlers
) {
  const { known, sourceText } = store;

  const emitWeekUpdated = async (schedule: any) => {
    try {
      await page.evaluate(
        (snapshot) =>
          (window as any).__sseSource?.dispatchEvent(
            new MessageEvent('week_updated', {
              data: JSON.stringify({ type: 'week_updated', schedule: snapshot }),
            })
          ),
        schedule
      );
    } catch (error) {
      if (!store.droppedNotification(error)) throw error;
    }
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
                ? projection.knownLines(target)
                : recipe.id &&
                    (projection.recipeSource(recipe.id).contentSchemaVersion === 2 ||
                      projection.recipeSource(recipe.id).contentSchemaVersion === 3)
                  ? structuredIngredientLines(projection.recipeSource(recipe.id), target)
                  : (recipe.ingredients ?? null),
            ]),
          ];
        })
    );

  const complete = (state: any, fail = false) => {
    const schedule = store.scheduleFor(state.weekOffset, state.referenceWeekStartDate);
    const previousProjection = store.projected.get(state.weekStartDate);
    if (previousProjection && fail) schedule.groceryItems = previousProjection.groceryItems;
    if (!fail) {
      const current = store.read(state.weekOffset, state.referenceWeekStartDate);
      const dayServings = (day: any) =>
        day.status === 3
          ? null
          : (current.days.find((item: any) => item.date === dateString(day.date))?.servings ??
            null);
      if (known) {
        const currentTexts = store.getCurrentTexts();
        const occurrences = schedule.days.filter((day: any) =>
          dayAllRecipes(day).some((r) => r.id === known.id)
        );
        const quantity = occurrences.reduce(
          (sum: number, day: any) =>
            sum + (projection.knownLines(dayServings(day))[0]?.quantity ?? 0),
          0
        );
        const unrelated = (schedule.groceryItems ?? []).flatMap((item: any) => {
          if (!item.recipeIds?.includes(known.id)) return [item];
          const recipeIds = item.recipeIds.filter((id: string) => id !== known.id);
          return recipeIds.length ? [{ ...item, recipeIds }] : [];
        });
        schedule.groceryItems = [
          ...unrelated,
          ...(occurrences.length === 0
            ? []
            : projection.recipeSource(known.id).contentSchemaVersion === 2 ||
                projection.recipeSource(known.id).contentSchemaVersion === 3
              ? declaredPackageGroceryRows(
                  projection.knownLines(null).map((line, index) => ({
                    displayName: line.name,
                    normalizedKey: line.name,
                    section: 'Pantry',
                    quantity: occurrences.reduce(
                      (sum: number, day: any) =>
                        sum + (projection.knownLines(dayServings(day))[index]?.quantity ?? 0),
                      0
                    ),
                    quantityComplete: occurrences.every(
                      (day: any) => projection.knownLines(dayServings(day))[index]?.quantity != null
                    ),
                    unitText: line.unitText,
                    recipeIds: [known.id],
                  })),
                  projection.recipeSource(known.id).ingredientLines ?? [],
                  occurrences.map(dayServings),
                  projection.recipeSource(known.id).servings ?? null
                )
              : currentTexts.length !== 1 || currentTexts[0] !== sourceText
                ? projection.knownLines(null).map((line) => ({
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
                  (projection.recipeSource(id).contentSchemaVersion === 2 ||
                    projection.recipeSource(id).contentSchemaVersion === 3)
              )
          )
        ),
      ];
      for (const sid of structuredIds) {
        const source = projection.recipeSource(sid);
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
    store.projected.set(state.weekStartDate, {
      groceryItems: schedule.groceryItems,
    });
  };

  const calendarChanged = (
    dates: string[],
    reference: string,
    refreshNow = true,
    fail = store.options.failRefresh
  ) => {
    store.setActiveReference(reference);
    const weeks = [
      ...new Set(
        dates.map((date) => addDays(date, -((new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7)))
      ),
    ];
    for (const monday of weeks) {
      const offset = Math.round((Date.parse(monday) - Date.parse(reference)) / 604800000);
      const schedule = store.scheduleFor(offset, reference);
      store.materialize(schedule);
      const state = store.read(offset, reference);
      const version = groceryInputVersion(schedule, state);
      if (state.groceryRefresh.version === version) continue;
      state.groceryRefresh = {
        ...state.groceryRefresh,
        status: 'updating',
        version,
        workflowId: randomUUID(),
      };
      store.saved.set(monday, state);
      if (refreshNow && !store.options.delayed) complete(state, fail);
    }
    return weeks.every((week) => store.saved.get(week)?.groceryRefresh.status === 'current');
  };

  const membershipChanged = async () => {
    if (store.getSavedUsual() !== null) return;
    store.bumpSequence();
    const nextRev = store.options.bumpRevision?.();
    for (const schedule of store.schedules.values()) {
      const reference = dateString(schedule.calendar.referenceWeekStartDate);
      calendarChanged([dateString(schedule.weekStartDate)], reference, false);
      const current = syncSchedulePlans(store.scheduleFor(schedule.weekOffset, reference));
      if (nextRev !== undefined) current.revision = nextRev;
      store.decorateGrocery(current);
      await emitWeekUpdated(current);
    }
    if (!store.options.delayed)
      for (const state of store.saved.values()) complete(state, store.options.failRefresh);
  };

  const recipeChanged = async (id: string, changes: Partial<RecipeDto>) => {
    if (
      !known ||
      known.id !== id ||
      (!Object.hasOwn(changes, 'servings') && !Array.isArray(changes.ingredients))
    )
      return;
    if (Object.hasOwn(changes, 'servings')) known.basis = changes.servings!;
    if (Array.isArray(changes.ingredients)) store.setCurrentTexts(changes.ingredients);
    for (const previous of [...store.schedules.values()]) {
      if (
        !previous.days.some(
          (day: any) =>
            dayRecipe(day)?.id === id && String(day.date) >= String(previous.calendar.today)
        )
      )
        continue;
      const reference = previous.calendar.referenceWeekStartDate;
      calendarChanged([String(previous.weekStartDate)], reference);
      const schedule = syncSchedulePlans(store.scheduleFor(previous.weekOffset, reference));
      const nextRev = store.options.bumpRevision?.();
      if (nextRev !== undefined) schedule.revision = nextRev;
      const state = store.saved.get(String(previous.weekStartDate));
      if (state) schedule.groceryRefresh = state.groceryRefresh;
      const projectionState = store.projected.get(String(previous.weekStartDate));
      if (projectionState) schedule.groceryItems = projectionState.groceryItems;
      await emitWeekUpdated(schedule);
    }
  };

  const registerGroceryRoutes = async () => {
    for (const suffix of ['grocery/item', 'grocery']) {
      await page.route(
        (url) => new RegExp(`^/api/schedule/[^/]+/${suffix}$`).test(url.pathname),
        async (route) => {
          if (route.request().method() !== 'PATCH') return route.fallback();
          const url = new URL(route.request().url());
          const offset = Number(url.pathname.split('/')[3]);
          const reference =
            url.searchParams.get('referenceWeekStartDate') ?? store.getActiveReference();
          const date = new Date(`${reference}T00:00:00Z`);
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(reference) ||
            !Number.isFinite(date.getTime()) ||
            date.toISOString().slice(0, 10) !== reference ||
            date.getUTCDay() !== 1
          )
            return route.fulfill({ status: 400, json: { message: 'Invalid reference Monday.' } });
          const schedule = store.scheduleFor(offset, reference);
          store.decorateGrocery(schedule);
          const body = route.request().postDataJSON();
          const result = store.groceryRows.mutate(
            String(schedule.weekStartDate),
            suffix.endsWith('/item') ? 'item' : 'bulk',
            body
          );
          if (result.status === 200) {
            store.options.bumpRevision?.();
            store.options.checkState?.write(
              String(schedule.weekStartDate),
              store.groceryRows.snapshot(String(schedule.weekStartDate)).groceryState
            );
          }
          await route.fulfill(result);
        }
      );
    }
  };

  return {
    emitWeekUpdated,
    groceryInputVersion,
    complete,
    calendarChanged,
    membershipChanged,
    recipeChanged,
    registerGroceryRoutes,
    finishRefresh: (fail = false) => {
      for (const state of store.saved.values()) complete(state, fail);
    },
  };
}
