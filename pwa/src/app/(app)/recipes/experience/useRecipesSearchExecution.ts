'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { searchRecipes, type RecipeSearchResponse } from '@/lib/api/recipes';
import {
  RecipeSearchRequestDto_orderObject,
  type RecipeSearchFiltersDto,
  type RecipeSearchPreferencesDto,
  type RecipeSearchRequestDto_order,
} from '@/lib/api/generated/models/index';
import type { BrowseSortMode, BrowseViewMode } from './recipesSearchHelpers';
import { useRecipesSearchPagination } from './useRecipesSearchPagination';

type DiscoverableUpdateListener = (recipeId: string, isDiscoverable: boolean) => void;

const discoverableUpdateListeners = new Set<DiscoverableUpdateListener>();

/**
 * Notifies mounted search execution hooks when a recipe's discoverability
 * is toggled so active search results stay in sync.
 */
export function emitSearchResultDiscoverableUpdate(recipeId: string, isDiscoverable: boolean) {
  for (const listener of discoverableUpdateListeners) {
    listener(recipeId, isDiscoverable);
  }
}

interface UseRecipesSearchExecutionParams {
  isDiscoverableOnly: boolean;
  gotoOnly: boolean;
  weekOffset: string | null;
  addToDay: string | null;
  browseViewMode: BrowseViewMode;
  browseSortMode: BrowseSortMode;
}

export function useRecipesSearchExecution({
  isDiscoverableOnly,
  gotoOnly,
  weekOffset,
  addToDay,
  browseViewMode,
  browseSortMode,
}: UseRecipesSearchExecutionParams) {
  const [query, setQuery] = useState('');
  const [searchActive, setSearchActive] = useState(false);
  const [searchData, setSearchData] = useState<RecipeSearchResponse | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [activeFilters, setActiveFilters] = useState<RecipeSearchFiltersDto>({});
  const [activePreferences, setActivePreferences] = useState<RecipeSearchPreferencesDto>({});
  const [searchSortModeOverride, setSearchSortModeOverride] = useState<BrowseSortMode | null>(null);

  const searchGenerationRef = useRef(0);
  const searchRequestRef = useRef<Parameters<typeof searchRecipes>[0] | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lifecycleTrackerRef = useRef({ activeId: 0 });
  const isTextSearchActive = searchActive && Boolean(query.trim());
  const effectiveSortMode: BrowseSortMode = isTextSearchActive
    ? (searchSortModeOverride ?? 'smart')
    : browseSortMode;

  const { searchLoadMoreError, searchLoadingMore, resetContinuationState, loadMoreSearch } =
    useRecipesSearchPagination({
      searchActive,
      searchLoading,
      searchData,
      setSearchData,
      setSearchIndex,
      browseViewMode,
      searchGenerationRef,
      searchRequestRef,
    });

  const clearSearchDebounce = useCallback(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = null;
  }, []);

  const scheduleDebouncedSearch = useCallback((callback: () => void, delayMs = 500) => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(callback, delayMs);
  }, []);

  const getSubmittedSearchRequest = useCallback(() => searchRequestRef.current, []);

  const updateSearchResultDiscoverable = useCallback(
    (recipeId: string, isDiscoverable: boolean) => {
      setSearchData((current) =>
        current
          ? {
              ...current,
              results: current.results.map((item) =>
                item.id === recipeId ? { ...item, isDiscoverable } : item
              ),
            }
          : current
      );
    },
    []
  );

  useEffect(() => {
    discoverableUpdateListeners.add(updateSearchResultDiscoverable);
    return () => {
      discoverableUpdateListeners.delete(updateSearchResultDiscoverable);
    };
  }, [updateSearchResultDiscoverable]);

  const runSearch = useCallback(
    async (
      nextQuery: string,
      nextFilters = activeFilters,
      nextPreferences = activePreferences,
      nextScope = { discoverableOnly: isDiscoverableOnly, gotoOnly },
      nextOrder?: RecipeSearchRequestDto_order
    ) => {
      const generation = ++searchGenerationRef.current;
      const isTextQuery = Boolean(nextQuery.trim());
      if (!isTextQuery) setSearchSortModeOverride(null);
      const resolvedSortMode: BrowseSortMode = isTextQuery
        ? (searchSortModeOverride ?? 'smart')
        : browseSortMode;
      const resolvedOrder =
        nextOrder ??
        (resolvedSortMode === 'smart'
          ? RecipeSearchRequestDto_orderObject.Explore
          : RecipeSearchRequestDto_orderObject.Alphabetical);
      resetContinuationState(true, true);
      setSearchActive(true);
      setSearchLoading(true);
      setSearchError(false);
      setSearchIndex(0);
      try {
        const request = {
          query: nextQuery,
          limit: 12,
          order: resolvedOrder,
          weekOffset: weekOffset !== null ? Number(weekOffset) : undefined,
          dayIndex: addToDay !== null ? Number(addToDay) : undefined,
          filters: { ...nextFilters, ...nextScope },
          preferences: nextPreferences,
        };
        searchRequestRef.current = request;
        const response = await searchRecipes(request);
        if (generation === searchGenerationRef.current) setSearchData(response);
      } catch {
        if (generation === searchGenerationRef.current) setSearchError(true);
      } finally {
        if (generation === searchGenerationRef.current) setSearchLoading(false);
      }
    },
    [
      isDiscoverableOnly,
      gotoOnly,
      activeFilters,
      activePreferences,
      weekOffset,
      addToDay,
      browseSortMode,
      searchSortModeOverride,
      resetContinuationState,
    ]
  );

  const toggleTextSearchSortMode = useCallback(() => {
    if (!isTextSearchActive) return Promise.resolve();
    const nextSortMode: BrowseSortMode =
      (searchSortModeOverride ?? 'smart') === 'smart' ? 'alphabetical' : 'smart';
    setSearchSortModeOverride(nextSortMode);
    const nextOrder =
      nextSortMode === 'smart'
        ? RecipeSearchRequestDto_orderObject.Explore
        : RecipeSearchRequestDto_orderObject.Alphabetical;
    return runSearch(
      query,
      activeFilters,
      activePreferences,
      { discoverableOnly: isDiscoverableOnly, gotoOnly },
      nextOrder
    );
  }, [
    isTextSearchActive,
    searchSortModeOverride,
    runSearch,
    query,
    activeFilters,
    activePreferences,
    isDiscoverableOnly,
    gotoOnly,
  ]);

  const rerunForSortMode = useCallback(
    (nextSortMode: BrowseSortMode) => {
      if (!searchActive) return Promise.resolve();
      const nextOrder =
        nextSortMode === 'smart'
          ? RecipeSearchRequestDto_orderObject.Explore
          : RecipeSearchRequestDto_orderObject.Alphabetical;
      return runSearch(
        query,
        activeFilters,
        activePreferences,
        { discoverableOnly: isDiscoverableOnly, gotoOnly },
        nextOrder
      );
    },
    [searchActive, runSearch, query, activeFilters, activePreferences, isDiscoverableOnly, gotoOnly]
  );

  const deactivateSearch = useCallback(
    (resetContinuationFlags: boolean, clearLoadMoreError = false) => {
      searchGenerationRef.current += 1;
      resetContinuationState(resetContinuationFlags, clearLoadMoreError);
      searchRequestRef.current = null;
      setSearchActive(false);
      setSearchData(null);
      setSearchIndex(0);
      setSearchError(false);
      setSearchLoading(false);
      setSearchSortModeOverride(null);
    },
    [resetContinuationState]
  );

  const deactivateSearchFromUrlSync = useCallback(() => deactivateSearch(true), [deactivateSearch]);

  const deactivateSearchFromFilterApply = useCallback(
    () => deactivateSearch(true),
    [deactivateSearch]
  );

  const deactivateInlineSearch = useCallback(
    (resetContinuationFlags: boolean) => deactivateSearch(resetContinuationFlags),
    [deactivateSearch]
  );

  const resetAllSearchState = useCallback(() => {
    clearSearchDebounce();
    setQuery('');
    setActiveFilters({});
    setActivePreferences({});
    deactivateSearch(true, true);
  }, [clearSearchDebounce, deactivateSearch]);

  useEffect(() => {
    const tracker = lifecycleTrackerRef.current;
    const lifecycle = ++tracker.activeId;
    return () =>
      queueMicrotask(() => {
        if (tracker.activeId !== lifecycle) return;
        searchGenerationRef.current += 1;
        if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
      });
  }, []);

  return {
    query,
    setQuery,
    searchActive,
    searchData,
    searchLoading,
    searchError,
    searchLoadMoreError,
    searchLoadingMore,
    searchIndex,
    setSearchIndex,
    activeFilters,
    setActiveFilters,
    activePreferences,
    setActivePreferences,
    clearSearchDebounce,
    scheduleDebouncedSearch,
    getSubmittedSearchRequest,
    runSearch,
    rerunForSortMode,
    toggleTextSearchSortMode,
    isTextSearchActive,
    effectiveSortMode,
    loadMoreSearch,
    updateSearchResultDiscoverable,
    deactivateSearchFromUrlSync,
    deactivateSearchFromFilterApply,
    deactivateInlineSearch,
    resetAllSearchState,
  };
}
