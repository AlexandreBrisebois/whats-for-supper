import type { GroceryExtraDto, GroceryLineItemDto } from '@/lib/api/generated/models';

export type RecipeRowConflictResolution =
  'convergent' | 'retry_drift' | 'demand_changed' | 'absent';

export type ExtraCheckConflictResolution = 'convergent' | 'retry_drift' | 'changed' | 'absent';

export type GroceryRowErrorKind = 'save_error' | 'quantity_updated';

function readRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function unwrapQuantity(quantity: unknown): Record<string, unknown> | null {
  const record = readRecord(quantity);
  if (!record) return null;
  const additional = readRecord(record.additionalData);
  return additional ? { ...additional, ...record } : record;
}

function rationalsEqual(a: unknown, b: unknown): boolean {
  const left = readRecord(a);
  const right = readRecord(b);
  if (!left || !right) return left === right;
  const leftN = typeof left.n === 'string' ? left.n : String(left.n ?? '');
  const leftD = typeof left.d === 'string' ? left.d : String(left.d ?? '');
  const rightN = typeof right.n === 'string' ? right.n : String(right.n ?? '');
  const rightD = typeof right.d === 'string' ? right.d : String(right.d ?? '');
  const intPattern = /^-?[0-9]+$/;
  if (
    intPattern.test(leftN) &&
    intPattern.test(leftD) &&
    intPattern.test(rightN) &&
    intPattern.test(rightD)
  ) {
    const ld = BigInt(leftD);
    const rd = BigInt(rightD);
    if (ld !== 0n && rd !== 0n) {
      return BigInt(leftN) * rd === BigInt(rightN) * ld;
    }
  }
  return leftN === rightN && leftD === rightD;
}

function quantitiesEqual(a: unknown, b: unknown): boolean {
  const left = unwrapQuantity(a);
  const right = unwrapQuantity(b);
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  if (left.kind !== right.kind) return false;
  if (left.kind === 'scalar') {
    return rationalsEqual(left.value, right.value);
  }
  if (left.kind === 'range') {
    return rationalsEqual(left.min, right.min) && rationalsEqual(left.max, right.max);
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

function sameRecipeDemand(a: GroceryLineItemDto, b: GroceryLineItemDto): boolean {
  return (
    (a.demandIdentity ?? null) === (b.demandIdentity ?? null) &&
    (a.unitText ?? null) === (b.unitText ?? null) &&
    (a.quantityComplete ?? null) === (b.quantityComplete ?? null) &&
    quantitiesEqual(a.quantity, b.quantity)
  );
}

export function classifyRecipeRowConflict(
  tappedItem: GroceryLineItemDto,
  authoritativeRow: GroceryLineItemDto | undefined,
  authoritativeChecked: boolean | undefined,
  intended: boolean
): RecipeRowConflictResolution {
  if (!authoritativeRow) return 'absent';
  const currentChecked = authoritativeChecked === true;
  if (currentChecked === intended) return 'convergent';
  if (sameRecipeDemand(tappedItem, authoritativeRow)) return 'retry_drift';
  return intended ? 'demand_changed' : 'retry_drift';
}

export function classifyExtraCheckConflict(
  tappedExtra: GroceryExtraDto,
  conflictCurrent: GroceryExtraDto | null | undefined,
  absent: boolean | null | undefined,
  intended: boolean
): ExtraCheckConflictResolution {
  if (absent === true) return 'absent';
  if (!conflictCurrent) return 'changed';
  if (
    conflictCurrent.id !== tappedExtra.id ||
    String(conflictCurrent.occurrenceWeekStartDate ?? '') !==
      String(tappedExtra.occurrenceWeekStartDate ?? '') ||
    conflictCurrent.readOnly === true
  ) {
    return 'changed';
  }
  const currentChecked = conflictCurrent.checked === true;
  if (currentChecked === intended) return 'convergent';
  const sameContent =
    (tappedExtra.name ?? '') === (conflictCurrent.name ?? '') &&
    (tappedExtra.grocerySection ?? null) === (conflictCurrent.grocerySection ?? null);
  return sameContent ? 'retry_drift' : 'changed';
}
