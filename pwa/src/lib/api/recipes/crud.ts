import { createUntypedNodeFromDiscriminatorValue } from '@microsoft/kiota-abstractions';
import { JsonParseNode } from '@microsoft/kiota-serialization-json';
import { useFamilyStore } from '@/store/familyStore';
import { apiClient, requestAdapter } from '../api-client';
import { demoFetch } from '../demo-session';
import type { UpdateRecipeDto, UpdateRecipeDto_mealTypes } from '../generated/models/index';
import { structuredIngredientLinesForTransport } from '../structured-edit-wire';
import { mapToRecipe } from './mappers';
import type { Recipe } from './types';

export async function getRecipe(id: string): Promise<Recipe> {
  const result = await apiClient.api.recipes.byId(id as any).get();
  if (!result?.recipe) throw new Error('Recipe not found');
  return mapToRecipe(result.recipe);
}

export async function createRecipe(formData: FormData): Promise<{ id: string }> {
  // Use native fetch for multipart FormData to avoid Kiota serialization issues
  const familyMemberId = useFamilyStore.getState().selectedFamilyMemberId;

  const response = await demoFetch(`${requestAdapter.baseUrl}/api/recipes`, {
    method: 'POST',
    body: formData,
    headers: {
      'X-Family-Member-Id': familyMemberId || '',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to create recipe: ${response.statusText}`);
  }

  const result = await response.json();
  return {
    id: (result?.data as any)?.id || result?.id || '',
  };
}

export async function deleteRecipe(id: string): Promise<void> {
  await apiClient.api.recipes.byId(id as any).delete();
}

export async function captureUrl(
  url: string,
  notes?: string,
  rating?: number
): Promise<{ id: string }> {
  const result = await apiClient.api.recipes.captureUrl.post({
    url,
    notes,
    rating,
  });
  return {
    id: (result?.data as any)?.id || '',
  };
}

export async function updateRecipe(
  id: string,
  updates: {
    expectedContentRevision?: string;
    ingredientLines?: UpdateRecipeDto['ingredientLines'];
    instructionSections?: UpdateRecipeDto['instructionSections'];
    servings?: number;
    name?: string;
    description?: string;
    ingredients?: string[];
    recipeInstructions?: unknown[];
    notes?: string;
    totalTime?: string | null;
    rating?: number;
    isDiscoverable?: boolean | null;
    cuisineType?: string | null;
    mealTypes?: UpdateRecipeDto_mealTypes[] | null;
  }
): Promise<Recipe | void> {
  const result = await apiClient.api.recipes.byId(id as any).patch({
    expectedContentRevision: updates.expectedContentRevision,
    ingredientLines: structuredIngredientLinesForTransport(updates.ingredientLines),
    instructionSections: updates.instructionSections,
    servings: updates.servings,
    name: updates.name,
    description: updates.description,
    ingredients: updates.ingredients,
    recipeInstructions:
      updates.recipeInstructions === undefined
        ? undefined
        : new JsonParseNode(updates.recipeInstructions).getObjectValue(
            createUntypedNodeFromDiscriminatorValue
          ),
    notes: updates.notes,
    totalTime: updates.totalTime,
    rating: updates.rating,
    isDiscoverable: updates.isDiscoverable,
    cuisineType: updates.cuisineType,
    mealTypes: updates.mealTypes,
  });
  return result?.recipe ? mapToRecipe(result.recipe) : undefined;
}

/** Dedicated PDF multipart seam; identity is captured at Save, never re-read after awaiting. */
export async function createPdfRecipe(
  file: File,
  rating: number,
  notes: string,
  memberId: string
): Promise<string> {
  const { pdfCaptureForm } = await import('@/lib/pdfCapture');
  const { t } = await import('@/locales');
  const response = await demoFetch(`${requestAdapter.baseUrl}/api/recipes/capture-pdf`, {
    method: 'POST',
    credentials: 'same-origin',
    body: pdfCaptureForm(file, rating, notes),
    headers: { 'X-Family-Member-Id': memberId },
  });
  if (!response.ok) {
    const key =
      response.status === 413
        ? 'size'
        : response.status === 415 || response.status === 400
          ? 'type'
          : 'uncertain';
    const defaults = {
      size: 'Choose a PDF up to 20 MiB.',
      type: 'Choose a PDF file.',
      uncertain:
        'Couldn’t confirm the upload. Try again; another submission may create a duplicate.',
    };
    throw new Error(t(`capture.pdf.${key}`, defaults[key]));
  }
  const result: { data?: { id?: string } } = await response.json();
  if (
    !result.data?.id ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.data.id)
  )
    throw new Error(
      t(
        'capture.pdf.uncertain',
        'Couldn’t confirm the upload. Try again; another submission may create a duplicate.'
      )
    );
  return result.data.id;
}
