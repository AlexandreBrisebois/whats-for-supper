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
  const [searchLoadMoreError, setSearchLoadMoreError] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchIndex, setSearchIndex] = useState(0);
  const [activeFilters, setActiveFilters] = useState<RecipeSearchFiltersDto>({});
  const [activePreferences, setActivePreferences] = useState<RecipeSearchPreferencesDto>({});
  const [searchSortModeOverride, setSearchSortModeOverride] = useState<BrowseSortMode | null>(null);

  const searchGenerationRef = useRef(0);
  const searchContinuationRef = useRef(false);
  const searchCursorRestartedRef = useRef(false);
  const lastContinuationExpiredRef = useRef(false);
  const searchRequestRef = useRef<Parameters<typeof searchRecipes>[0] | null>(null);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lifecycleTrackerRef = useRef({ activeId: 0 });
  const isTextSearchActive = searchActive && Boolean(query.trim());
  const effectiveSortMode: BrowseSortMode = isTextSearchActive
    ? (searchSortModeOverride ?? 'smart')
    : browseSortMode;

  const clearSearchDebounce = useCallback(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = null;
  }, []);

  const scheduleDebouncedSearch = useCallback((callback: () => void, delayMs = 500) => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(callback, delayMs);
  }, []);

  const getSubmittedSearchRequest = useCallback(() => searchRequestRef.current, []);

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
      searchContinuationRef.current = false;
      searchCursorRestartedRef.current = false;
      lastContinuationExpiredRef.current = false;
      setSearchLoadingMore(false);
      setSearchLoadMoreError(false);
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
      )
        return;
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
    [searchActive, searchLoading, searchData, browseViewMode, searchLoadMoreError]
  );

  const deactivateSearchFromUrlSync = useCallback(() => {
    searchGenerationRef.current += 1;
    searchContinuationRef.current = false;
    searchCursorRestartedRef.current = false;
    lastContinuationExpiredRef.current = false;
    searchRequestRef.current = null;
    setSearchActive(false);
    setSearchData(null);
    setSearchIndex(0);
    setSearchError(false);
    setSearchLoading(false);
    setSearchLoadingMore(false);
    setSearchSortModeOverride(null);
  }, []);

  const deactivateSearchFromFilterApply = useCallback(() => {
    searchGenerationRef.current += 1;
    setSearchActive(false);
    setSearchData(null);
    setSearchIndex(0);
    setSearchSortModeOverride(null);
  }, []);

  const deactivateInlineSearch = useCallback((resetContinuationFlags: boolean) => {
    searchGenerationRef.current += 1;
    if (resetContinuationFlags) {
      searchContinuationRef.current = false;
      searchCursorRestartedRef.current = false;
      lastContinuationExpiredRef.current = false;
    }
    searchRequestRef.current = null;
    setSearchData(null);
    setSearchIndex(0);
    setSearchActive(false);
    setSearchSortModeOverride(null);
  }, []);

  const resetAllSearchState = useCallback(() => {
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = null;
    searchGenerationRef.current += 1;
    searchRequestRef.current = null;
    searchContinuationRef.current = false;
    searchCursorRestartedRef.current = false;
    lastContinuationExpiredRef.current = false;
    setQuery('');
    setActiveFilters({});
    setActivePreferences({});
    setSearchData(null);
    setSearchIndex(0);
    setSearchError(false);
    setSearchLoadMoreError(false);
    setSearchLoading(false);
    setSearchLoadingMore(false);
    setSearchActive(false);
    setSearchSortModeOverride(null);
  }, []);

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
    deactivateSearchFromUrlSync,
    deactivateSearchFromFilterApply,
    deactivateInlineSearch,
    resetAllSearchState,
  };
}
