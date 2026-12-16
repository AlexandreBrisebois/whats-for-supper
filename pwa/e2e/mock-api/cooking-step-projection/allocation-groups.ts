import { isDeepStrictEqual as same } from 'node:util';
import { addScalar, fractionAmount, originalUse, remainingAmount } from './rationals';
import { countCanCarry, valid } from './validation';

export function groupAmounts(recipe: any, binding: any): Map<string, any> | null {
  const proof = binding.payload?.allocationGroup;
  if (
    !proof?.id ||
    proof.exhaustive !== true ||
    !Array.isArray(proof.bindingIds) ||
    !proof.bindingIds.length ||
    new Set(proof.bindingIds).size !== proof.bindingIds.length
  )
    return null;
  const all = (recipe.instructionSections ?? []).flatMap((section: any) =>
    section.steps.flatMap((step: any) => step.bindings.map((use: any) => ({ step, use })))
  );
  const members = all.filter(({ use }: any) => use.payload?.allocationGroup?.id === proof.id);
  if (
    !same(
      members.map(({ use }: any) => use.id),
      proof.bindingIds
    ) ||
    !proof.bindingIds.includes(binding.id)
  )
    return null;
  const row = recipe.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
  if (!row || !fractionAmount(row, { payload: { fraction: { n: '1', d: '1' } } })) return null;
  let fractions: any = { n: '0', d: '1' },
    absolutes: any = { n: '0', d: '1' },
    sum: any = { n: '0', d: '1' };
  const amounts = new Map<string, any>();
  for (let index = 0; index < proof.bindingIds.length; index++) {
    const id = proof.bindingIds[index],
      matches = all.filter(({ use }: any) => use.id === id);
    if (matches.length !== 1) return null;
    const { step, use } = matches[0];
    if (
      ['perItem', 'fixed'].includes(use.role) ||
      !same(use.payload?.allocationGroup, proof) ||
      !valid(recipe, step, use) ||
      use.ingredientLineId !== binding.ingredientLineId ||
      (use.role === 'whole' && members.length !== 1)
    )
      return null;
    if (use.role === 'remainder') {
      if (
        !index ||
        index !== proof.bindingIds.length - 1 ||
        use.payload.allocationGroupId !== proof.id ||
        !same(use.payload.predecessors, proof.bindingIds.slice(0, index))
      )
        return null;
      const amount = remainingAmount(row, fractions, absolutes);
      if (!amount) return null;
      amounts.set(id, amount);
      return amounts;
    }
    const amount = originalUse(row, use);
    if (!amount || (use.role === 'absolute' && !same(use.payload.unit, row.unit))) return null;
    if (use.role === 'fraction') fractions = addScalar(fractions, use.payload.fraction);
    else {
      if (amount.kind !== 'scalar') return null;
      absolutes = addScalar(absolutes, amount.value);
    }
    if (!fractions || !absolutes) return null;
    if (row.amount.kind === 'scalar') {
      sum = addScalar(sum, amount.value);
      if (!sum) return null;
    }
    amounts.set(id, amount);
  }
  return row.amount.kind === 'scalar' && same(sum, row.amount.value) ? amounts : null;
}

export function validGroup(recipe: any, binding: any) {
  return binding.payload?.allocationGroup === undefined
    ? binding.role !== 'remainder' || typeof binding.payload?.shareNumerator === 'number'
    : groupAmounts(recipe, binding) != null;
}

export function carryCookingBindings(before: any, after: any) {
  const captured = structuredClone(after);
  for (const step of captured.instructionSections.flatMap((section: any) => section.steps))
    step.bindings =
      before.instructionSections
        .flatMap((section: any) => section.steps)
        .find((old: any) => old.id === step.id)?.bindings ?? [];
  for (const section of after.instructionSections ?? [])
    for (const step of section.steps) {
      const old = before.instructionSections
        ?.flatMap((section: any) => section.steps)
        .find((item: any) => item.id === step.id);
      const carried = (old?.bindings ?? []).map((binding: any) => {
        const a = before.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
        const b = after.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
        const fractionOk =
          binding.role !== 'fraction' ||
          typeof binding.payload?.shareNumerator === 'number' ||
          fractionAmount(a, binding) != null;
        return old.text === step.text &&
          old.textRevision === step.textRevision &&
          valid(before, old, binding) &&
          fractionOk &&
          validGroup(before, binding) &&
          countCanCarry(before, captured, binding) &&
          a &&
          b &&
          ['description', 'unit', 'scaling', 'package', 'shopping'].every((key) =>
            same(a[key], b[key])
          )
          ? { ...binding, validatedContentRevision: after.contentRevision }
          : binding;
      });
      step.bindings =
        after.contentSchemaVersion >= 3
          ? carried.filter((b: any) => b.validatedContentRevision === after.contentRevision)
          : carried;
    }
}
