import { useState, useEffect, useCallback } from 'react';
import { apiClient } from '@/lib/api/api-client';
import type { RecipeDto, RecipeShareBundleDto } from '@/lib/api/generated/models/index';

interface UseDuplicateRecipeCheckOptions {
  urlInput: string;
  describeName: string;
}

export function useDuplicateRecipeCheck({
  urlInput,
  describeName,
}: UseDuplicateRecipeCheckOptions) {
  const [duplicateRecipeId, setDuplicateRecipeId] = useState<string | null>(null);
  const [fileDuplicate, setFileDuplicate] = useState<RecipeDto | null>(null);
  const [urlDuplicate, setUrlDuplicate] = useState<RecipeDto | null>(null);
  const [describeDuplicate, setDescribeDuplicate] = useState<RecipeDto | null>(null);

  useEffect(() => {
    let cancelled = false;
    const trimmed = urlInput.trim();
    const timer = setTimeout(
      async () => {
        if (!trimmed) {
          if (!cancelled) {
            setUrlDuplicate(null);
          }
          return;
        }
        try {
          const res = await apiClient.api.recipes.get({
            queryParameters: { url: trimmed },
          });
          if (!cancelled) {
            setUrlDuplicate(res?.recipes?.[0] || null);
          }
        } catch (err) {
          if (!cancelled) {
            console.error('Error checking duplicate URL:', err);
          }
        }
      },
      trimmed ? 500 : 0
    );

    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [urlInput]);

  useEffect(() => {
    let cancelled = false;
    const trimmed = describeName.trim();
    const timer = setTimeout(
      async () => {
        if (!trimmed) {
          if (!cancelled) {
            setDescribeDuplicate(null);
          }
          return;
        }
        try {
          const res = await apiClient.api.recipes.get({
            queryParameters: { name: trimmed },
          });
          if (!cancelled) {
            setDescribeDuplicate(res?.recipes?.[0] || null);
          }
        } catch (err) {
          if (!cancelled) {
            console.error('Error checking duplicate describe name:', err);
          }
        }
      },
      trimmed ? 500 : 0
    );

    return () => {
      clearTimeout(timer);
      cancelled = true;
    };
  }, [describeName]);

  const checkBundleDuplicate = useCallback(async (parsed: RecipeShareBundleDto) => {
    let duplicateMatch: RecipeDto | null = null;
    if (parsed.info?.recipeId) {
      const res = await apiClient.api.recipes.get({
        queryParameters: { id: parsed.info.recipeId },
      });
      const match = res?.recipes?.[0] || null;
      if (match) duplicateMatch = match;
    }

    if (!duplicateMatch && parsed.recipe?.name) {
      const res = await apiClient.api.recipes.get({
        queryParameters: { name: parsed.recipe.name },
      });
      const match = res?.recipes?.[0] || null;
      if (match) duplicateMatch = match;
    }

    setFileDuplicate(duplicateMatch);
  }, []);

  const clearDuplicates = useCallback(() => {
    setUrlDuplicate(null);
    setDescribeDuplicate(null);
    setFileDuplicate(null);
  }, []);

  return {
    duplicateRecipeId,
    setDuplicateRecipeId,
    fileDuplicate,
    setFileDuplicate,
    urlDuplicate,
    describeDuplicate,
    checkBundleDuplicate,
    clearDuplicates,
  };
}
