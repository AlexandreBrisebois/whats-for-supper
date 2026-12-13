import { isDeepStrictEqual as same } from 'node:util';
import { groupAmounts, validGroup } from './allocation-groups';
import { amountText, annotationAmountText, unitAwareAmountText } from './formatting';
import { originalUse } from './rationals';
import { countProof, perItemValid, valid } from './validation';

export function cookingProjection(recipe: any, target: number | null) {
  if (recipe.contentSchemaVersion !== 2) return null;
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
      for (const binding of step.bindings ?? []) {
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
        if (binding.role === 'fixed') {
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
      };
    }),
  }));
  return { sections, validatedUses, uncertainUses };
}
