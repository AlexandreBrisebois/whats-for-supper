import type { GroceryExtraDto, GroceryLineItemDto } from '@/lib/api/generated/models';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';
import { DEFAULT_AISLE_ORDER } from '@/lib/grocery/aisleOrder';
import { formatQuantityForUnit } from '@/lib/ingredient-unit-format';

export interface GroceryListProps {
  weekOffset: number;
  items: GroceryLineItemDto[];
  extras?: GroceryExtraDto[];
  onClose?: () => void;
  isEmbedded?: boolean;
}

export type PreserveCheckFocusFn = (control: HTMLButtonElement, keyboard: boolean) => void;

export interface CheckControlInfo {
  element: HTMLButtonElement;
  keyboard: boolean;
}

export type ExtraMutationChange =
  { name: string } | { checked: boolean } | { grocerySection: GrocerySection };

export const AISLE_ICONS: Record<GrocerySection, string> = {
  Produce: '🥬',
  Deli: '🥪',
  Bakery: '🍞',
  Meat: '🍖',
  Seafood: '🐟',
  'Dairy & Eggs': '🥛',
  Frozen: '🧊',
  Pantry: '🥫',
  Beverages: '🧃',
  Grocery: '🛒',
};

export const CATEGORY_BUTTON_CLASS =
  'min-h-12 min-w-12 shrink-0 rounded-full text-icon-affordance hover:text-ink-body hover:bg-charcoal/5 focus-visible:outline-2 focus-visible:outline-garden-ink';

export function categoryCorrectionKey(item: GroceryLineItemDto): string {
  return item.categoryScope === 'food'
    ? `food:${item.foodId ?? item.rowId ?? ''}`
    : (item.normalizedKey ?? '');
}

export function formatQuantityHint(
  quantity: GroceryLineItemDto['quantity'],
  unitText: string | null | undefined
): string | null {
  const formatted = formatQuantityForUnit(quantity, unitText, { unitlessStyle: 'decimal' });
  if (formatted === null) return null;
  return `(${formatted}${unitText?.trim() ? ` ${unitText}` : ''})`;
}

export function matchesOccurrenceIdentity(
  candidate: GroceryExtraDto,
  expected: GroceryExtraDto
): boolean {
  return (
    candidate.id === expected.id &&
    String(candidate.occurrenceWeekStartDate ?? '') ===
      String(expected.occurrenceWeekStartDate ?? '')
  );
}

export function grocerySourceKey(aisle: string, item: GroceryLineItemDto, index: number): string {
  return (
    item.rowId ??
    `${aisle}\u0000${item.normalizedKey ?? ''}\u0000${item.unitText ?? ''}\u0000${index}`
  );
}

export function groupItemsBySection(
  items: GroceryLineItemDto[],
  aisleOrder: readonly GrocerySection[] = DEFAULT_AISLE_ORDER
): Partial<Record<GrocerySection, GroceryLineItemDto[]>> {
  const validSections = new Set<string>(aisleOrder);
  const result: Partial<Record<GrocerySection, GroceryLineItemDto[]>> = {};
  for (const item of items) {
    const section = (item.section ?? 'Grocery') as GrocerySection;
    const bucket = validSections.has(section) ? section : 'Grocery';
    if (!result[bucket]) result[bucket] = [];
    result[bucket]!.push(item);
  }
  return result;
}

export function groupExtrasBySection(
  extras: GroceryExtraDto[],
  aisleOrder: readonly GrocerySection[] = DEFAULT_AISLE_ORDER
): Partial<Record<GrocerySection, GroceryExtraDto[]>> {
  const validSections = new Set<string>(aisleOrder);
  const result: Partial<Record<GrocerySection, GroceryExtraDto[]>> = {};
  for (const extra of extras) {
    const candidate = (extra.grocerySection ?? 'Grocery') as GrocerySection;
    const section = validSections.has(candidate) ? candidate : 'Grocery';
    (result[section] ??= []).push(extra);
  }
  return result;
}
