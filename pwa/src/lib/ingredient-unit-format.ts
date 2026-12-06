import type { GroceryRange, GroceryRational, GroceryScalar } from '@/lib/api/generated/models';

const METRIC_UNITS = new Set([
  'mg',
  'milligram',
  'milligrams',
  'milligramme',
  'milligrammes',
  'g',
  'gram',
  'grams',
  'gramme',
  'grammes',
  'kg',
  'kilogram',
  'kilograms',
  'kilogramme',
  'kilogrammes',
  'ml',
  'milliliter',
  'milliliters',
  'millilitre',
  'millilitres',
  'cl',
  'centiliter',
  'centiliters',
  'centilitre',
  'centilitres',
  'dl',
  'deciliter',
  'deciliters',
  'decilitre',
  'decilitres',
  'l',
  'liter',
  'liters',
  'litre',
  'litres',
]);

const IMPERIAL_CULINARY_UNITS = new Set([
  'cup',
  'cups',
  'tasse',
  'tasses',
  'tsp',
  'tsp.',
  'tsps',
  'teaspoon',
  'teaspoons',
  'c. à thé',
  'c à thé',
  'cuillère à thé',
  'cuillères à thé',
  'cuillerée à thé',
  'cuillerées à thé',
  'tbsp',
  'tbsp.',
  'tbsps',
  'tablespoon',
  'tablespoons',
  'c. à soupe',
  'c à soupe',
  'cuillère à soupe',
  'cuillères à soupe',
  'cuillerée à soupe',
  'cuillerées à soupe',
  'oz',
  'fl oz',
  'lb',
  'lbs',
  'pound',
  'pounds',
  'pt',
  'pint',
  'pints',
  'qt',
  'quart',
  'quarts',
  'gal',
  'gallon',
  'gallons',
]);

function normalizeUnit(unitText?: string | null): string | null {
  if (unitText == null) return null;
  const normalized = unitText.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized.length > 0 ? normalized : null;
}

export function isMetricUnit(unitText?: string | null): boolean {
  const normalized = normalizeUnit(unitText);
  return normalized !== null && METRIC_UNITS.has(normalized);
}

export function isImperialCulinaryUnit(unitText?: string | null): boolean {
  const normalized = normalizeUnit(unitText);
  return normalized !== null && IMPERIAL_CULINARY_UNITS.has(normalized);
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) {
    const r = a % b;
    a = b;
    b = r;
  }
  return a;
}

export function formatDecimalRational(n: bigint, d: bigint): string {
  const scaled = (n * 100n + d / 2n) / d;
  const whole = scaled / 100n;
  const frac = Number(scaled % 100n);
  if (frac === 0) return String(whole);
  const fracText = frac % 10 === 0 ? String(frac / 10) : String(frac).padStart(2, '0');
  return `${whole}.${fracText}`;
}

export function formatMixedRational(n: bigint, d: bigint): string {
  const divisor = gcd(n, d);
  n /= divisor;
  d /= divisor;
  const whole = n / d;
  const rem = n % d;
  if (rem === 0n) return String(whole);
  if (whole === 0n) return `${rem}/${d}`;
  return `${whole} ${rem}/${d}`;
}

export function parseRationalStrings(
  q?: Pick<GroceryRational, 'n' | 'd'> | null
): { n: bigint; d: bigint } | null {
  if (!q?.n || !q?.d) return null;
  if (!/^\d+$/.test(q.n) || !/^\d+$/.test(q.d)) return null;
  const n = BigInt(q.n);
  const d = BigInt(q.d);
  if (d <= 0n) return null;
  return { n, d };
}

type QuantityWireShape = Partial<GroceryScalar & GroceryRange>;

export function formatQuantityForUnit(
  quantity: unknown,
  unitText?: string | null,
  options?: { unitlessStyle?: 'fraction' | 'decimal' }
): string | null {
  if (quantity == null) return null;
  const amount = quantity as QuantityWireShape;
  const useDecimal = isMetricUnit(unitText)
    ? true
    : options?.unitlessStyle === 'decimal'
      ? !isImperialCulinaryUnit(unitText)
      : false;
  const formatScalar = (q?: GroceryRational | null): string | null => {
    const parsed = parseRationalStrings(q);
    if (!parsed) return null;
    return useDecimal
      ? formatDecimalRational(parsed.n, parsed.d)
      : formatMixedRational(parsed.n, parsed.d);
  };
  if (amount.kind === 'range' || (amount.min && amount.max)) {
    const minText = formatScalar(amount.min);
    const maxText = formatScalar(amount.max);
    return minText !== null && maxText !== null ? `${minText}–${maxText}` : null;
  }
  return formatScalar(amount.value);
}
