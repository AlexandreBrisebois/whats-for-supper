import { expect, it } from 'vitest';
import {
  cookingProjection,
  structuredIngredientLines,
} from '../../e2e/mock-api/cooking-step-projection';
import { cookingStepRecipe } from '../../e2e/cooking-step-fixture';
import { ingredientProjectionText } from '../lib/ingredient-presentation';

function fixture() {
  const recipe: any = cookingStepRecipe();
  const template = structuredClone(recipe.ingredientLines[0]);
  recipe.servings = 3;
  recipe.ingredientLines = [
    {
      ...template,
      description: 'saved flour wording',
      amount: { kind: 'scalar', value: { n: '1', d: '3' } },
      amountText: '⅓',
      unit: { text: 'cup', definitionId: null },
      package: null,
      shopping: { name: 'flour', foodId: null, mappingRevision: null },
    },
    {
      ...structuredClone(template),
      id: '10000000-0000-0000-0000-000000000024',
      description: 'garlic',
      amount: { kind: 'range', min: { n: '2', d: '1' }, max: { n: '3', d: '1' } },
      amountText: '2–3',
      unit: { text: 'cloves', definitionId: null },
      package: null,
      shopping: { name: 'garlic', foodId: null, mappingRevision: null },
    },
  ];
  recipe.ingredients = ['⅓ cup saved flour wording', '2–3 cloves garlic'];
  return recipe;
}

it('projects exact non-package fractions and both range endpoints from originals without changing labels or saved wording', () => {
  const recipe = fixture();
  const before = structuredClone(recipe);
  const lines = structuredIngredientLines(recipe, 5);
  expect(lines[0]?.displayText).toBe('5/9 cup flour');
  expect(lines[1]?.displayText).toBe('3 1/3–5 cloves garlic');
  expect(lines[0]?.originalText).toBe('⅓ cup saved flour wording');
  expect(ingredientProjectionText(lines[0] as any)).toBe('5/9 cup flour');
  expect(ingredientProjectionText(lines[1] as any)).toBe('3 1/3–5 cloves garlic');
  expect(structuredIngredientLines(recipe, 3)[0]?.displayText).toBe('1/3 cup flour');
  expect(recipe).toEqual(before);

  const cupRecipe = fixture();
  cupRecipe.servings = 4;
  cupRecipe.ingredientLines[0].amount = { kind: 'scalar', value: { n: '1', d: '1' } };
  cupRecipe.ingredientLines[0].amountText = '1';
  cupRecipe.ingredientLines[0].unit = { text: 'cups', definitionId: null };
  expect(structuredIngredientLines(cupRecipe, 6)[0]?.displayText).toBe('1 1/2 cups flour');
  cupRecipe.servings = 2;
  expect(structuredIngredientLines(cupRecipe, 4)[0]?.displayText).toBe('2 cups flour');
});

it('keeps Original notation and honestly omits derived text for unknown proportional basis', () => {
  const recipe = fixture();
  expect(ingredientProjectionText(structuredIngredientLines(recipe, null)[0] as any)).toBe(
    '⅓ cup saved flour wording'
  );
  recipe.servings = null;
  const line = structuredIngredientLines(recipe, 5)[0];
  if (!line) throw new Error('Expected projected ingredient line');
  expect(line).toMatchObject({ quantity: null, status: 'unresolved', issues: ['missing_basis'] });
  expect(line.displayText ?? null).toBeNull();
  expect(ingredientProjectionText(line as any)).toBe('⅓ cup saved flour wording');
});

it('keeps fixed exact amounts independent of an unknown basis and units independently nullable', () => {
  const recipe = fixture();
  recipe.servings = null;
  recipe.ingredientLines[0].scaling = 'fixed';
  recipe.ingredientLines[0].unit = null;
  const line = structuredIngredientLines(recipe, 5)[0];
  expect(line).toMatchObject({
    displayText: '1/3 flour',
    quantity: 1 / 3,
    unitText: null,
    status: 'scaled',
    issues: [],
  });
});

it('retains exact zero and absent amounts without inventing a quantity', () => {
  const recipe = fixture();
  recipe.ingredientLines[0].amount = { kind: 'scalar', value: { n: '0', d: '1' } };
  expect(structuredIngredientLines(recipe, 5)[0]?.displayText).toBe('0 cup flour');
  recipe.ingredientLines[0].amount = null;
  recipe.ingredients[0] = 'flour to taste';
  const line = structuredIngredientLines(recipe, 5)[0];
  if (!line) throw new Error('Expected projected ingredient line');
  expect(line).toMatchObject({ quantity: null, status: 'unquantified', issues: [] });
  expect(line.displayText ?? null).toBeNull();
  expect(ingredientProjectionText(line as any)).toBe('flour to taste');
});

it('retains readable originals and unreliable status when exact projected operands overflow their bound', () => {
  const recipe = fixture();
  recipe.servings = 1;
  recipe.ingredientLines[0].amount = { kind: 'scalar', value: { n: '9'.repeat(38), d: '1' } };
  const line = structuredIngredientLines(recipe, 8)[0];
  if (!line) throw new Error('Expected projected ingredient line');
  expect(line).toMatchObject({
    quantity: null,
    status: 'unresolved',
    issues: ['unreliable_amount'],
  });
  expect(line.displayText ?? null).toBeNull();
  expect(ingredientProjectionText(line as any)).toBe('⅓ cup saved flour wording');
});

it('formats metric units as decimals and imperial units as mixed fractions across lines, packages, and cooking steps', () => {
  const recipe: any = cookingStepRecipe();
  const template = structuredClone(recipe.ingredientLines[0]);
  const milkId = '10000000-0000-0000-0000-000000000031';
  const flourId = '10000000-0000-0000-0000-000000000032';
  const oilId = '10000000-0000-0000-0000-000000000033';
  const cupId = '10000000-0000-0000-0000-000000000034';
  const packId = '10000000-0000-0000-0000-000000000035';

  recipe.servings = 2;
  recipe.ingredientLines = [
    {
      ...template,
      id: milkId,
      description: 'milk',
      amount: { kind: 'scalar', value: { n: '125', d: '1' } },
      amountText: '125',
      unit: { text: 'ml', definitionId: null },
      package: null,
      shopping: { name: 'milk', foodId: null, mappingRevision: null },
    },
    {
      ...structuredClone(template),
      id: flourId,
      description: 'flour',
      amount: { kind: 'scalar', value: { n: '250', d: '1' } },
      amountText: '250',
      unit: { text: 'g', definitionId: null },
      package: null,
      shopping: { name: 'flour', foodId: null, mappingRevision: null },
    },
    {
      ...structuredClone(template),
      id: oilId,
      description: 'oil',
      amount: { kind: 'range', min: { n: '10', d: '1' }, max: { n: '20', d: '1' } },
      amountText: '10–20',
      unit: { text: 'ml', definitionId: null },
      package: null,
      shopping: { name: 'oil', foodId: null, mappingRevision: null },
    },
    {
      ...structuredClone(template),
      id: cupId,
      description: 'broth',
      amount: { kind: 'scalar', value: { n: '1', d: '1' } },
      amountText: '1',
      unit: { text: 'cup', definitionId: null },
      package: null,
      shopping: { name: 'broth', foodId: null, mappingRevision: null },
    },
    {
      ...structuredClone(template),
      id: packId,
      description: 'olive oil',
      amount: { kind: 'scalar', value: { n: '1', d: '1' } },
      amountText: '1',
      unit: { text: 'bottle', definitionId: null },
      package: {
        countUnit: { text: 'bottle', definitionId: null },
        capacity: {
          amount: { kind: 'scalar', value: { n: '3', d: '2' } },
          unit: { text: 'L', definitionId: null },
        },
        basis: 'net',
      },
      shopping: { name: 'olive oil', foodId: null, mappingRevision: null },
    },
  ];
  recipe.ingredients = [
    '125 ml milk',
    '250 g flour',
    '10–20 ml oil',
    '1 cup broth',
    '1 bottle olive oil (1.5 L / bottle; net)',
  ];

  const lines3 = structuredIngredientLines(recipe, 3);
  expect(lines3[0]?.displayText).toBe('187.5 ml milk');
  expect(lines3[3]?.displayText).toBe('1 1/2 cup broth');
  expect(lines3[4]?.displayText).toBe('1 1/2 bottle olive oil (1.5 L / bottle; net)');

  recipe.servings = 3;
  const lines2 = structuredIngredientLines(recipe, 2);
  expect(lines2[1]?.displayText).toBe('166.67 g flour');
  const lines5 = structuredIngredientLines(recipe, 5);
  expect(lines5[2]?.displayText).toBe('16.67–33.33 ml oil');

  const step1Id = '10000000-0000-0000-0000-000000000041';
  const step2Id = '10000000-0000-0000-0000-000000000042';
  const step3Id = '10000000-0000-0000-0000-000000000043';
  recipe.servings = 2;
  recipe.instructionSections = [
    {
      id: '10000000-0000-0000-0000-000000000040',
      name: 'Prep',
      steps: [
        {
          id: step1Id,
          text: 'Pour 125 ml milk.',
          textRevision: 'rev-1',
          bindings: [
            {
              id: '10000000-0000-0000-0000-000000000051',
              ingredientLineId: milkId,
              stepId: step1Id,
              validatedContentRevision: recipe.contentRevision,
              validatedTextRevision: 'rev-1',
              span: { start: 5, end: 11, expectedText: '125 ml' },
              role: 'whole',
              payload: {},
              status: 'validated',
            },
          ],
        },
        {
          id: step2Id,
          text: 'Add 250 g flour.',
          textRevision: 'rev-2',
          bindings: [
            {
              id: '10000000-0000-0000-0000-000000000052',
              ingredientLineId: flourId,
              stepId: step2Id,
              validatedContentRevision: recipe.contentRevision,
              validatedTextRevision: 'rev-2',
              span: { start: 4, end: 9, expectedText: '250 g' },
              role: 'whole',
              payload: {},
              status: 'validated',
            },
          ],
        },
        {
          id: step3Id,
          text: 'Simmer 1 cup broth.',
          textRevision: 'rev-3',
          bindings: [
            {
              id: '10000000-0000-0000-0000-000000000053',
              ingredientLineId: cupId,
              stepId: step3Id,
              validatedContentRevision: recipe.contentRevision,
              validatedTextRevision: 'rev-3',
              span: { start: 7, end: 12, expectedText: '1 cup' },
              role: 'whole',
              payload: {},
              status: 'validated',
            },
          ],
        },
      ],
    },
  ];

  const steps3 = cookingProjection(recipe, 3);
  expect(steps3?.sections[0]?.steps[0]?.text).toBe('Pour 187.5 ml milk.');
  expect(steps3?.sections[0]?.steps[2]?.text).toBe('Simmer 1 1/2 cup broth.');

  recipe.servings = 3;
  const steps2 = cookingProjection(recipe, 2);
  expect(steps2?.sections[0]?.steps[1]?.text).toBe('Add 166.67 g flour.');
});
