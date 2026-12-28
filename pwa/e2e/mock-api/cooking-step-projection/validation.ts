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
      'fraction',
      'remainder',
      'mention',
      'omitted_amount',
      'inline_quantity',
      'pantry_dose',
      'dual_tier',
      'equivalence',
    ].includes(binding.role) &&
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
        other.span &&
        span.start < other.span.end &&
        other.span.start < span.end
    )
  );
}
