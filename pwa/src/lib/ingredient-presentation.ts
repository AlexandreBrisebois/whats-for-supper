import type { IngredientProjectionLine } from '@/lib/api/generated/models';
import { formatDecimalRational, formatMixedRational, isMetricUnit } from './ingredient-unit-format';

function formatLeadingScalarToken(token: string, useDecimal: boolean): string {
  const match = token.match(/^(?:(\d+) )?(\d+)\/(\d+)$/);
  if (!match) return token;
  const [, wholeStr, numStr, denStr] = match;
  if (numStr === undefined || denStr === undefined) return token;
  const whole = wholeStr ? BigInt(wholeStr) : 0n;
  const numerator = BigInt(numStr);
  const denominator = BigInt(denStr);
  if (denominator === 0n) return token;
  const n = whole * denominator + numerator;
  return useDecimal ? formatDecimalRational(n, denominator) : formatMixedRational(n, denominator);
}

function formatLeadingQuantityText(displayText: string, unitText?: string | null): string {
  const useDecimal = isMetricUnit(unitText);
  return displayText.replace(
    /^((?:\d+ )?\d+\/\d+|\d+)(?:–((?:\d+ )?\d+\/\d+|\d+))?(?= |$)/,
    (_, min: string, max?: string) =>
      max !== undefined
        ? `${formatLeadingScalarToken(min, useDecimal)}–${formatLeadingScalarToken(max, useDecimal)}`
        : formatLeadingScalarToken(min, useDecimal)
  );
}

export function ingredientProjectionText(line: IngredientProjectionLine): string {
  if (line.displayText != null) return formatLeadingQuantityText(line.displayText, line.unitText);
  if (line.status === 'scaled' && line.quantity != null) {
    const formatted = new Intl.NumberFormat(undefined, {
      maximumFractionDigits: isMetricUnit(line.unitText) ? 2 : 6,
    }).format(line.quantity);
    return `${formatted} ${line.unitText ? `${line.unitText} ` : ''}${line.name ?? ''}`;
  }
  return line.originalText ?? '';
}
