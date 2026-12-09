'use client';

import type React from 'react';
import { updateRecipe, type RecipeSearchResponse } from '@/lib/api/recipes';
import type { RecipeDto } from '@/lib/api/generated/models/index';
import { useBrowseStackStore } from '@/store/browseStackStore';
import { STACK_PAGE_SIZE } from './recipesSearchHelpers';
import { emitSearchResultDiscoverableUpdate } from './useRecipesSearchExecution';

/**
 * Normalized cursor over either the paginated browse stack or an active search result list.
 * Preserves mode-specific navigation semantics (wrap-around vs. cursor-based load-more)
 * behind a single interface.
 */
export interface RecipeFeedCursor {
  visibleRecipes: RecipeDto[];
  activeOffset: number;
  currentRecipe: RecipeDto | null;
  globalIndex: number;
  displayTotal: number;
  stackVisibleRecipes: RecipeDto[];
  canSwipeLeft: boolean;
  canSwipeRight: boolean;
  swipeLeft: () => void;
  swipeRight: () => void;
  toggleDiscoverable: (recipeId: string, newValue: boolean) => Promise<void>;
}

/**
 * Deduplicates search results by ID and maps `importIssueStatus` to `RecipeDto.importIssue`.
 */
export function mapSearchResultsToRecipes(searchData: RecipeSearchResponse | null): RecipeDto[] {
  const known = new Set<string>();
  return (searchData?.results ?? [])
    .filter((result): result is NonNullable<typeof result> => Boolean(result?.id))
    .filter((result) => !known.has(result.id) && Boolean(known.add(result.id)))
    .map(
      (result) =>
        ({
          id: result.id,
          name: result.name,
          description: result.description,
          imageUrl: result.imageUrl,
          totalTime: result.totalTime,
          rating: result.rating,
          notes: result.notes,
          isDiscoverable: result.isDiscoverable,
          importIssue: result.importIssueStatus ? { status: result.importIssueStatus } : null,
        }) as RecipeDto
    );
}

async function persistDiscoverableToggle(
  recipeId: string,
  newValue: boolean,
  onAfterStoreUpdate?: () => void
) {
  await updateRecipe(recipeId, { isDiscoverable: newValue });
  useBrowseStackStore.setState((state) => ({
    recipes: state.recipes.map((recipe) =>
      recipe.id === recipeId ? { ...recipe, isDiscoverable: newValue } : recipe
    ),
  }));
  onAfterStoreUpdate?.();
}

export interface CreateSearchFeedCursorParams {
  searchData: RecipeSearchResponse | null;
  searchIndex: number;
  setSearchIndex: React.Dispatch<React.SetStateAction<number>>;
  loadMoreSearch: (retry?: boolean) => Promise<void>;
  updateSearchResultDiscoverable?: (recipeId: string, isDiscoverable: boolean) => void;
}

/**
 * Builds a non-wrapping `RecipeFeedCursor` backed by search results and cursor pagination.
 */
export function createSearchFeedCursor({
  searchData,
  searchIndex,
  setSearchIndex,
  loadMoreSearch,
  updateSearchResultDiscoverable,
}: CreateSearchFeedCursorParams): RecipeFeedCursor {
  const visibleRecipes = mapSearchResultsToRecipes(searchData);
  const activeOffset = searchIndex;
  const hasMoreResults = Boolean(searchData?.nextCursor);

  return {
    visibleRecipes,
    activeOffset,
    currentRecipe: visibleRecipes[activeOffset] ?? null,
    globalIndex: searchIndex,
    displayTotal: visibleRecipes.length,
    stackVisibleRecipes: visibleRecipes.slice(activeOffset, activeOffset + 4),
    canSwipeLeft: searchIndex < visibleRecipes.length - 1 || hasMoreResults,
    canSwipeRight: searchIndex > 0,
    swipeLeft: () => {
      if (searchIndex < visibleRecipes.length - 1) {
        setSearchIndex(searchIndex + 1);
      } else if (hasMoreResults) {
        void loadMoreSearch();
      }
    },
    swipeRight: () => {
      if (searchIndex > 0) {
        setSearchIndex(searchIndex - 1);
      }
    },
    toggleDiscoverable: (recipeId, newValue) =>
      persistDiscoverableToggle(recipeId, newValue, () => {
        if (updateSearchResultDiscoverable) {
          updateSearchResultDiscoverable(recipeId, newValue);
        } else {
          emitSearchResultDiscoverableUpdate(recipeId, newValue);
        }
      }),
  };
}

export interface CreateBrowseFeedCursorParams {
  recipes: RecipeDto[];
  currentIndex: number;
  setCurrentIndex: (index: number) => void;
  totalCount: number;
  stackPage: number;
  isNavigationPending: () => boolean;
  navigatePage: (targetPage: number, landOnLast: boolean) => Promise<void>;
}

/**
 * Builds a wrapping `RecipeFeedCursor` backed by paginated browse stack state.
 */
export function createBrowseFeedCursor({
  recipes,
  currentIndex,
  setCurrentIndex,
  totalCount,
  stackPage,
  isNavigationPending,
  navigatePage,
}: CreateBrowseFeedCursorParams): RecipeFeedCursor {
  const visibleRecipes = recipes;
  const activeOffset = currentIndex;

  return {
    visibleRecipes,
    activeOffset,
    currentRecipe: visibleRecipes[activeOffset] ?? null,
    globalIndex: (stackPage - 1) * STACK_PAGE_SIZE + currentIndex,
    displayTotal: totalCount,
    stackVisibleRecipes: visibleRecipes.slice(activeOffset, activeOffset + 4),
    canSwipeLeft: visibleRecipes.length > 0,
    canSwipeRight: visibleRecipes.length > 0,
    swipeLeft: () => {
      if (isNavigationPending()) return;
      if (currentIndex < recipes.length - 1) {
        setCurrentIndex(currentIndex + 1);
      } else {
        void navigatePage(
          stackPage < Math.ceil(totalCount / STACK_PAGE_SIZE) ? stackPage + 1 : 1,
          false
        );
      }
    },
    swipeRight: () => {
      if (isNavigationPending()) return;
      if (currentIndex > 0) {
        setCurrentIndex(currentIndex - 1);
      } else {
        void navigatePage(
          stackPage > 1 ? stackPage - 1 : Math.max(1, Math.ceil(totalCount / STACK_PAGE_SIZE)),
          true
        );
      }
    },
    toggleDiscoverable: (recipeId, newValue) => persistDiscoverableToggle(recipeId, newValue),
  };
}
