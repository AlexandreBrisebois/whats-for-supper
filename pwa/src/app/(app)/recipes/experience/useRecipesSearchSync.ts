'use client';

import React, { useEffect, useRef, useState } from 'react';
import type {
  RecipeSearchFiltersDto,
  RecipeSearchPreferencesDto,
} from '@/lib/api/generated/models/index';
import type { searchRecipes } from '@/lib/api/recipes';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { getFillTheGap } from '@/lib/api/planner';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';
import { hasSearchIntent, type RecipesEntryContext } from './recipesSearchHelpers';

interface UseRecipesSearchSyncParams {
  searchParams: Pick<URLSearchParams, 'get' | 'has'>;
  entryContext: RecipesEntryContext;
  entryContextKey: string;
  detailRecipeId: string | null;
  searchControlsExpanded: boolean;
  setSearchControlsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  activeFilters: RecipeSearchFiltersDto;
  setActiveFilters: React.Dispatch<React.SetStateAction<RecipeSearchFiltersDto>>;
  activePreferences: RecipeSearchPreferencesDto;
  setIsDiscoverableOnly: React.Dispatch<React.SetStateAction<boolean>>;
  setGotoOnly: React.Dispatch<React.SetStateAction<boolean>>;
  searchActive: boolean;
  setBrowseRefreshVersion: React.Dispatch<React.SetStateAction<number>>;
  setStackRenderVersion: React.Dispatch<React.SetStateAction<number>>;
  clearSearchDebounce: () => void;
  getSubmittedSearchRequest: () => Parameters<typeof searchRecipes>[0] | null;
  runSearch: (
    nextQuery: string,
    nextFilters?: RecipeSearchFiltersDto,
    nextPreferences?: RecipeSearchPreferencesDto,
    nextScope?: { discoverableOnly: boolean; gotoOnly: boolean }
  ) => Promise<void>;
  deactivateSearchFromUrlSync: () => void;
}

export function useRecipesSearchSync({
  searchParams,
  entryContext,
  entryContextKey,
  detailRecipeId,
  searchControlsExpanded,
  setSearchControlsExpanded,
  searchInputRef,
  query,
  activeFilters,
  setActiveFilters,
  activePreferences,
  setIsDiscoverableOnly,
  setGotoOnly,
  searchActive,
  setBrowseRefreshVersion,
  setStackRenderVersion,
  clearSearchDebounce,
  getSubmittedSearchRequest,
  runSearch,
  deactivateSearchFromUrlSync,
}: UseRecipesSearchSyncParams) {
  const fillTheGapReference =
    absoluteMonday(searchParams.get('referenceWeekStartDate')) ?? undefined;
  const [placeholderSuggestion, setPlaceholderSuggestion] = useState<string | null>(null);

  useEffect(() => {
    if (!searchControlsExpanded) return;
    let active = true;
    void Promise.resolve(
      fillTheGapReference ? getFillTheGap(0, fillTheGapReference) : getFillTheGap(0)
    )
      .then((suggestions) => {
        if (!active || !Array.isArray(suggestions)) return;
        const topName = suggestions
          .map((item) => item?.name?.trim())
          .find((name): name is string => Boolean(name));
        setPlaceholderSuggestion(topName ?? null);
      })
      .catch(() => {
        if (active) setPlaceholderSuggestion(null);
      });
    return () => {
      active = false;
    };
  }, [searchControlsExpanded, fillTheGapReference]);

  const searchPromotionVersion = useSearchPromotionStore((state) => state.version);
  const lastSearchPromotionVersionRef = useRef(searchPromotionVersion);
  const lastEntryContextRef = useRef(entryContext);
  const previousSearchDisclosureRef = useRef(false);

  useEffect(() => {
    if (!searchControlsExpanded) {
      previousSearchDisclosureRef.current = false;
      return;
    }
    if (detailRecipeId) {
      previousSearchDisclosureRef.current = true;
      return;
    }
    if (previousSearchDisclosureRef.current) return;
    const frame = requestAnimationFrame(() => {
      if (!searchInputRef.current) return;
      searchInputRef.current.focus({ preventScroll: true });
      previousSearchDisclosureRef.current = true;
    });
    return () => cancelAnimationFrame(frame);
  }, [searchControlsExpanded, detailRecipeId, searchInputRef]);

  useEffect(() => {
    if (lastSearchPromotionVersionRef.current === searchPromotionVersion) return;
    lastSearchPromotionVersionRef.current = searchPromotionVersion;
    const submitted = getSubmittedSearchRequest();
    if (searchActive && submitted) {
      const {
        discoverableOnly: submittedDiscovery,
        gotoOnly: submittedGoto,
        ...filters
      } = submitted.filters ?? {};
      void runSearch(submitted.query ?? '', filters, submitted.preferences ?? {}, {
        discoverableOnly: submittedDiscovery === true,
        gotoOnly: submittedGoto === true,
      });
    } else if (!searchActive) {
      setBrowseRefreshVersion((version) => version + 1);
    }
  }, [
    searchPromotionVersion,
    searchActive,
    runSearch,
    getSubmittedSearchRequest,
    setBrowseRefreshVersion,
  ]);

  useEffect(() => {
    if (entryContext.readyToReviewOnly) {
      void runSearch('', { readyToReviewOnly: true }, {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const previous = lastEntryContextRef.current;
    if (JSON.stringify(previous) === entryContextKey) return;
    lastEntryContextRef.current = entryContext;
    if (entryContext.focus || entryContext.addToDay !== null) setSearchControlsExpanded(true);
    const readyToReviewChanged = previous.readyToReviewOnly !== entryContext.readyToReviewOnly;
    const collectionChanged =
      previous.gotoOnly !== entryContext.gotoOnly ||
      previous.discoverableOnly !== entryContext.discoverableOnly ||
      readyToReviewChanged ||
      previous.addToDay !== entryContext.addToDay ||
      previous.weekOffset !== entryContext.weekOffset ||
      previous.referenceWeekStartDate !== entryContext.referenceWeekStartDate;
    if (!collectionChanged) return;
    clearSearchDebounce();
    setStackRenderVersion((version) => version + 1);
    setGotoOnly(entryContext.gotoOnly);
    setIsDiscoverableOnly(entryContext.discoverableOnly);
    const nextFilters: RecipeSearchFiltersDto = readyToReviewChanged
      ? entryContext.readyToReviewOnly
        ? { ...activeFilters, readyToReviewOnly: true }
        : (() => {
            const { readyToReviewOnly: _ready, ...rest } = activeFilters;
            return rest;
          })()
      : activeFilters;
    if (readyToReviewChanged) {
      setActiveFilters(nextFilters);
    }
    if (hasSearchIntent(query, nextFilters, activePreferences)) {
      void runSearch(query, nextFilters, activePreferences, {
        gotoOnly: entryContext.gotoOnly,
        discoverableOnly: entryContext.discoverableOnly,
      });
    } else {
      deactivateSearchFromUrlSync();
      setBrowseRefreshVersion((version) => version + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryContextKey]);

  return { placeholderSuggestion };
}
