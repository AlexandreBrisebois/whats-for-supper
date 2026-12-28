import { builders, MOCK_IDS } from './mock-api';

export function cookingStepRecipe() {
  return builders.recipe({
    id: MOCK_IDS.RECIPE_LASAGNA,
    name: 'Bound pasta',
    contentSchemaVersion: 3,
    contentRevision: 'bound-original',
    servings: 4,
    ingredients: ['200 g pasta'],
    ingredientLines: [
      {
        id: MOCK_IDS.RECIPE_CHICKEN,
        description: 'pasta',
        amount: { kind: 'scalar', value: { n: '200', d: '1' } },
        amountText: '200',
        unit: { text: 'g', definitionId: null },
        scaling: 'proportional',
        package: null,
        shopping: { name: 'pasta', foodId: null, mappingRevision: null },
        provenance: { origin: 'human', sourceRef: null, protectedFields: [] },
      },
    ],
    instructionSections: [
      {
        id: MOCK_IDS.RECIPE_CARBONARA,
        name: null,
        steps: [
          {
            id: MOCK_IDS.RECIPE_SPAGHETTI,
            text: 'Add 200 g pasta; cook 20 minutes at 180 °C.',
            textRevision: 'step-original',
            bindings: [
              {
                id: MOCK_IDS.RECIPE_TACOS,
                ingredientLineId: MOCK_IDS.RECIPE_CHICKEN,
                stepId: MOCK_IDS.RECIPE_SPAGHETTI,
                validatedContentRevision: 'bound-original',
                validatedTextRevision: 'step-original',
                span: { start: 4, end: 9, expectedText: '200 g' },
                role: 'inline_quantity',
                payload: { numerator: 200, denominator: 1, proseUnit: 'g' },
                status: 'validated',
              },
            ],
          },
        ],
      },
    ],
    recipeInstructions: [
      { name: null, itemListElement: [{ text: 'Add 200 g pasta; cook 20 minutes at 180 °C.' }] },
    ],
  } as any);
}
