import { describe, expect, it } from 'vitest';
import { ingredientProjectionText } from './ingredient-presentation';

describe('server-owned package presentation', () => {
  it('uses the exact server presentation instead of dropping fixed capacity or rounding the count', () => {
    expect(
      ingredientProjectionText({
        originalText: '2 cans tomatoes (400 g / cans; net)',
        displayText: '1/3 cans tomatoes (400 g / cans; net)',
        quantity: 1 / 3,
        unitText: 'cans',
        name: 'tomatoes',
        status: 'scaled',
      } as Parameters<typeof ingredientProjectionText>[0] & { displayText: string })
    ).toBe('1/3 cans tomatoes (400 g / cans; net)');
  });
  it('reduces improper and unreduced fractions to whole or mixed numbers for kitchen measuring', () => {
    expect(
      ingredientProjectionText({
        originalText: '1 cup flour',
        displayText: '4/2 cups flour',
        quantity: 2,
        unitText: 'cups',
        name: 'flour',
        status: 'scaled',
      })
    ).toBe('2 cups flour');
    expect(
      ingredientProjectionText({
        originalText: '1 cup flour',
        displayText: '6/4 cups flour',
        quantity: 1.5,
        unitText: 'cups',
        name: 'flour',
        status: 'scaled',
      })
    ).toBe('1 1/2 cups flour');
    expect(
      ingredientProjectionText({
        originalText: '1 cup flour',
        displayText: '3/2 cups flour',
        quantity: 1.5,
        unitText: 'cups',
        name: 'flour',
        status: 'scaled',
      })
    ).toBe('1 1/2 cups flour');
    expect(
      ingredientProjectionText({
        originalText: '2–3 cloves garlic',
        displayText: '10/3–5 cloves garlic',
        quantity: null,
        unitText: 'cloves',
        name: 'garlic',
        status: 'scaled',
      })
    ).toBe('3 1/3–5 cloves garlic');
    expect(
      ingredientProjectionText({
        originalText: '2 cans tomatoes (400 g / cans; net)',
        displayText: '10/3 cans tomatoes (400 g / cans; net)',
        quantity: 10 / 3,
        unitText: 'cans',
        name: 'tomatoes',
        status: 'scaled',
      })
    ).toBe('3 1/3 cans tomatoes (400 g / cans; net)');
  });
  it('keeps the existing presentation fallback for a line without derived text', () => {
    expect(
      ingredientProjectionText({
        originalText: '200 g pasta',
        quantity: 400,
        unitText: 'g',
        name: 'pasta',
        status: 'scaled',
      })
    ).toBe('400 g pasta');
    expect(
      ingredientProjectionText({ originalText: 'Fresh basil leaves', status: 'unquantified' })
    ).toBe('Fresh basil leaves');
  });

  it('formats metric displayText fractions and quantity fallbacks as decimals up to two places', () => {
    expect(
      ingredientProjectionText({
        originalText: '125 ml milk',
        displayText: '125/2 ml milk',
        quantity: 62.5,
        unitText: 'ml',
        name: 'milk',
        status: 'scaled',
      })
    ).toBe('62.5 ml milk');
    expect(
      ingredientProjectionText({
        originalText: '250 g flour',
        displayText: '500/3 g flour',
        quantity: 500 / 3,
        unitText: 'g',
        name: 'flour',
        status: 'scaled',
      })
    ).toBe('166.67 g flour');
    expect(
      ingredientProjectionText({
        originalText: '10–20 ml oil',
        displayText: '50/3–100/3 ml oil',
        quantity: null,
        unitText: 'ml',
        name: 'oil',
        status: 'scaled',
      })
    ).toBe('16.67–33.33 ml oil');
    expect(
      ingredientProjectionText({
        originalText: '1 L broth',
        displayText: '3/2 L broth',
        quantity: 1.5,
        unitText: 'L',
        name: 'broth',
        status: 'scaled',
      })
    ).toBe('1.5 L broth');
    expect(
      ingredientProjectionText({
        originalText: '250 g flour',
        quantity: 500 / 3,
        unitText: 'g',
        name: 'flour',
        status: 'scaled',
      })
    ).toBe('166.67 g flour');
  });
});
