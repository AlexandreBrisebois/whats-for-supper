'use client';

import React, { useSyncExternalStore } from 'react';
import {
  ArrowDownAZ,
  Grid3X3,
  Layers3,
  ListFilter,
  Plus,
  Recycle,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { BrowseSortMode, BrowseViewMode } from './recipesSearchHelpers';

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

interface RecipesToolbarAndSearchProps {
  addToDay: string | null;
  weekOffset: string | null;
  urlPlanningDayLabel: string | null;
  planningCalendarError: boolean;
  onRetryPlanningCalendar: () => void;
  onCancelPlanningMode: () => void;
  hostingBanner?: {
    status: 'idle' | 'loading' | 'ready' | 'locked' | 'notFound' | 'error';
    title: string;
    dateLabel: string;
    backLabel: string;
    onBack: () => void;
    onCancel: () => void;
    onRetry?: () => void;
  } | null;
  searchActive: boolean;
  searchControlsExpanded: boolean;
  browseViewMode: BrowseViewMode;
  browseSortMode: BrowseSortMode;
  query: string;
  placeholderSuggestion: string | null;
  appliedCount: number;
  searchTriggerRef: React.RefObject<HTMLButtonElement | null>;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  filtersTriggerRef: React.RefObject<HTMLButtonElement | null>;
  recycleTriggerRef: React.RefObject<HTMLButtonElement | null>;
  onToggleSearchControls: () => void;
  onToggleSortMode: () => void;
  onAddRecipe: () => void;
  onChangeViewMode: (mode: BrowseViewMode) => void;
  onOpenRecycleBin: () => void;
  onSearchQueryChange: (value: string) => void;
  onSearchInputKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onOpenFilters: () => void;
  onClearSearch: () => void;
}

export function RecipesToolbarAndSearch({
  addToDay,
  weekOffset,
  urlPlanningDayLabel,
  planningCalendarError,
  onRetryPlanningCalendar,
  onCancelPlanningMode,
  hostingBanner,
  searchActive,
  searchControlsExpanded,
  browseViewMode,
  browseSortMode,
  query,
  placeholderSuggestion,
  appliedCount,
  searchTriggerRef,
  searchInputRef,
  filtersTriggerRef,
  recycleTriggerRef,
  onToggleSearchControls,
  onToggleSortMode,
  onAddRecipe,
  onChangeViewMode,
  onOpenRecycleBin,
  onSearchQueryChange,
  onSearchInputKeyDown,
  onOpenFilters,
  onClearSearch,
}: RecipesToolbarAndSearchProps) {
  const { locale } = useLocale();
  const isClient = useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot);
  const hasActiveTextSearch = Boolean(query.trim());

  return (
    <>
      {hostingBanner ? (
        <div
          data-testid="hosting-add-dish-banner"
          className="relative z-10 mx-4 sm:mx-6 mt-3 mb-1 flex min-h-12 flex-wrap items-center gap-2 rounded-2xl border border-sunlight-line bg-ochre-100 px-4 py-1 text-ink-body shadow-sm"
        >
          <p className="min-w-0 flex-1 py-1 font-heading text-sm font-bold text-sunlight-ink">
            {hostingBanner.status === 'locked'
              ? tWithVars(
                  'hostingHost.dishesLocked',
                  'Menu ideas for {{title}} are locked.',
                  {
                    title: hostingBanner.title,
                  },
                  locale
                )
              : hostingBanner.status === 'notFound'
                ? t(
                    'hostingHost.occasionNotFound',
                    'This hosting occasion could not be found.',
                    locale
                  )
                : hostingBanner.status === 'error'
                  ? t(
                      'hostingHost.occasionLoadError',
                      'Could not load this hosting occasion.',
                      locale
                    )
                  : hostingBanner.status === 'loading'
                    ? t('hostingHost.loadingOccasion', 'Loading hosting occasion…', locale)
                    : tWithVars(
                        'hostingHost.addingToBanner',
                        'Adding to {{title}} · {{date}}',
                        {
                          title: hostingBanner.title,
                          date: hostingBanner.dateLabel,
                        },
                        locale
                      )}
          </p>
          {hostingBanner.status === 'error' && hostingBanner.onRetry && (
            <Button
              type="button"
              variant="primary"
              size="md"
              className="max-w-full whitespace-normal text-center"
              onClick={hostingBanner.onRetry}
            >
              {t('hostingHost.tryAgain', 'Try again', locale)}
            </Button>
          )}
          {hostingBanner.status === 'locked' || hostingBanner.status === 'notFound' ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              data-testid="hosting-add-dish-back"
              className="max-w-full whitespace-normal text-center"
              onClick={hostingBanner.onBack}
            >
              {hostingBanner.backLabel}
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="md"
              data-testid="hosting-add-dish-cancel"
              className="max-w-full whitespace-normal text-center"
              onClick={hostingBanner.onCancel}
            >
              {t('hostingHost.cancel', 'Cancel', locale)}
            </Button>
          )}
        </div>
      ) : (
        addToDay !== null &&
        weekOffset !== null && (
          <div
            data-testid="planning-mode-banner"
            className="relative z-10 mx-4 sm:mx-6 mt-3 mb-1 flex min-h-12 flex-wrap items-center gap-2 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-0 text-ink-body shadow-sm"
          >
            <p className="min-w-0 flex-1 py-1 font-heading text-sm font-bold text-hearth-ink">
              {urlPlanningDayLabel
                ? tWithVars(
                    'recipes.choosingForDay',
                    'Choosing for {{day}}',
                    {
                      day: urlPlanningDayLabel,
                    },
                    locale
                  )
                : tWithVars(
                    'recipes.choosingForDayNum',
                    'Choosing for Day {{day}}',
                    {
                      day: Number(addToDay) + 1,
                    },
                    locale
                  )}
            </p>
            {planningCalendarError && (
              <Button
                type="button"
                variant="primary"
                size="md"
                className="max-w-full whitespace-normal text-center"
                onClick={onRetryPlanningCalendar}
              >
                {t('common.retry', 'Retry', locale)}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="md"
              data-testid="planning-mode-cancel"
              className="max-w-full whitespace-normal text-center"
              onClick={onCancelPlanningMode}
            >
              {t('recipes.cancel', 'Cancel', locale)}
            </Button>
          </div>
        )
      )}

      <div className="relative z-10 flex flex-wrap items-center justify-end px-1.5 sm:px-6 pt-2 pb-1 shrink-0 gap-1">
        <div className="mr-auto flex items-center gap-1">
          <button
            ref={searchTriggerRef}
            type="button"
            aria-label={
              hasActiveTextSearch && !searchControlsExpanded
                ? t('recipes.searchActiveShowControls', 'Search active; show controls', locale)
                : t('recipes.search', 'Search', locale)
            }
            aria-expanded={searchControlsExpanded}
            aria-controls="recipes-search-controls"
            data-testid="recipes-search-disclosure"
            onClick={onToggleSearchControls}
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full border shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
              searchControlsExpanded
                ? 'bg-terracotta-50 border-hearth-line text-hearth-ink'
                : 'bg-white border-chrome-line text-ink-muted'
            }`}
          >
            <Search size={20} aria-hidden="true" />
            {hasActiveTextSearch && !searchControlsExpanded && (
              <span
                data-testid="recipes-search-active-marker"
                aria-hidden="true"
                className="absolute ml-7 -mt-7 h-2.5 w-2.5 rounded-full bg-hearth-fill"
              />
            )}
          </button>

          <button
            ref={filtersTriggerRef}
            type="button"
            data-testid="mobile-filters-button"
            onClick={onOpenFilters}
            aria-label={
              appliedCount > 0
                ? tWithVars(
                    'recipes.filtersActiveCount',
                    'Filters, {{count}} active',
                    {
                      count: appliedCount,
                    },
                    locale
                  )
                : t('recipes.filters', 'Filters', locale)
            }
            className={`relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full border shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
              appliedCount > 0
                ? 'bg-terracotta-50 border-hearth-line text-hearth-ink'
                : 'bg-white border-chrome-line text-ink-muted'
            }`}
          >
            <ListFilter size={20} aria-hidden="true" />
            {appliedCount > 0 && (
              <span
                data-testid="mobile-filters-count"
                aria-hidden="true"
                className="absolute top-0 right-0 flex h-5 min-w-5 items-center justify-center rounded-full bg-hearth-fill px-1 text-xs font-bold leading-none text-cream-100"
              >
                {appliedCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="recipes-sort-toggle"
            aria-pressed={browseSortMode === 'smart'}
            aria-label={
              browseSortMode === 'smart'
                ? t('recipes.sortSmart', 'Smart Sort', locale)
                : t('recipes.sortAlphabetical', 'Sort: A–Z', locale)
            }
            title={
              browseSortMode === 'smart'
                ? t('recipes.sortSmart', 'Smart Sort', locale)
                : t('recipes.sortAlphabetical', 'Sort: A–Z', locale)
            }
            onClick={onToggleSortMode}
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full border shadow-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
              browseSortMode === 'smart'
                ? 'bg-sage-50 border-garden-line text-garden-ink'
                : 'bg-white border-chrome-line text-ink-muted'
            }`}
          >
            {browseSortMode === 'smart' ? (
              <Sparkles size={20} aria-hidden="true" />
            ) : (
              <ArrowDownAZ size={20} aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="recipes-add-capture"
            aria-label={t('recipes.addRecipe', 'Add recipe', locale)}
            title={t('recipes.addRecipe', 'Add recipe', locale)}
            onClick={onAddRecipe}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-hearth-fill text-cream-100 shadow-sm transition-transform active:scale-95 motion-reduce:transform-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <Plus size={20} aria-hidden="true" />
          </button>

          <div className="flex h-[50px] shrink-0 rounded-full bg-white border border-charcoal/8 p-0 shadow-sm backdrop-blur-sm">
            <button
              type="button"
              data-testid="browse-view-stack"
              aria-label={t('recipes.showCards', 'Show recipe cards', locale)}
              aria-pressed={browseViewMode === 'stack'}
              onClick={() => onChangeViewMode('stack')}
              className={`flex h-12 items-center justify-center min-w-12 gap-1 rounded-full px-1 text-xs font-black uppercase transition-all ${
                browseViewMode === 'stack' ? 'bg-sage/20 text-garden-ink' : 'text-ink-muted'
              }`}
            >
              <Layers3 className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="browse-view-list"
              aria-label={t('recipes.showList', 'Show recipe list', locale)}
              aria-pressed={browseViewMode === 'list'}
              onClick={() => onChangeViewMode('list')}
              className={`flex h-12 items-center justify-center min-w-12 gap-1 rounded-full px-1 text-xs font-black uppercase transition-all ${
                browseViewMode === 'list' ? 'bg-sage/20 text-garden-ink' : 'text-ink-muted'
              }`}
            >
              <Grid3X3 className="h-4 w-4" />
            </button>
          </div>

          <button
            ref={recycleTriggerRef}
            type="button"
            data-testid="recycle-bin-entry"
            aria-label={t('recipes.recycleBin', 'Recycle Bin', locale)}
            onClick={onOpenRecycleBin}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white text-ink-muted shadow-sm border border-charcoal/8 backdrop-blur-sm hover:bg-white active:scale-95 transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <Recycle size={20} />
          </button>
        </div>
      </div>

      {isClient && searchControlsExpanded && (
        <div id="recipes-search-controls" className="relative z-10 px-4 pt-1 pb-2">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                aria-hidden="true"
                size={20}
                className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink-muted"
              />
              <input
                ref={searchInputRef}
                data-testid="recipe-search-input"
                aria-label={t('recipes.search', 'Search', locale)}
                placeholder={
                  placeholderSuggestion ||
                  t('recipes.searchPlaceholderFallback', "Try 'Chicken' or 'Quick'…", locale)
                }
                value={query}
                onChange={(event) => onSearchQueryChange(event.target.value)}
                onKeyDown={onSearchInputKeyDown}
                className="min-h-12 w-full rounded-full border border-chrome-line bg-white/85 pl-12 pr-4 text-ink-body shadow-sm placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none focus:ring-2 focus:ring-terracotta/40"
              />
            </div>
            {searchActive && (
              <button
                type="button"
                data-testid="recipes-clear-search"
                aria-label={t('recipes.clearSearchAndBrowse', 'Clear search and browse', locale)}
                title={t('recipes.clearSearchAndBrowse', 'Clear search and browse', locale)}
                onClick={onClearSearch}
                className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body shadow-sm transition hover:bg-charcoal/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                <X size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
