import {
  formatDecimalRational,
  formatMixedRational,
  isMetricUnit,
} from '../../../src/lib/ingredient-unit-format';
import { correlateIngredientSteps } from './projection';

export function amountText(amount: any, numerator: number, denominator: number) {
  const scalar = (q: any) => {
    let n = BigInt(q.n) * BigInt(numerator),
      d = BigInt(q.d) * BigInt(denominator);
    let a = n,
      b = d;
    while (b) {
      const next = a % b;
      a = b;
      b = next;
    }
    n /= a;
    d /= a;
    if (n.toString().length > 38 || d.toString().length > 38) throw new Error('Unresolved amount');
    return d === 1n ? String(n) : `${n}/${d}`;
  };
  return amount.kind === 'scalar'
    ? scalar(amount.value)
    : `${scalar(amount.min)}–${scalar(amount.max)}`;
}

function mixedRationalText(n: bigint, d: bigint) {
  const whole = n / d;
  const rem = n % d;
  if (rem === 0n) return String(whole);
  if (whole === 0n) return `${rem}/${d}`;
  return `${whole} ${rem}/${d}`;
}

export function unitAwareAmountText(
  amount: any,
  numerator: number,
  denominator: number,
  unitText?: string | null
) {
  const useDecimal = isMetricUnit(unitText);
  const scalar = (q: any) => {
    let n = BigInt(q.n) * BigInt(numerator),
      d = BigInt(q.d) * BigInt(denominator);
    let a = n,
      b = d;
    while (b) {
      const next = a % b;
      a = b;
      b = next;
    }
    n /= a;
    d /= a;
    if (n.toString().length > 38 || d.toString().length > 38) throw new Error('Unresolved amount');
    return useDecimal ? formatDecimalRational(n, d) : formatMixedRational(n, d);
  };
  return amount.kind === 'scalar'
    ? scalar(amount.value)
    : `${scalar(amount.min)}–${scalar(amount.max)}`;
}

export function annotationAmountText(text: string, unitText?: string | null) {
  if (!/^\d+\/\d+$/.test(text)) return text;
  const [nText, dText] = text.split('/');
  if (!nText || !dText) return text;
  const n = BigInt(nText);
  const d = BigInt(dText);
  let remainder = n % d,
    digits = '';
  while (remainder !== 0n && digits.length < 256) {
    remainder *= 10n;
    digits += String(remainder / d);
    remainder %= d;
  }
  if (remainder === 0n) return `${n / d}.${digits}`;
  return isMetricUnit(unitText) ? formatDecimalRational(n, d) : mixedRationalText(n, d);
}

export function declaredPackageSuffix(pack: any) {
  if (!pack) return '';
  const capacity = isMetricUnit(pack.capacity?.unit?.text)
    ? unitAwareAmountText(pack.capacity.amount, 1, 1, pack.capacity?.unit?.text)
    : amountText(pack.capacity.amount, 1, 1);
  return ` (${capacity} ${pack.capacity.unit.text} / ${pack.countUnit.text}; ${pack.basis})`;
}

export function structuredIngredientText(row: any, count?: string | null) {
  return (
    [
      count === undefined
        ? (row.amountText ??
          (row.amount ? unitAwareAmountText(row.amount, 1, 1, row.unit?.text) : null))
        : count,
      row.unit?.text,
      row.description,
    ]
      .filter((value) => value != null)
      .join(' ') + (row.description ? declaredPackageSuffix(row.package) : '')
  );
}

export function packageProjectedQuantity(row: any, target: number | null, basis: number | null) {
  if (!row.amount || (target != null && row.scaling !== 'fixed' && !(basis! > 0))) return null;
  try {
    const text = amountText(
      row.amount,
      target == null || row.scaling === 'fixed' ? 1 : target,
      target == null || row.scaling === 'fixed' ? 1 : basis!
    );
    const rational = (value: string) => {
      const [n, d = '1'] = value.split('/');
      return { n, d };
    };
    const range = text.split('–');
    const [minText, maxText] = range;
    return range.length === 1 || minText === undefined || maxText === undefined
      ? { kind: 'scalar', value: rational(text) }
      : { kind: 'range', min: rational(minText), max: rational(maxText) };
  } catch {
    return null;
  }
}

export function structuredIngredientLines(
  recipe: any,
  target: number | null
): Array<{
  ingredientLineId: string | null;
  stepNumbers: number[];
  originalText: string;
  displayText?: string | null;
  name: string;
  unitText: string | null;
  quantity: number | null;
  status: string;
  issues: string[];
}> {
  const stepMap = correlateIngredientSteps(recipe);
  return recipe.ingredientLines.map((row: any, index: number) => {
    const exact = packageProjectedQuantity(row, target, recipe.servings);
    const projectionIssues =
      row.amount != null && exact == null
        ? [
            target != null && row.scaling !== 'fixed' && !(recipe.servings > 0)
              ? 'missing_basis'
              : 'unreliable_amount',
          ]
        : [];
    return {
      ingredientLineId: row.id ?? null,
      stepNumbers: stepMap.get(row.id) ?? [],
      originalText: row.package ? structuredIngredientText(row) : recipe.ingredients[index],
      ...(row.package
        ? {
            displayText: exact
              ? structuredIngredientText(row, unitAwareAmountText(exact, 1, 1, row.unit?.text))
              : structuredIngredientText(row),
          }
        : target != null && exact != null
          ? {
              displayText: [
                unitAwareAmountText(exact, 1, 1, row.unit?.text),
                row.unit?.text,
                row.shopping.name,
              ]
                .filter((value) => value != null)
                .join(' '),
            }
          : {}),
      name: row.shopping.name,
      unitText: row.unit?.text ?? null,
      quantity: exact?.kind === 'scalar' ? Number(exact.value!.n) / Number(exact.value!.d) : null,
      status: projectionIssues.length
        ? 'unresolved'
        : row.amount == null
          ? 'unquantified'
          : target == null
            ? 'original'
            : 'scaled',
      issues: projectionIssues,
    };
  });
}
