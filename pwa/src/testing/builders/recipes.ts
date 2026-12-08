import {
  type RecipeDto,
  type RecipeShareBundleDto,
  RecipeDto_sourceTypeObject,
} from '../../lib/api/generated/models/index';
import { MOCK_IDS } from '../mock-ids';
import { REALISTIC_RECIPES } from '../realistic-recipes';

export const recipeBuilders = {
  recipe: (overrides: Partial<RecipeDto> = {}): RecipeDto => {
    const base =
      overrides.id && REALISTIC_RECIPES[overrides.id]
        ? REALISTIC_RECIPES[overrides.id]
        : {
            id: MOCK_IDS.RECIPE_LASAGNA,
            name: 'Mock Recipe',
            description: 'A delicious mock recipe for testing.',
            imageUrl: 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c',
            totalTime: 'PT30M',
            servings: 4,
            rating: 0,
            isVegetarian: false,
            isDiscoverable: false,
            inCooldown: false,
            lastCookedDate: null,
            sourceType: RecipeDto_sourceTypeObject.Url,
            canReimport: true,
            imageCount: 0,
            finishedDishIndex: -1,
            sourceUrl: 'https://example.com/recipe',
            ingredients: ['Ingredient 1', 'Ingredient 2'],
            recipeInstructions: [
              {
                '@type': 'HowToSection',
                name: 'Instructions',
                itemListElement: [
                  { '@type': 'HowToStep', text: 'Step 1' },
                  { '@type': 'HowToStep', text: 'Step 2' },
                ],
              },
            ] as any,
            isReady: true,
            createdAt: new Date(),
          };
    return {
      servings: null,
      contentSchemaVersion: null,
      contentRevision: null,
      ingredientLines: null,
      instructionSections: null,
      ...base,
      ...overrides,
    };
  },

  recipeShareBundle: (overrides: Partial<RecipeShareBundleDto> = {}): RecipeShareBundleDto => ({
    version: '1.0',
    recipe: {
      name: 'Mock Recipe',
      description: 'A delicious mock recipe for testing.',
      ingredients: ['Ingredient 1', 'Ingredient 2'],
      instructions: [
        {
          name: 'Instructions',
          itemListElement: [{ text: 'Step 1' }, { text: 'Step 2' }],
        },
      ],
      totalTimeMinutes: 30,
      servings: 4,
      sourceUrl: 'https://example.com/recipe',
      sourceName: 'Example Kitchen',
      isSynthesized: false,
      notes: null,
      rating: null,
    },
    info: {
      exportedAtUtc: new Date('2026-05-14T16:00:00Z'),
      bundleSource: 'wfs-share' as any,
      appVersion: '0.1.0',
    },
    hero: {
      mimeType: 'image/jpeg',
      base64: 'ZmFrZS1oZXJv',
    },
    originals: [
      {
        mimeType: 'image/jpeg',
        base64: 'ZmFrZS1vcmlnaW5hbC0x',
      },
    ],
    ...overrides,
  }),
};
