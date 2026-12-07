import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';
import { useFamilyStore } from '@/store/familyStore';
import { apiClient, requestAdapter } from '../api-client';
import { demoFetch } from '../demo-session';
import type {
  RecipeSearchRequestDto,
  RecipeSearchResponseDto,
  RecipeSearchResultDto,
} from '../generated/models/index';
import { mapSearchResult, readField } from './mappers';
import {
  RecipeSearchRequestError,
  type RecipeSearchResponse,
  type RecipeSearchResult,
} from './types';

export async function searchRecipes(
  request: Pick<
    RecipeSearchRequestDto,
    | 'query'
    | 'limit'
    | 'weekOffset'
    | 'dayIndex'
    | 'similarToRecipeId'
    | 'filters'
    | 'preferences'
    | 'continuationToken'
  >
): Promise<RecipeSearchResponse> {
  const familyMemberId =
    useFamilyStore.getState().selectedFamilyMemberId || getFamilyMemberIdCookie();
  const response = await demoFetch(`${requestAdapter.baseUrl}/api/recipes/search`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(familyMemberId ? { 'X-Family-Member-Id': familyMemberId } : {}),
    },
    body: JSON.stringify(request),
  });

  if (!response.ok) {
    throw new RecipeSearchRequestError(response.status);
  }

  const result = (await response.json()) as
    { data?: RecipeSearchResponseDto } | RecipeSearchResponseDto | null | undefined;
  const data = ((result as { data?: RecipeSearchResponseDto } | null | undefined)?.data ??
    (result as RecipeSearchResponseDto | null | undefined)) as RecipeSearchResponseDto | undefined;

  const results = (readField<RecipeSearchResultDto[]>(data, 'results') || [])
    .map((recipe) => mapSearchResult(recipe))
    .filter((recipe): recipe is RecipeSearchResult => recipe !== null);

  return {
    topPick: mapSearchResult(readField<RecipeSearchResultDto>(data, 'topPick') ?? null),
    results,
    appliedFilters: readField<Record<string, boolean | null>>(data, 'appliedFilters') || {},
    searchMode: readField<string>(data, 'searchMode') || null,
    resultPath: readField<string>(data, 'resultPath') || null,
    nextCursor: readField<string>(data, 'nextCursor') || null,
  };
}

export async function reindexRecipe(
  recipeId: string
): Promise<{ message: string; queued: boolean }> {
  const response = await apiClient.api.recipes.byId(recipeId).reindex.post();
  if (!response?.message) {
    throw new Error('Could not queue recipe reindex.');
  }
  return {
    message: response.message,
    queued: Boolean(response.queued),
  };
}
