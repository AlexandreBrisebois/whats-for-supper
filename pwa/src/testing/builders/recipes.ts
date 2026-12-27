import {
  type ImportedRecipeDto,
  type RecipeDto,
  type RecipeShareBundleDto,
  RecipeDto_sourceTypeObject,
} from '../../lib/api/generated/models/index';
import type { CaptureActivityItem } from '../../lib/api/captures';
import { MOCK_IDS } from '../mock-ids';
import { REALISTIC_RECIPES } from '../realistic-recipes';

export function buildMockV3RecipeJson(recipe: ImportedRecipeDto): string {
  const ingredients = recipe.ingredients ?? [];
  const instructions = recipe.instructions ?? [];
  return JSON.stringify({
    '@context': 'https://schema.org/',
    '@type': 'Recipe',
    inLanguage: recipe.inLanguage ?? 'en',
    name: recipe.name ?? 'Mock Recipe',
    description: recipe.description ?? null,
    publisher: recipe.sourceName ? { '@type': 'Organization', name: recipe.sourceName } : null,
    isBasedOn: recipe.sourceUrl ?? null,
    recipeYield:
      recipe.servings != null && recipe.servings > 0 ? `${recipe.servings} portions` : null,
    prepTime: recipe.prepTime ?? null,
    cookTime: recipe.cookTime ?? null,
    totalTime:
      recipe.totalTime ??
      (recipe.totalTimeMinutes != null && recipe.totalTimeMinutes > 0
        ? `PT${recipe.totalTimeMinutes}M`
        : null),
    recipeCuisine: recipe.cuisineType ?? null,
    suitableForDiet: recipe.isVegetarian ? ['https://schema.org/VegetarianDiet'] : [],
    recipeIngredient: ingredients,
    supply: ingredients.map((line, index) => ({
      '@type': 'HowToSupply',
      identifier: `supply-${String(index + 1).padStart(2, '0')}-item`,
      name: line,
      description: line,
    })),
    tool: [],
    recipeInstructions: instructions.map((section, sIdx) => ({
      '@type': 'HowToSection',
      identifier: `section-${String(sIdx + 1).padStart(2, '0')}`,
      position: sIdx + 1,
      name: section.name ?? 'Instructions',
      itemListElement: (section.itemListElement ?? []).map((step, stIdx) => ({
        '@type': 'HowToStep',
        identifier: `step-${String(sIdx + 1).padStart(2, '0')}-${String(stIdx + 1).padStart(2, '0')}`,
        position: stIdx + 1,
        text: step.text ?? '',
        itemListElement: [
          {
            '@type': 'HowToDirection',
            identifier: `dir-${String(sIdx + 1).padStart(2, '0')}-${String(stIdx + 1).padStart(2, '0')}-01`,
            position: 1,
            text: step.text ?? '',
          },
        ],
      })),
    })),
  });
}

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
      focuses: null,
      contentSchemaVersion: null,
      contentRevision: null,
      ingredientLines: null,
      instructionSections: null,
      ...base,
      ...overrides,
    };
  },

  recipeShareBundle: (overrides: Partial<RecipeShareBundleDto> = {}): RecipeShareBundleDto => {
    const { recipe: recipeOverrides, ...restOverrides } = overrides;
    const defaultRecipe: ImportedRecipeDto = {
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
      totalTime: 'PT30M',
      inLanguage: 'en',
      servings: 4,
      sourceUrl: 'https://example.com/recipe',
      sourceName: 'Example Kitchen',
      isSynthesized: false,
      notes: null,
      rating: null,
      ...(recipeOverrides ?? {}),
    };
    return {
      version: '2.0',
      recipe: defaultRecipe,
      recipeJson:
        restOverrides.recipeJson !== undefined
          ? restOverrides.recipeJson
          : buildMockV3RecipeJson(defaultRecipe),
      searchIndex:
        restOverrides.searchIndex !== undefined
          ? restOverrides.searchIndex
          : {
              schemaVersion: 5,
              documentText: defaultRecipe.name ?? 'Mock Recipe',
              searchMetadata: JSON.stringify({ name: defaultRecipe.name ?? 'Mock Recipe' }),
              embeddingModel: 'gemini-embedding-001',
              embeddingVersion: 'v1',
              embeddingStatus: 'ready',
              embeddingFingerprint: 'mock-fingerprint',
              sourceFingerprint: 'mock-fingerprint',
              embedding: [0.1, 0.2, 0.3],
            },
      ingredientCategories: restOverrides.ingredientCategories ?? [],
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
      ...restOverrides,
    };
  },

  captureActivityItem: (overrides: Partial<CaptureActivityItem> = {}): CaptureActivityItem => ({
    id: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
    workflowInstanceId: MOCK_IDS.CAPTURE_BATCH_WORKFLOW_01,
    recipeId: MOCK_IDS.CAPTURE_BATCH_RECIPE_01,
    stage: 'queued_batch',
    batchSubstate: 'collecting',
    canProcessNow: true,
    imageCount: 1,
    title: 'Grandma’s Tourtière',
    sourceWorkflowId: 'recipe-import',
    sourceType: 'photos',
    stepName: null,
    stepLabel: null,
    previewText: null,
    friendlyReason: null,
    retryCount: 0,
    isReady: false,
    isSuspectedDuplicate: false,
    updatedAt: '2026-12-16T10:00:00Z',
    ...overrides,
  }),
};
