import type { Route } from '@playwright/test';
import { createHash } from 'node:crypto';
import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import { cookingProjection, structuredIngredientLines } from '../cooking-step-projection';
import { dayRecipe } from '../schedule/plans';
import { addDays, type ServingsStore } from './overrides';

export function createProjectionHandlers(store: ServingsStore) {
  const { known, sourceTexts } = store;

  const knownLines = (target: number | null) => {
    const structured = store.options.readRecipe?.(known!.id);
    if (structured?.contentSchemaVersion === 2 || structured?.contentSchemaVersion === 3)
      return structuredIngredientLines(structured, target);
    const supplies =
      known?.source?.supplies ??
      (known ? [{ name: known.ingredient, quantity: known.quantity, unitText: known.unit }] : []);
    const currentTexts = store.getCurrentTexts();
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
        ingredientLineId: null,
        stepNumbers: [],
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

  const recipeSource = (id: string) => store.options.readRecipe?.(id) ?? builders.recipe({ id });

  const basisFor = (id: string) =>
    id === known?.id ? known.basis : (recipeSource(id).servings ?? null);

  const linesFor = (id: string, target: number | null) =>
    recipeSource(id).contentSchemaVersion === 2 || recipeSource(id).contentSchemaVersion === 3
      ? structuredIngredientLines(recipeSource(id), target)
      : id === known?.id
        ? knownLines(target)
        : (recipeSource(id).ingredients ?? []).map((text) => {
            const unquantified =
              /to taste|for frying|au goût|au gout|pour la friture|pour frire/i.test(text);
            return {
              ingredientLineId: null,
              stepNumbers: [],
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

  const preparationContext = (date: string, id: string, referenceArg?: string) => {
    const index = (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const monday = addDays(date, -index);
    const reference =
      referenceArg ??
      store.schedules.get(monday)?.calendar?.referenceWeekStartDate ??
      store.getActiveReference();
    const offset = Math.round((Date.parse(monday) - Date.parse(reference)) / 604800000);
    const occurrence = store
      .scheduleFor(offset, reference)
      .days.find((day: any) => day.date === date);
    const day = store.read(offset, reference).days.find((day: any) => day.date === date);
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
    const monday = addDays(date, -index);
    const reference =
      url.searchParams.get('referenceWeekStartDate') ??
      store.schedules.get(monday)?.calendar?.referenceWeekStartDate ??
      store.getActiveReference();
    const offset = Math.round((Date.parse(monday) - Date.parse(reference)) / 604800000);
    const state = store.read(offset, reference);
    const day = state.days.find((item: any) => item.date === date);
    if (!day) return route.fulfill({ status: 400, json: { message: 'Date unavailable.' } });
    const context = url.searchParams.get('context');
    const occurrence = store
      .scheduleFor(offset, reference)
      .days?.find((item: any) => item.date === date);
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
          ? preparationContext(date, id, reference)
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

  return {
    knownLines,
    recipeSource,
    basisFor,
    linesFor,
    preparationContext,
    ingredientPreview,
    ingredientProjection,
  };
}

export type ProjectionHandlers = ReturnType<typeof createProjectionHandlers>;
