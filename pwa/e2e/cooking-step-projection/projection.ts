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
      let text = step.text;
      const replacements: any[] = [];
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
            validatedUses++;
          } catch {
            uncertainUses++;
          }
          continue;
        }
        if (binding.role === 'fixed') {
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
          if (binding.role !== 'fraction' || binding.payload.annotationSpan)
            replacements.push({
              ...(binding.role === 'fraction' ? binding.payload.annotationSpan : binding.span),
              replacement:
                binding.role === 'remainder'
                  ? `${binding.span.expectedText} (${replacement})`
                  : replacement,
            });
          validatedUses++;
        } catch {
          uncertainUses++;
        }
      }
      for (const span of replacements.sort((a, b) => b.start - a.start))
        text = text.slice(0, span.start) + span.replacement + text.slice(span.end);
      return { stepId: step.id, textRevision: step.textRevision, originalText: step.text, text };
    }),
  }));
  return { sections, validatedUses, uncertainUses };
}
