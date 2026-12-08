'use client';

import React, { useCallback, useMemo } from 'react';
import type { RecipeSearchResponse } from '@/lib/api/recipes';
import type { BrowseSortMode, BrowseViewMode } from './recipesSearchHelpers';
import { createBrowseFeedCursor, createSearchFeedCursor } from './recipeFeedCursor';
import { useBrowseViewModeState } from './useBrowseViewModeState';
import { useRecipesBrowsePagination } from './useRecipesBrowsePagination';

export { useBrowseViewModeState };

interface UseRecipesBrowseCollectionParams {
  viewModeState: ReturnType<typeof useBrowseViewModeState>;
  isDiscoverableOnly: boolean;
  gotoOnly: boolean;
  browseRefreshVersion: number;
  searchActive: boolean;
  searchData: RecipeSearchResponse | null;
  searchIndex: number;
  setSearchIndex: React.Dispatch<React.SetStateAction<number>>;
  loadMoreSearch: (retry?: boolean) => Promise<void>;
  updateSearchResultDiscoverable?: (recipeId: string, isDiscoverable: boolean) => void;
  bumpStackRenderVersion: () => void;
  listScrollContainerRef: React.RefObject<HTMLDivElement | null>;
  listSentinelRef: React.RefObject<HTMLDivElement | null>;
}

export function useRecipesBrowseCollection({
  viewModeState,
  isDiscoverableOnly,
  gotoOnly,
  browseRefreshVersion,
  searchActive,
  searchData,
  searchIndex,
  setSearchIndex,
  loadMoreSearch,
  updateSearchResultDiscoverable,
  bumpStackRenderVersion,
  listScrollContainerRef,
  listSentinelRef,
}: UseRecipesBrowseCollectionParams) {
  const {
    browseViewMode,
    browseSortMode,
    selectedFamilyMemberId,
    gotoMembershipVersion,
    setBrowseViewModeOverride,
    setBrowseSortModeOverride,
    updateMemberPreferences,
  } = viewModeState;
  const appliedGotoVersion = gotoOnly ? gotoMembershipVersion : 0;

  const pagination = useRecipesBrowsePagination({
    browseViewMode,
    browseSortMode,
    isDiscoverableOnly,
    gotoOnly,
    appliedGotoVersion,
    browseRefreshVersion,
    searchActive,
    loadMoreSearch,
    bumpStackRenderVersion,
    listScrollContainerRef,
    listSentinelRef,
  });

  const {
    recipes,
    currentIndex,
    setCurrentIndex,
    totalCount,
    isEndCard,
    setIsEndCard,
    isPrefetching,
    isInitialLoading,
    loadError,
    isWrappingToEnd,
    historyRestartRequired,
    stackPage,
    failedNavigation,
    isNavigationPending,
    fetchLibraryData,
    navigatePage,
    handleListScroll,
  } = pagination;

  const cursor = useMemo(
    () =>
      searchActive
        ? createSearchFeedCursor({
            searchData,
            searchIndex,
            setSearchIndex,
            loadMoreSearch,
            updateSearchResultDiscoverable,
          })
        : createBrowseFeedCursor({
            recipes,
            currentIndex,
            setCurrentIndex,
            totalCount,
            stackPage,
            isNavigationPending,
            navigatePage,
          }),
    [
      searchActive,
      searchData,
      searchIndex,
      setSearchIndex,
      loadMoreSearch,
      updateSearchResultDiscoverable,
      recipes,
      currentIndex,
      setCurrentIndex,
      totalCount,
      stackPage,
      isNavigationPending,
      navigatePage,
    ]
  );

  const handleSwipeLeft = useCallback(() => {
    cursor.swipeLeft();
  }, [cursor]);

  const handleSwipeRight = useCallback(() => {
    cursor.swipeRight();
  }, [cursor]);

  const handleIndividualToggleDiscoverable = useCallback(
    (recipeId: string, newValue: boolean) => cursor.toggleDiscoverable(recipeId, newValue),
    [cursor]
  );

  const handleViewModeChange = useCallback(
    (nextMode: BrowseViewMode) => {
      if (nextMode === browseViewMode) return;
      setBrowseViewModeOverride({ memberId: selectedFamilyMemberId, mode: nextMode });
      setIsEndCard(false);
      setCurrentIndex(0);
      setSearchIndex(0);
      if (selectedFamilyMemberId) {
        void updateMemberPreferences(selectedFamilyMemberId, { browseViewMode: nextMode }).catch(
          () => {
            setBrowseViewModeOverride({ memberId: selectedFamilyMemberId, mode: browseViewMode });
          }
        );
      }
    },
    [
      browseViewMode,
      selectedFamilyMemberId,
      setBrowseViewModeOverride,
      setIsEndCard,
      setCurrentIndex,
      setSearchIndex,
      updateMemberPreferences,
    ]
  );

  const handleSortModeToggle = useCallback(() => {
    const nextSort: BrowseSortMode = browseSortMode === 'smart' ? 'alphabetical' : 'smart';
    setBrowseSortModeOverride({ memberId: selectedFamilyMemberId, mode: nextSort });
    setIsEndCard(false);
    setCurrentIndex(0);
    bumpStackRenderVersion();
    if (selectedFamilyMemberId) {
      void updateMemberPreferences(selectedFamilyMemberId, { browseSortMode: nextSort }).catch(
        () => {
          setBrowseSortModeOverride({ memberId: selectedFamilyMemberId, mode: browseSortMode });
        }
      );
    }
    return nextSort;
  }, [
    browseSortMode,
    bumpStackRenderVersion,
    selectedFamilyMemberId,
    setBrowseSortModeOverride,
    setIsEndCard,
    setCurrentIndex,
    updateMemberPreferences,
  ]);

  const { visibleRecipes, currentRecipe, globalIndex, displayTotal, stackVisibleRecipes } = cursor;

  const isEmpty =
    !searchActive &&
    !isInitialLoading &&
    !loadError &&
    recipes.length === 0 &&
    !isDiscoverableOnly &&
    !gotoOnly;

  return {
    browseViewMode,
    browseSortMode,
    recipes,
    cursor,
    isEndCard,
    isPrefetching,
    isInitialLoading,
    loadError,
    isWrappingToEnd,
    historyRestartRequired,
    failedNavigation,
    visibleRecipes,
    currentRecipe,
    globalIndex,
    displayTotal,
    stackVisibleRecipes,
    isEmpty,
    fetchLibraryData,
    navigatePage,
    handleListScroll,
    handleSwipeLeft,
    handleSwipeRight,
    handleIndividualToggleDiscoverable,
    handleViewModeChange,
    handleSortModeToggle,
  };
}
