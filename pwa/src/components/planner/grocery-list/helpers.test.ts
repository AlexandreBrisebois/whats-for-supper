import { describe, expect, it } from 'vitest';
import type { GroceryLineItemDto } from '@/lib/api/generated/models';
import { formatQuantityHint } from './helpers';

const scalar = (n: string, d = '1'): GroceryLineItemDto['quantity'] => ({
  kind: 'scalar',
  value: { n, d },
});

const range = (
  minN: string,
  minD: string,
  maxN: string,
  maxD: string
): GroceryLineItemDto['quantity'] => ({
  kind: 'range',
  min: { n: minN, d: minD },
  max: { n: maxN, d: maxD },
});

describe('formatQuantityHint', () => {
  it.each([
    { quantity: scalar('1', '2'), unit: 'cup', expected: '(1/2 cup)' },
    { quantity: scalar('4', '3'), unit: 'cup', expected: '(1 1/3 cup)' },
    { quantity: scalar('3', '2'), unit: 'tbsp', expected: '(1 1/2 tbsp)' },
    { quantity: scalar('3', '4'), unit: 'tsp', expected: '(3/4 tsp)' },
    { quantity: scalar('1', '2'), unit: 'tasse', expected: '(1/2 tasse)' },
    { quantity: scalar('3', '2'), unit: 'c. à soupe', expected: '(1 1/2 c. à soupe)' },
    { quantity: scalar('3', '2'), unit: 'lb', expected: '(1 1/2 lb)' },
    { quantity: scalar('4', '2'), unit: 'cup', expected: '(2 cup)' },
    { quantity: range('1', '2', '3', '2'), unit: 'cup', expected: '(1/2–1 1/2 cup)' },
  ])(
    'formats imperial culinary unit $unit as reduced fraction $expected',
    ({ quantity, unit, expected }) => {
      expect(formatQuantityHint(quantity, unit)).toBe(expected);
    }
  );

  it.each([
    { quantity: scalar('123456', '100000'), unit: 'kg', expected: '(1.23 kg)' },
    { quantity: scalar('500', '3'), unit: 'g', expected: '(166.67 g)' },
    { quantity: scalar('375', '2'), unit: 'ml', expected: '(187.5 ml)' },
    { quantity: scalar('400', '1'), unit: 'g', expected: '(400 g)' },
    { quantity: range('50', '3', '100', '3'), unit: 'ml', expected: '(16.67–33.33 ml)' },
  ])(
    'formats metric unit $unit up to two decimal places $expected',
    ({ quantity, unit, expected }) => {
      expect(formatQuantityHint(quantity, unit)).toBe(expected);
    }
  );

  it.each([
    { quantity: scalar('0'), unit: null, expected: '(0)' },
    { quantity: scalar('1', '2'), unit: null, expected: '(0.5)' },
    { quantity: range('2', '1', '3', '1'), unit: null, expected: '(2–3)' },
    { quantity: scalar('2'), unit: '   ', expected: '(2)' },
  ])('preserves unitless decimal/range formatting $expected', ({ quantity, unit, expected }) => {
    expect(formatQuantityHint(quantity, unit)).toBe(expected);
  });

  it('returns null for missing or invalid rational quantities', () => {
    expect(formatQuantityHint(null, 'cup')).toBeNull();
    expect(formatQuantityHint(scalar('1', '0'), '')).toBeNull();
  });
});
