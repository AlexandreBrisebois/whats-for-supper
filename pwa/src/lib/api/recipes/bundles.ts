import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { apiClient } from '../api-client';
import { RecipeShareInfoDto_bundleSourceObject } from '../generated/models/index';
import type {
  ImportedRecipeDto,
  ImportedRecipeDto_mealTypes,
  RecipeShareBundleDto,
  RecipeShareInfoDto_bundleSource,
  SharedImageDto,
} from '../generated/models/index';
import { mapToRecipe } from './mappers';
import type { Recipe } from './types';

export async function getRecipeShareBundle(id: string): Promise<RecipeShareBundleDto> {
  const result = await apiClient.api.recipes.byId(id as any).share.get();

  if (!result) {
    throw new Error('Could not export this recipe right now.');
  }

  return result;
}

export async function importRecipeShareBundle(bundle: RecipeShareBundleDto): Promise<Recipe> {
  // An uncertain reply may follow publication; another POST creates another recipe.
  const result = await apiClient.api.recipes.importBundle.post(bundle, {
    options: [new RetryHandlerOptions({ maxRetries: 0 })],
  });
  if (!result?.data) {
    throw new Error('Could not import this recipe right now.');
  }
  return mapToRecipe(result.data);
}

export async function downloadRecipeBundleFile(
  recipeName: string,
  bundle: RecipeShareBundleDto
): Promise<void> {
  const file = createRecipeBundleFile(recipeName, bundle);
  const canNativeShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] });

  if (canNativeShare) {
    try {
      await navigator.share({
        files: [file],
        title: recipeName,
      });
      return;
    } catch (error) {
      const isAbort = error instanceof Error && error.name === 'AbortError';
      if (isAbort) return;
      console.warn('navigator.share failed, falling back to download:', error);
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(objectUrl);
}

export async function parseRecipeBundleFile(file: File): Promise<RecipeShareBundleDto> {
  const rawText = await readFileAsText(file);
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('This recipe file could not be read.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('This recipe file is not valid.');
  }

  const bundle = parsed as Record<string, unknown>;
  const recipe = bundle.recipe as Record<string, unknown> | undefined;
  const info = bundle.info as Record<string, unknown> | undefined;
  const hero = bundle.hero as Record<string, unknown> | null | undefined;
  const originals = Array.isArray(bundle.originals) ? bundle.originals : null;

  if (
    typeof bundle.version !== 'string' ||
    !recipe ||
    typeof recipe.name !== 'string' ||
    !Array.isArray(recipe.ingredients) ||
    !recipe.ingredients.every((item) => typeof item === 'string') ||
    !Array.isArray(recipe.instructions) ||
    typeof recipe.isSynthesized !== 'boolean' ||
    !info ||
    typeof info.exportedAtUtc !== 'string' ||
    Number.isNaN(Date.parse(info.exportedAtUtc)) ||
    info.bundleSource !== 'wfs-share' ||
    !originals ||
    !originals.every(isPortableSharedImage) ||
    (hero !== null && hero !== undefined && hero.base64 !== null && !isPortableSharedImage(hero))
  ) {
    throw new Error('This recipe file is not valid.');
  }

  // Validate structured instructions
  if (
    !Array.isArray(recipe.instructions) ||
    !recipe.instructions.every(
      (section) =>
        typeof section === 'object' &&
        section !== null &&
        Array.isArray(section.itemListElement) &&
        section.itemListElement.every(
          (step: any) => typeof step === 'object' && step !== null && typeof step.text === 'string'
        )
    )
  ) {
    throw new Error('This recipe file is not valid.');
  }

  const structuredInstructions = recipe.instructions.map((section: any) => ({
    '@type': 'HowToSection',
    name: typeof section.name === 'string' ? section.name : null,
    itemListElement: section.itemListElement.map((step: any) => ({
      '@type': 'HowToStep',
      text: step.text,
    })),
  }));

  return {
    version: bundle.version,
    recipe: {
      name: recipe.name,
      description: typeof recipe.description === 'string' ? recipe.description : null,
      ingredients: recipe.ingredients,
      instructions: structuredInstructions,
      notes: typeof recipe.notes === 'string' ? recipe.notes : null,
      rating: typeof recipe.rating === 'number' ? recipe.rating : null,
      totalTimeMinutes:
        typeof recipe.totalTimeMinutes === 'number' ? recipe.totalTimeMinutes : null,
      servings: typeof recipe.servings === 'number' ? recipe.servings : null,
      sourceUrl: typeof recipe.sourceUrl === 'string' ? recipe.sourceUrl : null,
      sourceName: typeof recipe.sourceName === 'string' ? recipe.sourceName : null,
      category: typeof recipe.category === 'string' ? recipe.category : null,
      cuisineType: typeof recipe.cuisineType === 'string' ? recipe.cuisineType : null,
      mealTypes: Array.isArray(recipe.mealTypes)
        ? (recipe.mealTypes.filter(
            (item): item is string => typeof item === 'string'
          ) as ImportedRecipeDto_mealTypes[])
        : null,
      isSynthesized: recipe.isSynthesized,
    } satisfies ImportedRecipeDto,
    info: {
      exportedAtUtc: new Date(info.exportedAtUtc),
      bundleSource:
        RecipeShareInfoDto_bundleSourceObject.WfsShare as RecipeShareInfoDto_bundleSource,
      appVersion: typeof info.appVersion === 'string' ? info.appVersion : null,
      recipeId: typeof info.recipeId === 'string' ? (info.recipeId as any) : null,
    },
    hero: hero ? toSharedImage(hero) : null,
    originals: originals.map((image) => toSharedImage(image as Record<string, unknown>)),
  };
}

export function createRecipeBundleFile(recipeName: string, bundle: RecipeShareBundleDto): File {
  const payload = {
    version: bundle.version ?? '1.0',
    recipe: {
      name: bundle.recipe?.name ?? '',
      description: bundle.recipe?.description ?? null,
      ingredients: bundle.recipe?.ingredients ?? [],
      instructions: bundle.recipe?.instructions ?? [],
      totalTimeMinutes: bundle.recipe?.totalTimeMinutes ?? null,
      servings: bundle.recipe?.servings ?? null,
      sourceUrl: bundle.recipe?.sourceUrl ?? null,
      sourceName: bundle.recipe?.sourceName ?? null,
      cuisineType: bundle.recipe?.cuisineType ?? null,
      mealTypes: bundle.recipe?.mealTypes ?? null,
      notes: bundle.recipe?.notes ?? null,
      rating: bundle.recipe?.rating ?? null,
      isSynthesized: bundle.recipe?.isSynthesized ?? false,
    },
    info: {
      exportedAtUtc: bundle.info?.exportedAtUtc
        ? new Date(bundle.info.exportedAtUtc).toISOString()
        : new Date().toISOString(),
      bundleSource: 'wfs-share',
      appVersion: bundle.info?.appVersion ?? null,
    },
    hero: bundle.hero ? toPortableSharedImage(bundle.hero as SharedImageDto) : null,
    originals: (bundle.originals ?? []).map((image) => toPortableSharedImage(image)),
  };

  return new File([JSON.stringify(payload, null, 2)], `${slugifyRecipeName(recipeName)}.txt`, {
    type: 'text/plain',
  });
}

function toPortableSharedImage(image: SharedImageDto): {
  mimeType: string | null;
  base64: string | null;
} | null {
  if (!image || !image.base64) return null;
  return {
    mimeType: image.mimeType ?? null,
    base64: image.base64 ?? null,
  };
}

function toSharedImage(image: Record<string, unknown>): SharedImageDto {
  return {
    mimeType: image.mimeType as string,
    base64: image.base64 as string,
  };
}

function isPortableSharedImage(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as Record<string, unknown>).mimeType === 'string' &&
    typeof (value as Record<string, unknown>).base64 === 'string'
  );
}

function slugifyRecipeName(recipeName: string | null | undefined): string {
  const name = recipeName || 'recipe';
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

async function readFileAsText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return file.text();
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file.'));
    reader.readAsText(file);
  });
}
