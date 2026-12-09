'use client';

import React, { useCallback, useRef, useState } from 'react';
import { searchRecipes, type RecipeSearchResponse } from '@/lib/api/recipes';
import type { BrowseViewMode } from './recipesSearchHelpers';

interface UseRecipesSearchPaginationParams {
  searchActive: boolean;
  searchLoading: boolean;
  searchData: RecipeSearchResponse | null;
  setSearchData: React.Dispatch<React.SetStateAction<RecipeSearchResponse | null>>;
  setSearchIndex: React.Dispatch<React.SetStateAction<number>>;
  browseViewMode: BrowseViewMode;
  searchGenerationRef: React.MutableRefObject<number>;
  searchRequestRef: React.MutableRefObject<Parameters<typeof searchRecipes>[0] | null>;
}

/**
 * Manages continuation pagination, 409 cursor-expiry recovery, and retry state
 * for active recipe search results.
 */
export function useRecipesSearchPagination({
  searchActive,
  searchLoading,
  searchData,
  setSearchData,
  setSearchIndex,
  browseViewMode,
  searchGenerationRef,
  searchRequestRef,
}: UseRecipesSearchPaginationParams) {
  const [searchLoadMoreError, setSearchLoadMoreError] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);

  const searchContinuationRef = useRef(false);
  const searchCursorRestartedRef = useRef(false);
  const lastContinuationExpiredRef = useRef(false);

  const resetContinuationState = useCallback((resetFlags = true, clearLoadMoreError = false) => {
    if (resetFlags) {
      searchContinuationRef.current = false;
      searchCursorRestartedRef.current = false;
      lastContinuationExpiredRef.current = false;
    }
    setSearchLoadingMore(false);
    if (clearLoadMoreError) {
      setSearchLoadMoreError(false);
    }
  }, []);

  const loadMoreSearch = useCallback(
    async (retry = false) => {
      const cursor = searchData?.nextCursor;
      const request = searchRequestRef.current;
      const useFreshSearch = retry && lastContinuationExpiredRef.current;
      if (
        !searchActive ||
        searchLoading ||
        (!cursor && !useFreshSearch) ||
        !request ||
        searchContinuationRef.current ||
        (!retry && searchLoadMoreError)
      ) {
        return;
      }
      const generation = searchGenerationRef.current;
      searchContinuationRef.current = true;
      setSearchLoadingMore(true);
      setSearchLoadMoreError(false);
      try {
        if (useFreshSearch) {
          const fresh = await searchRecipes(request);
          if (generation !== searchGenerationRef.current) return;
          searchCursorRestartedRef.current = false;
          lastContinuationExpiredRef.current = false;
          setSearchData(fresh);
          setSearchIndex(0);
          return;
        }
        const response = await searchRecipes({
          ...request,
          continuationToken: cursor!,
          limit: searchData?.resultPath === 'browse' ? 24 : 12,
        });
        if (generation !== searchGenerationRef.current) return;
        searchCursorRestartedRef.current = false;
        lastContinuationExpiredRef.current = false;
        const before = new Set((searchData?.results ?? []).map((item) => item.id));
        const hasFollowingMatch = response.results.some((item) => item.id && !before.has(item.id));
        if (hasFollowingMatch && browseViewMode === 'stack') setSearchIndex(before.size);
        setSearchData((current) => {
          if (!current) return current;
          const known = new Set(current.results.map((item) => item.id));
          const additions = response.results.filter(
            (item) => item.id && !known.has(item.id) && Boolean(known.add(item.id))
          );
          return {
            ...response,
            results: [...current.results, ...additions],
          };
        });
      } catch (error) {
        if (generation !== searchGenerationRef.current) return;
        const status =
          (error as { status?: number; responseStatusCode?: number })?.responseStatusCode ??
          (error as { status?: number })?.status;
        if (status === 409 && !useFreshSearch && !searchCursorRestartedRef.current) {
          searchCursorRestartedRef.current = true;
          lastContinuationExpiredRef.current = true;
          try {
            const restarted = await searchRecipes(request);
            if (generation !== searchGenerationRef.current) return;
            lastContinuationExpiredRef.current = false;
            setSearchData(restarted);
            setSearchIndex(0);
            setSearchLoadMoreError(false);
            return;
          } catch {
            if (generation !== searchGenerationRef.current) return;
            setSearchLoadMoreError(true);
            return;
          }
        }
        if (status === 409) lastContinuationExpiredRef.current = true;
        setSearchLoadMoreError(true);
      } finally {
        if (generation === searchGenerationRef.current) {
          searchContinuationRef.current = false;
          setSearchLoadingMore(false);
        }
      }
    },
    [
      searchActive,
      searchLoading,
      searchData,
      setSearchData,
      setSearchIndex,
      browseViewMode,
      searchLoadMoreError,
      searchGenerationRef,
      searchRequestRef,
    ]
  );

  return {
    searchLoadMoreError,
    searchLoadingMore,
    resetContinuationState,
    loadMoreSearch,
  };
}
