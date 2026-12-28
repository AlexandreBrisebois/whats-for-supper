import { isDeepStrictEqual as same } from 'node:util';
import { unitAwareAmountText } from './formatting';
import { valid } from './validation';

function isV3NounAnnotation(binding: any): boolean {
  return (
    binding != null &&
    (binding.role === 'omitted_amount' ||
      ((binding.role === 'fraction' || binding.role === 'remainder') &&
        typeof binding.payload?.shareNumerator === 'number'))
  );
}

export function carryCookingBindings(before: any, after: any) {
  for (const section of after.instructionSections ?? [])
    for (const step of section.steps) {
      const old = before.instructionSections
        ?.flatMap((s: any) => s.steps)
        .find((item: any) => item.id === step.id);
      const carried = (old?.bindings ?? []).map((binding: any) => {
        const a = before.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
        const b = after.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
        if (
          old.text === step.text &&
          old.textRevision === step.textRevision &&
          valid(before, old, binding) &&
          a &&
          b &&
          ['description', 'unit', 'scaling', 'package', 'shopping'].every((key) =>
            same(a[key], b[key])
          )
        ) {
          const updatedPayload =
            binding.role === 'inline_quantity' &&
            a.amount?.kind === 'scalar' &&
            b.amount?.kind === 'scalar' &&
            String(binding.payload?.numerator) === String(a.amount.value.n) &&
            String(binding.payload?.denominator) === String(a.amount.value.d)
              ? {
                  ...binding.payload,
                  numerator: Number(b.amount.value.n),
                  denominator: Number(b.amount.value.d),
                }
              : binding.payload;
          return {
            ...binding,
            payload: updatedPayload,
            validatedContentRevision: after.contentRevision,
          };
        }
        return binding;
      });
      step.bindings = carried.filter(
        (b: any) => b.validatedContentRevision === after.contentRevision
      );
    }
}

export function correlateIngredientSteps(recipe: any): Map<string, number[]> {
  const stepsByLine = new Map<string, Set<number>>();
  let stepNumber = 0;

  for (const section of recipe.instructionSections ?? []) {
    for (const step of section.steps ?? []) {
      if (typeof step.text !== 'string' || !step.text.trim()) continue;
      stepNumber++;
      for (const binding of step.bindings ?? []) {
        if (!valid(recipe, step, binding)) continue;
        const existing = stepsByLine.get(binding.ingredientLineId) ?? new Set<number>();
        existing.add(stepNumber);
        stepsByLine.set(binding.ingredientLineId, existing);
      }
    }
  }

  const result = new Map<string, number[]>();
  for (const line of recipe.ingredientLines ?? []) {
    const steps = stepsByLine.get(line.id);
    if (steps && steps.size > 0)
      result.set(
        line.id,
        [...steps].sort((a, b) => a - b)
      );
    else result.set(line.id, []);
  }
  return result;
}

export function cookingProjection(recipe: any, target: number | null) {
  if (recipe.contentSchemaVersion !== 3) return null;
  let validatedUses = 0,
    uncertainUses = 0;
  const sections = (recipe.instructionSections ?? []).map((section: any) => ({
    sectionId: section.id,
    name: section.name,
    steps: section.steps.map((step: any) => {
      const outcomes: {
        origStart: number;
        origEnd: number;
        replacement: string | null;
        kind: 'scaled' | 'unscaled';
        highlightOffset: number;
        highlightLength: number;
      }[] = [];
      const nounAnnotations: {
        binding: any;
        supplyName: string;
        renderedDose: string;
        kind: 'scaled' | 'unscaled';
        collides: boolean;
      }[] = [];
      for (const binding of step.bindings ?? []) {
        if (isV3NounAnnotation(binding)) {
          if (!valid(recipe, step, binding)) {
            uncertainUses++;
            continue;
          }
          const row = recipe.ingredientLines.find((r: any) => r.id === binding.ingredientLineId);
          if (
            !row?.amount ||
            (target != null && row.scaling !== 'fixed' && !(recipe.servings > 0))
          ) {
            uncertainUses++;
            continue;
          }
          try {
            const sn = Number(binding.payload?.shareNumerator ?? 1);
            const sd = Number(binding.payload?.shareDenominator ?? 1);
            const fixed = target == null || row.scaling === 'fixed';
            const num = sn * (fixed ? 1 : target!);
            const den = sd * (fixed ? 1 : recipe.servings);
            const dose = unitAwareAmountText(row.amount, num, den, row.unit?.text);
            const renderedDose = row.unit?.text ? `${dose} ${row.unit.text}` : dose;
            const isScaled = !fixed && target !== recipe.servings;
            const collides = step.text.slice(binding.span.end).trimStart().startsWith('(');
            nounAnnotations.push({
              binding,
              supplyName: row.shopping?.name ?? row.description ?? '',
              renderedDose,
              kind: isScaled ? 'scaled' : 'unscaled',
              collides,
            });
            validatedUses++;
          } catch {
            uncertainUses++;
          }
          continue;
        }
        if (!valid(recipe, step, binding)) {
          uncertainUses++;
          continue;
        }
        const row = recipe.ingredientLines.find((r: any) => r.id === binding.ingredientLineId);
        if (binding.role === 'mention') {
          outcomes.push({
            origStart: binding.span.start,
            origEnd: binding.span.end,
            replacement: null,
            kind: 'unscaled',
            highlightOffset: 0,
            highlightLength: binding.span.end - binding.span.start,
          });
          validatedUses++;
          continue;
        }
        if (['inline_quantity', 'pantry_dose', 'dual_tier', 'equivalence'].includes(binding.role)) {
          if (target != null && !(recipe.servings > 0)) {
            uncertainUses++;
            continue;
          }
          try {
            const fixed = target == null || row.scaling === 'fixed';
            const isScaled = !fixed && target !== recipe.servings;
            const kind: 'scaled' | 'unscaled' = isScaled ? 'scaled' : 'unscaled';
            if (target == null) {
              outcomes.push({
                origStart: binding.span.start,
                origEnd: binding.span.end,
                replacement: null,
                kind: 'unscaled',
                highlightOffset: 0,
                highlightLength: binding.span.end - binding.span.start,
              });
              validatedUses++;
              continue;
            }
            const n = Number(binding.payload?.numerator ?? 1);
            const d = Number(binding.payload?.denominator ?? 1);
            const proseUnit = binding.payload?.proseUnit ?? row.unit?.text ?? null;
            const scalar = { kind: 'scalar', value: { n: String(n), d: String(d) } };
            const formatted = [
              unitAwareAmountText(
                scalar,
                fixed ? 1 : target,
                fixed ? 1 : recipe.servings,
                proseUnit
              ),
              proseUnit,
            ]
              .filter(Boolean)
              .join(' ');
            const template = binding.payload?.proseTemplate;
            const replacement =
              typeof template === 'string' && template.includes('{qty}')
                ? template.replace('{qty}', formatted)
                : formatted;
            outcomes.push({
              origStart: binding.span.start,
              origEnd: binding.span.end,
              replacement,
              kind,
              highlightOffset: 0,
              highlightLength: replacement.length,
            });
            validatedUses++;
          } catch {
            uncertainUses++;
          }
          continue;
        }
        uncertainUses++;
      }
      let marginalia: string | null = null;
      if (nounAnnotations.length > 0) {
        if (target == null) {
          for (const a of nounAnnotations) {
            outcomes.push({
              origStart: a.binding.span.start,
              origEnd: a.binding.span.end,
              replacement: null,
              kind: 'unscaled',
              highlightOffset: 0,
              highlightLength: a.binding.span.end - a.binding.span.start,
            });
          }
        } else if (nounAnnotations.length >= 4 || nounAnnotations.some((a) => a.collides)) {
          marginalia =
            '↳ ' +
            nounAnnotations
              .map((a) => `${a.supplyName.toLowerCase()}: ${a.renderedDose}`)
              .join(' · ');
          for (const a of nounAnnotations) {
            outcomes.push({
              origStart: a.binding.span.start,
              origEnd: a.binding.span.end,
              replacement: null,
              kind: 'unscaled',
              highlightOffset: 0,
              highlightLength: a.binding.span.end - a.binding.span.start,
            });
          }
        } else {
          for (const a of nounAnnotations) {
            const fullReplacement = `${a.binding.span.expectedText} (${a.renderedDose})`;
            outcomes.push({
              origStart: a.binding.span.start,
              origEnd: a.binding.span.end,
              replacement: fullReplacement,
              kind: a.kind,
              highlightOffset: a.binding.span.expectedText.length + 1,
              highlightLength: a.renderedDose.length + 2,
            });
          }
        }
      }
      outcomes.sort((a, b) => a.origStart - b.origStart);
      let text = '';
      let cursor = 0;
      let delta = 0;
      const projectedSpans: { start: number; end: number; kind: 'scaled' | 'unscaled' }[] = [];
      const originalSpans: { start: number; end: number }[] = [];
      for (const outcome of outcomes) {
        if (outcome.origStart > cursor) text += step.text.slice(cursor, outcome.origStart);
        const shiftedStart = outcome.origStart + delta;
        const origLen = outcome.origEnd - outcome.origStart;
        if (outcome.replacement !== null) {
          text += outcome.replacement;
          delta += outcome.replacement.length - origLen;
          cursor = outcome.origEnd;
          projectedSpans.push({
            start: shiftedStart + outcome.highlightOffset,
            end: shiftedStart + outcome.highlightOffset + outcome.highlightLength,
            kind: outcome.kind,
          });
        } else {
          text += step.text.slice(outcome.origStart, outcome.origEnd);
          cursor = outcome.origEnd;
          projectedSpans.push({
            start: shiftedStart,
            end: shiftedStart + origLen,
            kind: outcome.kind,
          });
        }
        originalSpans.push({ start: outcome.origStart, end: outcome.origEnd });
      }
      if (cursor < step.text.length) text += step.text.slice(cursor);
      return {
        stepId: step.id,
        textRevision: step.textRevision,
        originalText: step.text,
        text,
        projectedSpans,
        originalSpans,
        marginalia,
      };
    }),
  }));
  return { sections, validatedUses, uncertainUses };
}
