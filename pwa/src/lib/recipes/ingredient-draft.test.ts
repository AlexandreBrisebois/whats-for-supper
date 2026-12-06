import { describe, expect, it } from 'vitest';
import { ingredientDraft, prepareIngredientDrafts } from './ingredient-draft';
import { parseIngredientAmount } from './ingredient-amount';

describe('exact original amount drafts', () => {
  it.each(['0', '⅓', '1/3', '2 ½', '0,5', '2–3', '9007199254740993'])(
    'retains exact valid notation %s',
    (notation) => {
      const row = { ...ingredientDraft(), description: 'pasta', amount: notation };
      const result = prepareIngredientDrafts([row]);
      expect(result.invalid).toBe(false);
      expect(result.lines[0]?.amountText).toBe(notation);
      expect(result.lines[0]?.amount).toEqual(parseIngredientAmount(notation));
    }
  );
  it.each([
    '-1',
    '1/0',
    '1,000',
    'NaN',
    '1e3',
    '3–2',
    '1-2-3',
    '999999999999999999999999999999999999999',
  ])('rejects invalid %s', (amount) => {
    expect(
      prepareIngredientDrafts([{ ...ingredientDraft(), description: 'pasta', amount }]).invalid
    ).toBe(true);
  });
  it('keeps independently unknown amount/unit and requires a description on a partial row', () => {
    const row = { ...ingredientDraft(), description: 'Fresh basil leaves' };
    expect(prepareIngredientDrafts([row]).lines[0]).toMatchObject({
      amount: null,
      amountText: null,
      unit: null,
    });
    expect(prepareIngredientDrafts([{ ...row, unit: 'tsp' }]).lines[0]).toMatchObject({
      amount: null,
      unit: { text: 'tsp', definitionId: null },
    });
    expect(prepareIngredientDrafts([{ ...row, description: '', amount: '1' }]).invalid).toBe(true);
    expect(prepareIngredientDrafts([ingredientDraft()]).lines).toEqual([]);
  });

  it('formats null amountText using unit-aware fallback while preserving saved amountText verbatim', () => {
    const metric = ingredientDraft({
      id: '10000000-0000-0000-0000-000000000001',
      description: 'flour',
      amount: { kind: 'scalar', value: { n: '500', d: '3' } },
      amountText: null,
      unit: { text: 'g', definitionId: null },
      scaling: 'proportional',
      packageEscaped: null,
      shopping: { name: 'flour', foodId: null, mappingRevision: null },
    });
    expect(metric.amount).toBe('166.67');

    const metricMl = ingredientDraft({
      id: '10000000-0000-0000-0000-000000000002',
      description: 'milk',
      amount: { kind: 'scalar', value: { n: '3', d: '2' } },
      amountText: null,
      unit: { text: 'ml', definitionId: null },
      scaling: 'proportional',
      packageEscaped: null,
      shopping: { name: 'milk', foodId: null, mappingRevision: null },
    });
    expect(metricMl.amount).toBe('1.5');

    const imperial = ingredientDraft({
      id: '10000000-0000-0000-0000-000000000003',
      description: 'flour',
      amount: { kind: 'scalar', value: { n: '3', d: '2' } },
      amountText: null,
      unit: { text: 'cup', definitionId: null },
      scaling: 'proportional',
      packageEscaped: null,
      shopping: { name: 'flour', foodId: null, mappingRevision: null },
    });
    expect(imperial.amount).toBe('1 1/2');

    const preserved = ingredientDraft({
      id: '10000000-0000-0000-0000-000000000004',
      description: 'water',
      amount: { kind: 'scalar', value: { n: '1', d: '2' } },
      amountText: '0.50',
      unit: { text: 'cup', definitionId: null },
      scaling: 'proportional',
      packageEscaped: null,
      shopping: { name: 'water', foodId: null, mappingRevision: null },
    });
    expect(preserved.amount).toBe('0.50');

    const packaged = ingredientDraft({
      id: '10000000-0000-0000-0000-000000000005',
      description: 'olive oil',
      amount: { kind: 'scalar', value: { n: '1', d: '1' } },
      amountText: '1',
      unit: { text: 'bottle', definitionId: null },
      scaling: 'proportional',
      packageEscaped: {
        countUnit: { text: 'bottle', definitionId: null },
        capacity: {
          amount: { kind: 'scalar', value: { n: '3', d: '2' } },
          unit: { text: 'L', definitionId: null },
        },
        basis: 'net',
      },
      shopping: { name: 'olive oil', foodId: null, mappingRevision: null },
    });
    expect(packaged.packageCapacityAmount).toBe('3/2');
  });
});
