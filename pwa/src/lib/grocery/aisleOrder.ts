import type { GrocerySection } from './aisleMapper';

export const VALID_SECTIONS: readonly GrocerySection[] = [
  'Produce',
  'Meat',
  'Seafood',
  'Dairy & Eggs',
  'Frozen',
  'Bakery',
  'Pantry',
  'Beverages',
  'Deli',
  'Grocery',
];

export const DEFAULT_AISLE_ORDER: GrocerySection[] = [
  'Produce',
  'Deli',
  'Bakery',
  'Meat',
  'Seafood',
  'Dairy & Eggs',
  'Frozen',
  'Pantry',
  'Beverages',
  'Grocery',
];

function isValidSection(value: string): value is GrocerySection {
  return (VALID_SECTIONS as readonly string[]).includes(value);
}

export function normalizeAisleOrder(input: unknown): GrocerySection[] {
  let rawEntries: unknown[] | null = null;

  if (Array.isArray(input)) {
    rawEntries = input;
  } else if (
    input !== null &&
    typeof input === 'object' &&
    'sections' in input &&
    Array.isArray((input as { sections?: unknown }).sections)
  ) {
    rawEntries = (input as { sections: unknown[] }).sections;
  }

  if (!rawEntries || rawEntries.length === 0) {
    return [...DEFAULT_AISLE_ORDER];
  }

  const seen = new Set<GrocerySection>();
  const normalized: GrocerySection[] = [];

  for (const entry of rawEntries) {
    if (typeof entry === 'string' && isValidSection(entry) && !seen.has(entry)) {
      seen.add(entry);
      normalized.push(entry);
    }
  }

  if (normalized.length === 0) {
    return [...DEFAULT_AISLE_ORDER];
  }

  for (const canonical of DEFAULT_AISLE_ORDER) {
    if (!seen.has(canonical)) {
      seen.add(canonical);
      normalized.push(canonical);
    }
  }

  return normalized;
}
