import type { Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { RecipeDto } from '../../../src/lib/api/generated/models/index';
import { currentMonday, toDateStr } from '../../../src/testing/builders';
import { createGroceryRowState } from '../../grocery-row-state';
import { dayRecipe, syncSchedulePlans } from '../plan-helpers';

export interface KnownRecipeOption {
  id: string;
  basis: number;
  quantity: number;
  ingredient: string;
  unit: string;
  source?: {
    ingredients: string[];
    supplies: { name: string; quantity: number; unitText: string | null }[];
  };
}

export interface SupperServingsOptions {
  delayed?: boolean;
  failRefresh?: boolean;
  knownRecipe?: KnownRecipeOption;
  readFamilyCount: () => number;
  readRecipe?: (id: string) => RecipeDto;
  bumpRevision?: () => number;
  rowState?: ReturnType<typeof createGroceryRowState>;
  checkState?: {
    read: (week: string) => Record<string, boolean>;
    write: (week: string, checks: Record<string, boolean>) => void;
  };
  droppedNotification?: (error: unknown) => boolean;
}

export interface ServingsSnapshot {
  savedUsual: number | null;
  sequence: number;
  overrides: [string, number][];
  inherited: [string, number | null][];
  saved: [string, any][];
  projected: [string, { groceryItems: any }][];
}

export function dateString(value: unknown): string {
  return String(value ?? '');
}

export function addDays(date: string, count: number): string {
  return toDateStr(new Date(Date.parse(date + 'T00:00:00Z') + count * 86400000));
}

export function defaultDroppedNotification(error: unknown): boolean {
  const message =
    error instanceof Error ? (error.message.split('\n', 1)[0] ?? '').replace(/\.$/, '') : '';
  return (
    message ===
      'page.evaluate: Execution context was destroyed, most likely because of a navigation' ||
    message === 'page.evaluate: Target page, context or browser has been closed'
  );
}

export function createServingsStore(
  scheduleFor: (offset: number, reference: string) => any,
  options: SupperServingsOptions
) {
  const overrides = new Map<string, number>();
  const inherited = new Map<string, number | null>();
  const schedules = new Map<string, any>();
  const saved = new Map<string, any>();
  const projected = new Map<string, { groceryItems: any }>();
  const groceryRows = options.rowState ?? createGroceryRowState();

  // Clone caller's knownRecipe so in-place updates (e.g. basis changes) never mutate caller state.
  const known = options.knownRecipe ? { ...options.knownRecipe } : undefined;
  const sourceText = known ? `${known.quantity} ${known.unit} ${known.ingredient}` : '';
  const sourceTexts = known?.source?.ingredients ?? (known ? [sourceText] : []);
  let currentTexts = [...sourceTexts];

  // Keep the stored choice separate from the effective automatic count for recovery and provenance.
  let savedUsual: number | null = null;
  let sequence = 0;
  let activeReference = toDateStr(currentMonday());

  const usual = () => {
    if (savedUsual !== null) return savedUsual;
    const count = options.readFamilyCount();
    return count > 0 ? count : null;
  };

  const decorateGrocery = (schedule: any) => {
    const week = String(schedule.weekStartDate);
    const state = saved.get(week);
    if (state) schedule.groceryRefresh = state.groceryRefresh;
    const projection = projected.get(week);
    if (projection) schedule.groceryItems = projection.groceryItems;
    groceryRows.decorate(schedule);
  };

  const read = (offset: number, reference: string): any => {
    activeReference = reference;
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

  return {
    options,
    scheduleFor,
    overrides,
    inherited,
    schedules,
    saved,
    projected,
    groceryRows,
    known,
    sourceText,
    sourceTexts,
    getCurrentTexts: () => currentTexts,
    setCurrentTexts: (texts: string[]) => {
      currentTexts = texts;
    },
    getSavedUsual: () => savedUsual,
    setSavedUsual: (value: number | null) => {
      savedUsual = value;
    },
    getSequence: () => sequence,
    bumpSequence: () => {
      sequence++;
    },
    getActiveReference: () => activeReference,
    setActiveReference: (reference: string) => {
      activeReference = reference;
    },
    droppedNotification: options.droppedNotification ?? defaultDroppedNotification,
    usual,
    decorateGrocery,
    read,
    materialize,
    syncHostingDate: (date: string, headcount: number | null) => {
      if (headcount === null) overrides.delete(date);
      else overrides.set(date, headcount);
      sequence++;
    },
    captureSnapshot: () =>
      structuredClone({
        savedUsual,
        sequence,
        overrides: [...overrides],
        inherited: [...inherited],
        saved: [...saved],
        projected: [...projected],
      }),
    restoreSnapshot: (snapshot: ServingsSnapshot) => {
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
  };
}

export type ServingsStore = ReturnType<typeof createServingsStore>;

export interface ServingsRefreshDeps {
  groceryInputVersion: (schedule: any, state: any) => string;
  complete: (state: any, fail?: boolean) => void;
  calendarChanged: (
    dates: string[],
    reference: string,
    refreshNow?: boolean,
    fail?: boolean
  ) => boolean;
  emitWeekUpdated: (schedule: any) => Promise<void>;
}

export function createServingsRouteHandler(store: ServingsStore, refresh: ServingsRefreshDeps) {
  return async (route: Route) => {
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
        const state = store.saved.get(day);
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
      if (!store.options.delayed)
        for (const state of refreshed) refresh.complete(state, store.options.failRefresh);
      return;
    }
    if (method !== 'GET' && method !== 'PUT') return route.fulfill({ status: 405 });
    const reference =
      body?.referenceWeekStartDate ??
      url.searchParams.get('referenceWeekStartDate') ??
      store.getActiveReference();
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(reference) ||
      new Date(reference + 'T00:00:00Z').getUTCDay() !== 1
    )
      return route.fulfill({ status: 400 });
    store.setActiveReference(reference);
    const offset = body?.weekOffset ?? Number(url.searchParams.get('weekOffset') ?? 0);
    const state = store.read(offset, reference);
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
    if ('defaultServings' in body) store.setSavedUsual(body.defaultServings);
    for (const day of body.days) {
      if (day.servings === null) store.overrides.delete(day.date);
      else store.overrides.set(day.date, day.servings);
      store.inherited.set(day.date, store.usual());
    }
    store.bumpSequence();
    const nextRev = store.options.bumpRevision?.();
    for (const schedule of store.schedules.values())
      store.materialize(
        store.scheduleFor(schedule.weekOffset, schedule.calendar.referenceWeekStartDate)
      );
    const result = store.read(offset, reference);
    result.affectedWeekStartDates = [result.weekStartDate];
    result.groceryRefresh = {
      ...result.groceryRefresh,
      status: 'updating',
      version: refresh.groceryInputVersion(store.scheduleFor(offset, reference), result),
      workflowId: randomUUID(),
    };
    store.saved.set(result.weekStartDate, result);
    const affected = new Set([result.weekStartDate]);
    if ('defaultServings' in body) {
      for (const schedule of [...store.schedules.values()]) {
        refresh.calendarChanged([String(schedule.weekStartDate)], reference, false);
        if (store.saved.get(String(schedule.weekStartDate))?.groceryRefresh.status === 'updating')
          affected.add(String(schedule.weekStartDate));
      }
    }
    result.affectedWeekStartDates = [...affected];
    store.scheduleFor(offset, reference).groceryRefresh = result.groceryRefresh;
    await route.fulfill({ json: { data: result } });
    for (const changedWeek of store.saved.keys()) {
      const changedReference =
        store.schedules.get(changedWeek)?.calendar?.referenceWeekStartDate ?? reference;
      const changedOffset = Math.round(
        (Date.parse(changedWeek) - Date.parse(changedReference)) / 604800000
      );
      const schedule = syncSchedulePlans(store.scheduleFor(changedOffset, changedReference));
      if (nextRev !== undefined) schedule.revision = nextRev;
      await refresh.emitWeekUpdated(schedule);
    }
    if (!store.options.delayed)
      for (const week of affected)
        refresh.complete(store.saved.get(week), store.options.failRefresh);
  };
}
