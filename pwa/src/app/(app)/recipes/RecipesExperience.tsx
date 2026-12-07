'use client';

import React, { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { BackgroundBlobs } from '@/components/ui/BackgroundBlobs';
import { displayHostingTitle, formatHostingShortDate } from '@/lib/api/hosting';
import { t } from '@/locales';
import { RecipesBrowseResults } from './experience/RecipesBrowseResults';
import { RecipesModalsHost } from './experience/RecipesModalsHost';
import { RecipesToolbarAndSearch } from './experience/RecipesToolbarAndSearch';
import {
  useBrowseViewModeState,
  useRecipesBrowseCollection,
} from './experience/useRecipesBrowseCollection';
import { useRecipesPlanningTarget } from './experience/useRecipesPlanningTarget';
import { useRecipesSearchController } from './experience/useRecipesSearchController';
import { useRecipesSlotAssignment } from './experience/useRecipesSlotAssignment';

// ---------------------------------------------------------------------------
// Canonical Recipes collection controller.
// ---------------------------------------------------------------------------

export default function RecipesExperience() {
  return (
    <React.Suspense fallback={null}>
      <RecipesContent />
    </React.Suspense>
  );
}

function RecipesContent() {
  const searchParams = useSearchParams();
  const [isTrashOpen, setIsTrashOpen] = useState(false);

  const recipesViewportRef = useRef<HTMLDivElement | null>(null);
  const listScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const listSentinelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const filtersTriggerRef = useRef<HTMLButtonElement | null>(null);
  const recycleTriggerRef = useRef<HTMLButtonElement | null>(null);

  const planningTarget = useRecipesPlanningTarget(searchParams);
  const viewModeState = useBrowseViewModeState();

  const search = useRecipesSearchController({
    searchParams,
    entryContext: planningTarget.entryContext,
    entryContextKey: planningTarget.entryContextKey,
    detailRecipeId: planningTarget.detailRecipeId,
    browseViewMode: viewModeState.browseViewMode,
    browseSortMode: viewModeState.browseSortMode,
    searchInputRef,
    searchTriggerRef,
    filtersTriggerRef,
    listScrollContainerRef,
  });

  const browse = useRecipesBrowseCollection({
    viewModeState,
    isDiscoverableOnly: search.isDiscoverableOnly,
    gotoOnly: search.gotoOnly,
    browseRefreshVersion: search.browseRefreshVersion,
    searchActive: search.searchActive,
    searchData: search.searchData,
    searchIndex: search.searchIndex,
    setSearchIndex: search.setSearchIndex,
    loadMoreSearch: search.loadMoreSearch,
    bumpStackRenderVersion: search.bumpStackRenderVersion,
    recipesViewportRef,
    listScrollContainerRef,
    listSentinelRef,
  });

  const slotAssignment = useRecipesSlotAssignment({
    planningTarget,
    reviewDuplicateParam: searchParams.get('reviewDuplicate'),
  });

  return (
    <div
      ref={recipesViewportRef}
      data-testid="browse-all-stack-container"
      className="relative flex h-[calc(100dvh-7.25rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] min-h-0 flex-col bg-cream overflow-x-hidden overflow-y-auto"
    >
      <BackgroundBlobs />

      <RecipesToolbarAndSearch
        addToDay={planningTarget.addToDay}
        weekOffset={planningTarget.weekOffset}
        urlPlanningDayLabel={planningTarget.urlPlanningDayLabel}
        planningCalendarError={planningTarget.planningCalendarError}
        onRetryPlanningCalendar={planningTarget.retryPlanningCalendar}
        onCancelPlanningMode={() => slotAssignment.router.push('/planner')}
        hostingBanner={
          planningTarget.isHostingAddDish
            ? {
                status: planningTarget.hostingLoadState,
                title: displayHostingTitle(planningTarget.hostingOverview?.title),
                dateLabel: formatHostingShortDate(planningTarget.hostingOverview?.supperDate),
                backLabel:
                  planningTarget.hostingLoadState === 'notFound'
                    ? t('hostingHost.backToPlanner', 'Back to Planner')
                    : t('hostingHost.backToHosting', 'Back to hosting'),
                onBack: () => slotAssignment.router.push(slotAssignment.hostingBackUrl),
                onCancel: () => slotAssignment.router.push(slotAssignment.hostingCancelUrl),
                onRetry: planningTarget.retryHostingOverview,
              }
            : null
        }
        searchActive={search.searchActive}
        searchControlsExpanded={search.searchControlsExpanded}
        browseViewMode={browse.browseViewMode}
        browseSortMode={search.effectiveSortMode}
        query={search.query}
        placeholderSuggestion={search.placeholderSuggestion}
        appliedCount={search.appliedCount}
        searchTriggerRef={searchTriggerRef}
        searchInputRef={searchInputRef}
        filtersTriggerRef={filtersTriggerRef}
        recycleTriggerRef={recycleTriggerRef}
        onToggleSearchControls={search.handleToggleSearchControls}
        onToggleSortMode={() => {
          if (search.isTextSearchActive) {
            void search.toggleTextSearchSortMode();
            return;
          }
          const nextSort = browse.handleSortModeToggle();
          void search.rerunForSortMode(nextSort);
        }}
        onAddRecipe={() => slotAssignment.router.push('/capture?returnTo=/recipes' as any)}
        onChangeViewMode={browse.handleViewModeChange}
        onOpenRecycleBin={() => setIsTrashOpen(true)}
        onSearchQueryChange={search.handleSearchQueryChange}
        onSearchInputKeyDown={search.handleSearchInputKeyDown}
        onOpenFilters={search.handleOpenFilters}
        onClearSearch={search.clearSearch}
      />

      <RecipesBrowseResults
        browse={browse}
        search={search}
        planningTarget={planningTarget}
        listScrollContainerRef={listScrollContainerRef}
        listSentinelRef={listSentinelRef}
      />

      <RecipesModalsHost
        browse={browse}
        search={search}
        planningTarget={planningTarget}
        slotAssignment={slotAssignment}
        isTrashOpen={isTrashOpen}
        onCloseTrash={() => setIsTrashOpen(false)}
      />
    </div>
  );
}
