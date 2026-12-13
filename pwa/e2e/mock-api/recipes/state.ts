import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import { REALISTIC_RECIPES } from '../../../src/testing/realistic-recipes';
import type { MockCommonContext } from '../context';
import type {
  RecipeDto,
  RecipeImportIssueDto,
  RecipeShareBundleDto,
} from '../../../src/lib/api/generated/models/index';

export interface MockRecipeState {
  browseRecipes: RecipeDto[];
  searchContinuations: Map<
    string,
    { fingerprint: string; ids: string[]; filters: any; searchMode: string }
  >;
  searchSequence: number;
  recipeUpdates: Map<string, Partial<RecipeDto>>;
  importedShares: Map<string, RecipeShareBundleDto>;
  activeImportIssue: RecipeImportIssueDto | null;
  activeImportId: string | null;
  importStatusReads: number;
  isKnownRecipe: (recipeId: string) => boolean;
}

export function createRecipeState(ctx: MockCommonContext): MockRecipeState {
  const browseRecipes = [
    builders.recipe({
      id: MOCK_IDS.RECIPE_LASAGNA,
      isReady: true,
      isDiscoverable: true,
      mealTypes: ['Supper'],
    }),
    builders.recipe({
      id: MOCK_IDS.RECIPE_CARBONARA,
      isReady: true,
      isDiscoverable: false,
      mealTypes: ['Supper'],
    }),
    builders.recipe({
      id: MOCK_IDS.RECIPE_CHICKEN,
      isReady: true,
      isDiscoverable: true,
      mealTypes: ['Supper'],
    }),
  ];

  const searchContinuations = new Map<
    string,
    { fingerprint: string; ids: string[]; filters: any; searchMode: string }
  >();

  const recipeUpdates = new Map<string, Partial<RecipeDto>>();
  const importedShares = new Map<string, RecipeShareBundleDto>();

  const knownMockRecipeIds = new Set<string>(
    Object.entries(MOCK_IDS)
      .filter(([key]) => key.startsWith('RECIPE_'))
      .map(([, value]) => value)
  );

  if (ctx.recoveryOptions.structuredEditor?.id) {
    recipeUpdates.set(
      String(ctx.recoveryOptions.structuredEditor.id),
      structuredClone(ctx.recoveryOptions.structuredEditor)
    );
  }
  const knownServingRecipe = ctx.recoveryOptions.supperServings?.knownRecipe;
  if (knownServingRecipe) {
    recipeUpdates.set(knownServingRecipe.id, {
      ...recipeUpdates.get(knownServingRecipe.id),
      servings: knownServingRecipe.basis,
      ingredients: knownServingRecipe.source?.ingredients ?? [
        `${knownServingRecipe.quantity} ${knownServingRecipe.unit} ${knownServingRecipe.ingredient}`,
      ],
    });
  }

  return {
    browseRecipes,
    searchContinuations,
    searchSequence: 0,
    recipeUpdates,
    importedShares,

    activeImportIssue: (ctx.recoveryOptions.structuredEditor?.importIssue ??
      null) as RecipeImportIssueDto | null,

    activeImportId: null as string | null,
    importStatusReads: 0,

    isKnownRecipe: (recipeId: string): boolean => {
      const updated = recipeUpdates.get(recipeId);
      if (updated?.deletedAt) return false;
      if (updated) return true;
      if (browseRecipes.some((r) => r.id === recipeId && !r.deletedAt)) return true;
      if (REALISTIC_RECIPES[recipeId]) return true;
      return knownMockRecipeIds.has(recipeId);
    },
  };
}
