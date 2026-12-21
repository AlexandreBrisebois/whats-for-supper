import { randomUUID } from 'node:crypto';
import {
  type RecipeShareBundleDto,
  RecipeDto_sourceTypeObject,
} from '../../../../src/lib/api/generated/models/index';
import { builders } from '../../../../src/testing/builders';
import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext } from '../../context';

export async function registerRecipeShareRoutes(ctx: MockCommonContext): Promise<void> {
  const { page } = ctx;

  await page.route('**/api/recipes/*/share', async (route) => {
    if (route.request().method() === 'GET') {
      const id =
        route
          .request()
          .url()
          .match(/\/recipes\/([0-9a-f-]+)\/share/)?.[1] ?? MOCK_IDS.RECIPE_LASAGNA;
      const recipe = builders.recipe({ id, ...ctx.recipeUpdates.get(id) });
      const instructions: { name: string | null; itemListElement: { text: string }[] }[] = [];
      let loose: { text: string }[] = [];
      const flush = () => {
        if (!loose.length) return;
        instructions.push({
          name: instructions.length ? 'Additional Steps' : 'Instructions',
          itemListElement: loose,
        });
        loose = [];
      };
      if (recipe.contentSchemaVersion === 2 || recipe.contentSchemaVersion === 3) {
        for (const section of recipe.instructionSections ?? [])
          instructions.push({
            name: section.name ?? null,
            itemListElement: (section.steps ?? []).map((step) => ({ text: step.text ?? '' })),
          });
      } else if (Array.isArray(recipe.recipeInstructions)) {
        for (const value of recipe.recipeInstructions as unknown as (
          | string
          | {
              '@type'?: string;
              name?: string;
              text?: string;
              itemListElement?: { text: string }[];
            }
        )[]) {
          if (typeof value === 'string') loose.push({ text: value });
          else if (value['@type'] === 'HowToSection') {
            flush();
            instructions.push({
              name: value.name ?? null,
              itemListElement: (value.itemListElement ?? []).map((step) => ({ text: step.text })),
            });
          } else if (value.text ?? value.name) loose.push({ text: value.text ?? value.name! });
        }
        flush();
      }
      const bundle = builders.recipeShareBundle({
        ...(ctx.importedShares.has(id)
          ? {
              hero: ctx.importedShares.get(id)!.hero,
              originals: (ctx.importedShares.get(id)!.originals ?? []).slice(0, 5),
            }
          : !recipe.imageUrl || (recipe as { heroSource?: string }).heroSource === 'none'
            ? { hero: null }
            : {}),
        recipe: {
          ...builders.recipeShareBundle().recipe,
          name: recipe.name ?? '',
          description: recipe.description,
          ingredients: recipe.ingredients ?? [],
          instructions,
          sourceUrl: recipe.sourceUrl ?? null,
          cuisineType: recipe.cuisineType ?? null,
          mealTypes: recipe.mealTypes ?? null,
          inLanguage: 'en',
          totalTime: recipe.totalTime ?? null,
          isVegetarian: recipe.isVegetarian ?? false,
          isSynthesized:
            ctx.importedShares.get(id)?.recipe?.isSynthesized ??
            recipe.sourceType === RecipeDto_sourceTypeObject.Synthesized,
          servings: recipe.servings ?? null,
          notes: null,
          rating: null,
        },
      });
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(bundle),
      });
    } else {
      await route.fallback();
    }
  });

  await page.route('**/api/recipes/import-bundle', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as RecipeShareBundleDto;
      const source = body?.recipe;
      let parsedRecipeJson: Record<string, unknown> | null = null;
      if (typeof body?.recipeJson === 'string' && body.recipeJson.trim().length > 0) {
        try {
          const parsed = JSON.parse(body.recipeJson);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            parsedRecipeJson = parsed as Record<string, unknown>;
          }
        } catch {
          parsedRecipeJson = null;
        }
      }
      const forbiddenKeys = ['languageCode', 'sourceName', 'suggestedPairing', 'notes'];
      const hasValidRecipeJson =
        parsedRecipeJson !== null &&
        parsedRecipeJson['@context'] === 'https://schema.org/' &&
        parsedRecipeJson['@type'] === 'Recipe' &&
        !forbiddenKeys.some((key) => key in parsedRecipeJson!);
      if (
        body?.version !== '2.0' ||
        body.info?.bundleSource !== 'wfs-share' ||
        !hasValidRecipeJson ||
        !source?.name?.trim() ||
        !Array.isArray(source.ingredients) ||
        !source.ingredients.length ||
        !Array.isArray(source.instructions) ||
        !source.instructions.length ||
        !Array.isArray(body.originals) ||
        body.originals.length > 5 ||
        (source.servings != null &&
          (!Number.isInteger(source.servings) ||
            source.servings < 1 ||
            source.servings > 2147483647))
      )
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Malformed or unsupported shared recipe bundle.' },
        });
      let id = body.info.recipeId ?? randomUUID();
      while (ctx.recipeUpdates.has(id) || ctx.browseRecipes.some((recipe) => recipe.id === id))
        id = randomUUID();
      const imported = builders.recipe({
        id,
        name: source.name,
        description: source.description ?? null,
        notes: source.notes ?? null,
        rating: source.rating ?? 0,
        ingredients: [...source.ingredients],
        servings: source.servings ?? null,
        contentSchemaVersion: 3,
        contentRevision: randomUUID(),
        isVegetarian: source.isVegetarian ?? false,
        ingredientLines: source.ingredients.map((text) => ({
          id: randomUUID(),
          description: text,
          amount: null,
          amountText: null,
          unit: null,
          scaling: 'proportional',
          package: null,
          shopping: { name: text, foodId: null, mappingRevision: null },
          provenance: {
            origin: 'legacy_unknown',
            sourceRef: null,
            protectedFields: [
              'description',
              'amount',
              'amountText',
              'unit',
              'scaling',
              'package',
              'shopping',
            ],
          },
        })),
        instructionSections: source.instructions.map((section) => ({
          id: randomUUID(),
          name: section.name ?? null,
          steps: (section.itemListElement ?? []).map((step) => ({
            id: randomUUID(),
            text: step.text ?? '',
            textRevision: randomUUID(),
            bindings: [],
          })),
        })),
        recipeInstructions: structuredClone(source.instructions) as any,
        sourceUrl: source.sourceUrl ?? null,
        sourceType: source.sourceUrl
          ? RecipeDto_sourceTypeObject.Url
          : body.originals.length
            ? RecipeDto_sourceTypeObject.Photos
            : RecipeDto_sourceTypeObject.Synthesized,
        canReimport: Boolean(source.sourceUrl || body.originals.length),
        imageUrl: body.hero ? '/api/recipes/' + id + '/hero' : null,
        heroSource: (body.hero ? 'user' : 'none') as never,
        imageCount: body.originals.length,
        images: body.originals.map((_, index) => index),
        finishedDishIndex: -1,
        cuisineType: source.cuisineType ?? null,
        mealTypes:
          source.mealTypes && source.mealTypes.length > 0
            ? source.mealTypes
            : (() => {
                const legacy = source.category?.trim();
                if (!legacy) return null;
                const normalized = legacy.toLowerCase() === 'dinner' ? 'Supper' : legacy;
                return [normalized as any];
              })(),
        totalTime:
          source.totalTimeMinutes != null && source.totalTimeMinutes > 0
            ? 'PT' + source.totalTimeMinutes + 'M'
            : null,
        isDiscoverable: false,
        isReady: true,
      });
      ctx.recipeUpdates.set(id, imported);
      ctx.importedShares.set(id, structuredClone(body));
      await ctx.fulfill(route, {
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          data: imported,
        }),
      });
    } else {
      await route.fallback();
    }
  });
}
