import { useFamilyStore } from '@/store/familyStore';
import { apiClient, requestAdapter } from '../api-client';
import { demoFetch } from '../demo-session';
import type { CapturePace } from '../settings';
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
  rating?: number,
  processingPace?: CapturePace
): Promise<{ id: string }> {
  const result = await apiClient.api.recipes.captureUrl.post({
    url,
    notes,
    rating,
    ...(processingPace ? { processingPace } : {}),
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
    notes?: string;
    totalTime?: string | null;
    rating?: number;
    isDiscoverable?: boolean | null;
    isVegetarian?: boolean | null;
    cuisineType?: string | null;
    mealTypes?: UpdateRecipeDto_mealTypes[] | null;
    focuses?: UpdateRecipeDto['focuses'];
  }
): Promise<Recipe | void> {
  const result = await apiClient.api.recipes.byId(id as any).patch({
    expectedContentRevision: updates.expectedContentRevision,
    ingredientLines: structuredIngredientLinesForTransport(updates.ingredientLines),
    instructionSections: updates.instructionSections,
    servings: updates.servings,
    name: updates.name,
    description: updates.description,
    notes: updates.notes,
    totalTime: updates.totalTime,
    rating: updates.rating,
    isDiscoverable: updates.isDiscoverable,
    isVegetarian: updates.isVegetarian,
    cuisineType: updates.cuisineType,
    mealTypes: updates.mealTypes,
    focuses: updates.focuses,
  });
  return result?.recipe ? mapToRecipe(result.recipe) : undefined;
}

export async function createPdfRecipe(
  file: File,
  rating: number,
  notes: string,
  memberId: string,
  processingPace?: CapturePace
): Promise<string> {
  const { pdfCaptureForm } = await import('@/lib/pdfCapture');
  const { t } = await import('@/locales');
  const response = await demoFetch(`${requestAdapter.baseUrl}/api/recipes/capture-pdf`, {
    method: 'POST',
    credentials: 'same-origin',
    body: pdfCaptureForm(file, rating, notes, processingPace),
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

export interface CreateManualRecipeInput {
  name: string;
  description?: string | null;
  servings?: number | null;
  totalTime?: string | null;
  cuisineType?: string | null;
  mealTypes?: UpdateRecipeDto_mealTypes[] | null;
  isVegetarian?: boolean | null;
  rating?: number | null;
  notes?: string | null;
  sourceUrl?: string | null;
  ingredients?: string[] | null;
  steps?: string[] | null;
}

export async function createManualRecipe(input: CreateManualRecipeInput): Promise<Recipe> {
  const result = await apiClient.api.recipes.manual.post(input);
  if (!result?.recipe) {
    throw new Error('Failed to create manual recipe');
  }
  return mapToRecipe(result.recipe);
}

export async function uploadUserRecipeHero(
  id: string,
  file: File
): Promise<{ imageUrl: string; heroSource: 'user'; etag: string; updatedAt: string }> {
  const familyMemberId = useFamilyStore.getState().selectedFamilyMemberId;
  const formData = new FormData();
  formData.append('file', file);
  const response = await demoFetch(`${requestAdapter.baseUrl}/api/recipes/${id}/hero`, {
    method: 'PUT',
    body: formData,
    headers: {
      'X-Family-Member-Id': familyMemberId || '',
    },
  });
  if (!response.ok) {
    throw new Error(`Failed to upload dish photo: ${response.statusText}`);
  }
  const payload = (await response.json()) as {
    data?: { imageUrl?: string; heroSource?: 'user'; etag?: string; updatedAt?: string };
  };
  return {
    imageUrl: payload.data?.imageUrl ?? `/api/recipes/${id}/hero`,
    heroSource: 'user',
    etag: payload.data?.etag ?? '',
    updatedAt: payload.data?.updatedAt ?? new Date().toISOString(),
  };
}

export async function aiFillRecipe(
  id: string,
  mode: 'fill_missing' | 'reread_original',
  processingPace?: CapturePace
): Promise<{ queued: boolean; recipeId: string; workflowInstanceId: string | null }> {
  const result = await apiClient.api.recipes.byId(id as any).aiFill.post({
    mode,
    ...(processingPace ? { processingPace } : {}),
  });
  return {
    queued: result?.data?.queued ?? false,
    recipeId: result?.data?.recipeId ? String(result.data.recipeId) : id,
    workflowInstanceId: result?.data?.workflowInstanceId
      ? String(result.data.workflowInstanceId)
      : null,
  };
}
