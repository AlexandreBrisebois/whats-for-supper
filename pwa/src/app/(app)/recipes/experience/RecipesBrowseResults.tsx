'use client';

import type React from 'react';
import { RecipesListView } from './RecipesListView';
import { RecipesStackView } from './RecipesStackView';
import { RecipesStatusAndEmptyStates } from './RecipesStatusAndEmptyStates';
import type { useRecipesBrowseCollection } from './useRecipesBrowseCollection';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';
import type { useRecipesSearchController } from './useRecipesSearchController';

interface RecipesBrowseResultsProps {
  browse: ReturnType<typeof useRecipesBrowseCollection>;
  search: ReturnType<typeof useRecipesSearchController>;
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  listScrollContainerRef: React.RefObject<HTMLDivElement | null>;
  listSentinelRef: React.RefObject<HTMLDivElement | null>;
}

export function RecipesBrowseResults({
  browse,
  search,
  planningTarget,
  listScrollContainerRef,
  listSentinelRef,
}: RecipesBrowseResultsProps) {
  const hideCollectionResults = search.searchActive
    ? !search.searchData
    : (browse.isInitialLoading || browse.loadError) && browse.recipes.length === 0;

  const canShowResults = !hideCollectionResults && browse.visibleRecipes.length > 0;

  return (
    <div
      data-testid="browse-results-region"
      className={`relative z-10 flex flex-1 flex-col items-center justify-start pt-4 px-3 sm:px-6 ${browse.browseViewMode === 'stack' ? 'pb-2 min-h-[16rem] overflow-y-auto overflow-x-hidden touch-pan-y' : 'pb-[8px] min-h-0'}`}
    >
      <RecipesStatusAndEmptyStates
        searchActive={search.searchActive}
        searchLoading={search.searchLoading}
        hasSearchData={Boolean(search.searchData)}
        searchError={search.searchError}
        isInitialLoading={browse.isInitialLoading}
        recipesCount={browse.recipes.length}
        visibleRecipesCount={browse.visibleRecipes.length}
        loadError={browse.loadError}
        historyRestartRequired={browse.historyRestartRequired}
        isPrefetching={browse.isPrefetching}
        gotoOnly={search.gotoOnly}
        isEmpty={browse.isEmpty}
        activeFilters={search.activeFilters}
        activePreferences={search.activePreferences}
        onRetryBrowse={() => void browse.fetchLibraryData(1, search.isDiscoverableOnly)}
        onRestartFromFirstPage={() =>
          void browse.fetchLibraryData(1, search.isDiscoverableOnly, true, true)
        }
        onClearGotoOnly={() => search.setGotoOnly(false)}
        onRetrySearch={() => void search.runSearch(search.query)}
        onClearSearchFilters={search.clearSearchFilters}
        onClearSearch={search.clearSearch}
      />

      {canShowResults && browse.browseViewMode === 'list' && (
        <RecipesListView
          visibleRecipes={browse.visibleRecipes}
          searchActive={search.searchActive}
          hasSearchData={Boolean(search.searchData)}
          isPrefetching={browse.isPrefetching}
          searchLoadingMore={search.searchLoadingMore}
          searchLoadMoreError={search.searchLoadMoreError}
          listScrollContainerRef={listScrollContainerRef}
          listSentinelRef={listSentinelRef}
          onListScroll={browse.handleListScroll}
          onCardTap={planningTarget.handleCardTap}
          onRetryLoadMoreSearch={() => void search.loadMoreSearch(true)}
        />
      )}

      {canShowResults && browse.browseViewMode === 'stack' && (
        <RecipesStackView
          stackVisibleRecipes={browse.stackVisibleRecipes}
          visibleRecipesCount={browse.visibleRecipes.length}
          currentRecipe={browse.currentRecipe}
          globalIndex={browse.globalIndex}
          displayTotal={browse.displayTotal}
          stackRenderVersion={search.stackRenderVersion}
          searchActive={search.searchActive}
          searchLoading={search.searchLoading}
          searchLoadingMore={search.searchLoadingMore}
          searchLoadMoreError={search.searchLoadMoreError}
          searchIndex={search.searchIndex}
          hasNextSearchCursor={Boolean(search.searchData?.nextCursor)}
          isEndCard={browse.isEndCard}
          isWrappingToEnd={browse.isWrappingToEnd}
          failedNavigation={browse.failedNavigation}
          onSwipeRight={browse.handleSwipeRight}
          onSwipeLeft={browse.handleSwipeLeft}
          onStackCardTap={planningTarget.handleStackCardTap}
          onRetryPageNavigation={(page, last) => void browse.navigatePage(page, last)}
          onToggleIndividualCuration={browse.handleIndividualToggleDiscoverable}
          onRetryLoadMoreSearch={() => void search.loadMoreSearch(true)}
        />
      )}
    </div>
  );
}
