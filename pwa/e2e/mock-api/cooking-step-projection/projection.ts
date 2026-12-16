import { isDeepStrictEqual as same } from 'node:util';
import { groupAmounts, validGroup } from './allocation-groups';
import { amountText, annotationAmountText, unitAwareAmountText } from './formatting';
import { originalUse } from './rationals';
import { countProof, perItemValid, valid } from './validation';

function isStructuredSchemaVersion(version: unknown): boolean {
  return version === 2 || version === 3;
}

function isV3NounAnnotation(binding: any): boolean {
  return (
    binding != null &&
    (binding.role === 'omitted_amount' ||
      ((binding.role === 'fraction' || binding.role === 'remainder') &&
        typeof binding.payload?.shareNumerator === 'number'))
  );
}

export function correlateIngredientSteps(recipe: any): Map<string, number[]> {
  const consuming = new Map<string, Set<number>>();
  const mentions = new Map<string, Set<number>>();
  let stepNumber = 0;

  for (const section of recipe.instructionSections ?? []) {
    for (const step of section.steps ?? []) {
      if (typeof step.text !== 'string' || !step.text.trim()) continue;
      stepNumber++;
      for (const binding of step.bindings ?? []) {
        if (!valid(recipe, step, binding)) continue;
        const targetMap = binding.role === 'mention' ? mentions : consuming;
        const existing = targetMap.get(binding.ingredientLineId) ?? new Set<number>();
        existing.add(stepNumber);
        targetMap.set(binding.ingredientLineId, existing);
      }
    }
  }

  const result = new Map<string, number[]>();
  for (const line of recipe.ingredientLines ?? []) {
    const c = consuming.get(line.id);
    const m = mentions.get(line.id);
    if (c && c.size > 0)
      result.set(
        line.id,
        [...c].sort((a, b) => a - b)
      );
    else if (m && m.size > 0)
      result.set(
        line.id,
        [...m].sort((a, b) => a - b)
      );
    else result.set(line.id, []);
  }
  return result;
}

export function cookingProjection(recipe: any, target: number | null) {
  if (!isStructuredSchemaVersion(recipe.contentSchemaVersion)) return null;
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
        if (!valid(recipe, step, binding) || !validGroup(recipe, binding)) {
          uncertainUses++;
          continue;
        }
        const row = recipe.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
        if (binding.role === 'perItem') {
          try {
            if (!perItemValid(recipe, binding) || (target != null && !(recipe.servings > 0)))
              throw new Error('Unresolved count');
            amountText(
              countProof(recipe, binding)!.row.amount,
              target == null ? 1 : target,
              target == null ? 1 : recipe.servings
            );
            outcomes.push({
              origStart: binding.span.start,
              origEnd: binding.span.end,
              replacement: null,
              kind: 'unscaled',
              highlightOffset: 0,
              highlightLength: binding.span.end - binding.span.start,
            });
            validatedUses++;
          } catch {
            uncertainUses++;
          }
          continue;
        }
        if (binding.role === 'fixed' || binding.role === 'mention') {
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
        const amount =
          binding.role === 'remainder'
            ? groupAmounts(recipe, binding)?.get(binding.id)
            : originalUse(row, binding);
        if (
          !amount ||
          (binding.role === 'absolute' && !same(binding.payload.unit, row.unit)) ||
          (target != null && row.scaling !== 'fixed' && !(recipe.servings > 0))
        ) {
          uncertainUses++;
          continue;
        }
        try {
          const fixed = target == null || row.scaling === 'fixed';
          const isScaled = !fixed && target !== recipe.servings;
          const kind: 'scaled' | 'unscaled' = isScaled ? 'scaled' : 'unscaled';
          const replacement = [
            binding.role === 'fraction' && binding.payload.annotationSpan
              ? annotationAmountText(
                  amountText(amount, fixed ? 1 : target!, fixed ? 1 : recipe.servings),
                  row.unit?.text
                )
              : unitAwareAmountText(
                  amount,
                  fixed ? 1 : target!,
                  fixed ? 1 : recipe.servings,
                  row.unit?.text
                ),
            row.unit?.text,
          ]
            .filter(Boolean)
            .join(' ');
          if (binding.role === 'fraction' && !binding.payload.annotationSpan) {
            outcomes.push({
              origStart: binding.span.start,
              origEnd: binding.span.end,
              replacement: null,
              kind: 'unscaled',
              highlightOffset: 0,
              highlightLength: binding.span.end - binding.span.start,
            });
          } else if (binding.role === 'fraction' && binding.payload.annotationSpan) {
            outcomes.push({
              origStart: binding.payload.annotationSpan.start,
              origEnd: binding.payload.annotationSpan.end,
              replacement,
              kind,
              highlightOffset: 0,
              highlightLength: replacement.length,
            });
          } else if (binding.role === 'remainder') {
            const fullReplacement = `${binding.span.expectedText} (${replacement})`;
            outcomes.push({
              origStart: binding.span.start,
              origEnd: binding.span.end,
              replacement: fullReplacement,
              kind,
              highlightOffset: binding.span.expectedText.length + 1,
              highlightLength: replacement.length + 2,
            });
          } else {
            outcomes.push({
              origStart: binding.span.start,
              origEnd: binding.span.end,
              replacement,
              kind,
              highlightOffset: 0,
              highlightLength: replacement.length,
            });
          }
          validatedUses++;
        } catch {
          uncertainUses++;
        }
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
