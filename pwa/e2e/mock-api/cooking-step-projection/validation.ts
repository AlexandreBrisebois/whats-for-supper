import { isDeepStrictEqual as same } from 'node:util';
import { fractionAmount, rational } from './rationals';

export function valid(recipe: any, step: any, binding: any) {
  const span = binding?.span;
  const boundary = (n: number) =>
    Number.isInteger(n) &&
    n >= 0 &&
    n <= step.text.length &&
    !(
      n > 0 &&
      n < step.text.length &&
      /[\uD800-\uDBFF]/.test(step.text[n - 1]) &&
      /[\uDC00-\uDFFF]/.test(step.text[n])
    );
  return (
    binding?.status === 'validated' &&
    binding.id &&
    binding.stepId === step.id &&
    binding.validatedContentRevision === recipe.contentRevision &&
    binding.validatedTextRevision === step.textRevision &&
    binding.payload != null &&
    typeof binding.payload === 'object' &&
    !Array.isArray(binding.payload) &&
    [
      'whole',
      'absolute',
      'fraction',
      'remainder',
      'perItem',
      'fixed',
      'mention',
      'omitted_amount',
      'inline_quantity',
      'pantry_dose',
      'dual_tier',
      'equivalence',
    ].includes(binding.role) &&
    (binding.role !== 'fixed' || fixedValid(recipe, binding)) &&
    annotationValid(step, binding) &&
    span &&
    span.end > span.start &&
    boundary(span.start) &&
    boundary(span.end) &&
    step.text.slice(span.start, span.end) === span.expectedText &&
    recipe.ingredientLines?.filter((row: any) => row.id === binding.ingredientLineId).length ===
      1 &&
    step.bindings.filter((use: any) => use.id === binding.id).length === 1 &&
    !step.bindings.some(
      (other: any) =>
        other.id !== binding.id &&
        [other.span, ...(other.role === 'fraction' ? [other.payload?.annotationSpan] : [])].some(
          (otherSpan: any) => otherSpan && span.start < otherSpan.end && otherSpan.start < span.end
        )
    )
  );
}

function annotationValid(step: any, binding: any) {
  if (binding.role !== 'fraction' || !Object.hasOwn(binding.payload, 'annotationSpan')) return true;
  const span = binding.payload.annotationSpan;
  const boundary = (n: number) =>
    Number.isInteger(n) &&
    n >= 0 &&
    n <= step.text.length &&
    !(
      n > 0 &&
      n < step.text.length &&
      /[\uD800-\uDBFF]/.test(step.text[n - 1]) &&
      /[\uDC00-\uDFFF]/.test(step.text[n])
    );
  if (
    !span ||
    span.end <= span.start ||
    !boundary(span.start) ||
    !boundary(span.end) ||
    step.text.slice(span.start, span.end) !== span.expectedText
  )
    return false;
  const overlaps = (other: any) => other && span.start < other.end && other.start < span.end;
  if (!binding.span || overlaps(binding.span)) return false;
  return (
    !step.bindings.some(
      (other: any) =>
        other.id !== binding.id &&
        (overlaps(other.span) ||
          (other.role === 'fraction' && overlaps(other.payload?.annotationSpan)))
    ) &&
    !step.bindings.some(
      (other: any) =>
        other.id !== binding.id &&
        other.role === 'fraction' &&
        other.payload?.annotationSpan &&
        binding.span.start < other.payload.annotationSpan.end &&
        other.payload.annotationSpan.start < binding.span.end
    )
  );
}

function fixedValid(recipe: any, binding: any) {
  const payload = binding.payload;
  const row = recipe.ingredientLines?.find((row: any) => row.id === binding.ingredientLineId);
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(binding.id) &&
    binding.id !== '00000000-0000-0000-0000-000000000000' &&
    recipe.instructionSections
      .flatMap((section: any) => section.steps)
      .flatMap((step: any) => step.bindings)
      .filter((use: any) => use?.id === binding.id).length === 1 &&
    payload?.allocationGroup === undefined &&
    payload?.allocationGroupId === undefined &&
    Object.hasOwn(payload, 'unit') &&
    same(payload.unit, row?.unit) &&
    fractionAmount({ amount: payload.amount }, { payload: { fraction: { n: '1', d: '1' } } }) !=
      null
  );
}

export function countProof(recipe: any, dose: any): { step: any; use: any; row: any } | null {
  if (typeof dose.payload?.countBindingId !== 'string') return null;
  const matches = (recipe.instructionSections ?? []).flatMap((section: any) =>
    section.steps.flatMap((step: any) =>
      step.bindings
        .filter((use: any) => use.id === dose.payload.countBindingId)
        .map((use: any) => ({ step, use }))
    )
  );
  if (matches.length !== 1) return null;
  const { step, use } = matches[0];
  if (
    use.role !== 'whole' ||
    use.ingredientLineId === dose.ingredientLineId ||
    !valid(recipe, step, use) ||
    use.payload.allocationGroup !== undefined
  )
    return null;
  const row = recipe.ingredientLines.find((x: any) => x.id === use.ingredientLineId);
  return row?.scaling === 'proportional' &&
    row.amount?.kind === 'scalar' &&
    rational(row.amount.value)
    ? { step, use, row }
    : null;
}

export function perItemValid(recipe: any, binding: any) {
  const dose = binding.payload?.dose;
  const row = recipe.ingredientLines.find((row: any) => row.id === binding.ingredientLineId);
  return (
    recipe.instructionSections
      .flatMap((section: any) => section.steps)
      .flatMap((step: any) => step.bindings)
      .filter((use: any) => use?.id === binding.id).length === 1 &&
    dose?.amount?.kind === 'scalar' &&
    rational(dose.amount.value) != null &&
    dose.unit != null &&
    same(dose.unit, row?.unit) &&
    countProof(recipe, binding) != null &&
    binding.payload.allocationGroup === undefined
  );
}

export function countCanCarry(before: any, after: any, binding: any) {
  if (binding.role !== 'perItem') return true;
  const proof = countProof(before, binding);
  if (!proof || !perItemValid(before, binding)) return false;
  const step = after.instructionSections
    .flatMap((section: any) => section.steps)
    .find((step: any) => step.id === proof.step.id);
  const row = after.ingredientLines.find((row: any) => row.id === proof.row.id);
  return (
    step &&
    row &&
    step.text === proof.step.text &&
    step.textRevision === proof.step.textRevision &&
    ['description', 'unit', 'scaling', 'package', 'shopping'].every((key) =>
      same(proof.row[key], row[key])
    ) &&
    row.amount?.kind === 'scalar' &&
    rational(row.amount.value) != null &&
    step.bindings.filter((use: any) => same(use, proof.use)).length === 1
  );
}
