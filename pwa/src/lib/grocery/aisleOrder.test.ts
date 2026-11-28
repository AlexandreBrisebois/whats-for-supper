import { describe, it, expect } from 'vitest';
import { DEFAULT_AISLE_ORDER, VALID_SECTIONS, normalizeAisleOrder } from './aisleOrder';

describe('aisleOrder', () => {
  it('exports all 10 canonical GrocerySection values in VALID_SECTIONS and DEFAULT_AISLE_ORDER', () => {
    expect(VALID_SECTIONS).toHaveLength(10);
    expect(DEFAULT_AISLE_ORDER).toHaveLength(10);
    expect(new Set(DEFAULT_AISLE_ORDER)).toEqual(new Set(VALID_SECTIONS));
  });

  it.each([null, undefined, '', 42, true, {}, { sections: null }, { sections: [] }, []])(
    'falls back to a fresh copy of DEFAULT_AISLE_ORDER for %j',
    (input) => {
      const result = normalizeAisleOrder(input);
      expect(result).toEqual(DEFAULT_AISLE_ORDER);
      expect(result).not.toBe(DEFAULT_AISLE_ORDER);
    }
  );

  it('falls back to DEFAULT_AISLE_ORDER when input contains zero valid sections', () => {
    expect(normalizeAisleOrder(['Unknown', 'Foo'])).toEqual(DEFAULT_AISLE_ORDER);
    expect(normalizeAisleOrder({ sections: ['Unknown', 123, null] })).toEqual(DEFAULT_AISLE_ORDER);
  });

  it('accepts a full custom permutation array', () => {
    const reversed = [...DEFAULT_AISLE_ORDER].reverse();
    expect(normalizeAisleOrder(reversed)).toEqual(reversed);
  });

  it('accepts a { sections: string[] } object payload', () => {
    const custom = [
      'Grocery',
      'Beverages',
      'Pantry',
      'Frozen',
      'Dairy & Eggs',
      'Seafood',
      'Meat',
      'Bakery',
      'Deli',
      'Produce',
    ];
    expect(normalizeAisleOrder({ sections: custom })).toEqual(custom);
  });

  it('filters invalid entries, deduplicates preserving first occurrence, and appends omitted sections in default order', () => {
    const result = normalizeAisleOrder({
      sections: ['Pantry', 'Invalid', 'Produce', 'Pantry', 99, 'Bakery', 'Produce'],
    });

    expect(result).toEqual([
      'Pantry',
      'Produce',
      'Bakery',
      'Deli',
      'Meat',
      'Seafood',
      'Dairy & Eggs',
      'Frozen',
      'Beverages',
      'Grocery',
    ]);
  });

  it('does not expose static AISLE_ORDER or read NEXT_PUBLIC_AISLE_ORDER', async () => {
    const mod = (await import('./aisleOrder')) as Record<string, unknown>;
    expect(mod.AISLE_ORDER).toBeUndefined();
    expect(mod.parseAisleOrder).toBeUndefined();
  });
});
