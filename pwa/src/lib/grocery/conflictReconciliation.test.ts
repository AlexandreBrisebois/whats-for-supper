import { DateOnly } from '@microsoft/kiota-abstractions';
import { describe, expect, it } from 'vitest';
import type { GroceryExtraDto, GroceryLineItemDto } from '@/lib/api/generated/models';
import { classifyExtraCheckConflict, classifyRecipeRowConflict } from './conflictReconciliation';

function makeRecipeRow(overrides: Partial<GroceryLineItemDto> = {}): GroceryLineItemDto {
  return {
    rowId: 'row-1',
    rowVersion: 'rv-1',
    demandIdentity: 'food:tomato',
    unitText: 'g',
    quantityComplete: true,
    quantity: { kind: 'scalar', value: { n: '200', d: '1' } },
    ...overrides,
  } as GroceryLineItemDto;
}

function makeExtra(overrides: Partial<GroceryExtraDto> = {}): GroceryExtraDto {
  return {
    id: 'extra-1',
    name: 'Milk',
    checked: false,
    grocerySection: 'Dairy & Eggs',
    version: 1,
    occurrenceWeekStartDate: new DateOnly({ year: 2026, month: 12, day: 7 }),
    ...overrides,
  };
}

describe('classifyRecipeRowConflict', () => {
  it('returns absent when authoritativeRow is missing', () => {
    expect(classifyRecipeRowConflict(makeRecipeRow(), undefined, false, true)).toBe('absent');
  });

  it('returns convergent when authoritativeChecked matches intended even if demand changed', () => {
    const tapped = makeRecipeRow();
    const authoritative = makeRecipeRow({
      rowVersion: 'rv-2',
      quantity: { kind: 'scalar', value: { n: '400', d: '1' } },
    });
    expect(classifyRecipeRowConflict(tapped, authoritative, true, true)).toBe('convergent');
    expect(classifyRecipeRowConflict(tapped, authoritative, false, false)).toBe('convergent');
  });

  it('returns retry_drift when demand is unchanged including equivalent rational quantities', () => {
    const tapped = makeRecipeRow({
      quantity: { kind: 'scalar', value: { n: '1', d: '2' } },
    });
    const authoritative = makeRecipeRow({
      rowVersion: 'rv-2',
      quantity: { additionalData: { kind: 'scalar', value: { n: '2', d: '4' } } } as never,
    });
    expect(classifyRecipeRowConflict(tapped, authoritative, false, true)).toBe('retry_drift');
  });

  it('returns retry_drift for matching range quantities', () => {
    const tapped = makeRecipeRow({
      quantity: {
        kind: 'range',
        min: { n: '1', d: '1' },
        max: { n: '2', d: '1' },
      } as never,
    });
    const authoritative = makeRecipeRow({
      rowVersion: 'rv-2',
      quantity: {
        kind: 'range',
        min: { n: '2', d: '2' },
        max: { n: '4', d: '2' },
      } as never,
    });
    expect(classifyRecipeRowConflict(tapped, authoritative, false, true)).toBe('retry_drift');
  });

  it('returns demand_changed when checking and demand changed, and retry_drift when unchecking', () => {
    const tapped = makeRecipeRow();
    const authoritative = makeRecipeRow({
      rowVersion: 'rv-2',
      quantity: { kind: 'scalar', value: { n: '350', d: '1' } },
    });
    expect(classifyRecipeRowConflict(tapped, authoritative, false, true)).toBe('demand_changed');
    expect(classifyRecipeRowConflict(tapped, authoritative, true, false)).toBe('retry_drift');
  });
});

describe('classifyExtraCheckConflict', () => {
  it('returns absent when absent is true', () => {
    expect(classifyExtraCheckConflict(makeExtra(), null, true, true)).toBe('absent');
  });

  it('returns changed when conflictCurrent is missing, readOnly, or different identity', () => {
    const tapped = makeExtra();
    expect(classifyExtraCheckConflict(tapped, null, false, true)).toBe('changed');
    expect(
      classifyExtraCheckConflict(tapped, makeExtra({ readOnly: true, checked: false }), false, true)
    ).toBe('changed');
    expect(
      classifyExtraCheckConflict(tapped, makeExtra({ id: 'extra-2', checked: false }), false, true)
    ).toBe('changed');
    expect(
      classifyExtraCheckConflict(
        tapped,
        makeExtra({
          occurrenceWeekStartDate: new DateOnly({ year: 2026, month: 12, day: 14 }),
          checked: false,
        }),
        false,
        true
      )
    ).toBe('changed');
  });

  it('returns convergent when conflictCurrent.checked matches intended', () => {
    const tapped = makeExtra();
    const current = makeExtra({ version: 2, name: 'Whole Milk', checked: true });
    expect(classifyExtraCheckConflict(tapped, current, false, true)).toBe('convergent');
  });

  it('returns retry_drift when name and section match and checked differs from intended', () => {
    const tapped = makeExtra();
    const current = makeExtra({ version: 2, checked: false });
    expect(classifyExtraCheckConflict(tapped, current, false, true)).toBe('retry_drift');
  });

  it('returns changed when name or section changed and checked differs from intended', () => {
    const tapped = makeExtra();
    expect(
      classifyExtraCheckConflict(
        tapped,
        makeExtra({ version: 2, name: 'Oat Milk', checked: false }),
        false,
        true
      )
    ).toBe('changed');
    expect(
      classifyExtraCheckConflict(
        tapped,
        makeExtra({ version: 2, grocerySection: 'Beverages', checked: false }),
        false,
        true
      )
    ).toBe('changed');
  });
});
