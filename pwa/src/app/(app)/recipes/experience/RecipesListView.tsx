'use client';

import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { RecipeCardPlaceholder } from '@/components/recipes/RecipeCardPlaceholder';
import { RecipeImportIssueBadge } from '@/components/recipes/RecipeImportIssueBadge';
import { Button } from '@/components/ui/button';
import type { RecipeDto } from '@/lib/api/generated/models/index';
import { formatRecipeTime } from '@/lib/duration';
import { getVersionedHeroUrl, useHeroMediaStore } from '@/store/heroMediaStore';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

interface RecipesListViewProps {
  visibleRecipes: RecipeDto[];
  searchActive: boolean;
  hasSearchData: boolean;
  isPrefetching: boolean;
  searchLoadingMore: boolean;
  searchLoadMoreError: boolean;
  listScrollContainerRef: React.RefObject<HTMLDivElement | null>;
  listSentinelRef: React.RefObject<HTMLDivElement | null>;
  onListScroll: (event: React.UIEvent<HTMLDivElement>) => void;
  onCardTap: (recipeId: string) => void;
  onRetryLoadMoreSearch: () => void;
}

export function RecipesListView({
  visibleRecipes,
  searchActive,
  hasSearchData,
  isPrefetching,
  searchLoadingMore,
  searchLoadMoreError,
  listScrollContainerRef,
  listSentinelRef,
  onListScroll,
  onCardTap,
  onRetryLoadMoreSearch,
}: RecipesListViewProps) {
  const { locale } = useLocale();
  const heroRevisions = useHeroMediaStore((s) => s.revisions);
  const [failedHeroIds, setFailedHeroIds] = useState<Record<string, boolean>>({});

  return (
    <div
      ref={listScrollContainerRef}
      data-testid="browse-list-scroll-container"
      onScroll={onListScroll}
      className="w-full max-w-6xl flex-1 min-h-0 overflow-y-auto px-1 pb-8"
    >
      {searchActive && hasSearchData && (
        <h2 className="mb-3 font-heading text-lg font-bold text-ink-muted">
          {t('recipes.results', 'Results', locale)}
        </h2>
      )}
      <div
        data-testid="browse-list-grid"
        className="grid grid-cols-2 min-[1024px]:grid-cols-3 gap-3 sm:gap-4"
      >
        {visibleRecipes.map((recipe) => (
          <button
            type="button"
            key={recipe.id}
            data-testid="browse-list-recipe-card"
            data-recipe-id={recipe.id}
            onClick={() => onCardTap(recipe.id!)}
            style={{ contentVisibility: 'auto', containIntrinsicSize: '240px 280px' }}
            className="group flex flex-col justify-start items-stretch overflow-hidden rounded-lg bg-white/95 text-left shadow-sm border border-charcoal/8 transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body focus:ring-2 focus:ring-ochre focus:ring-offset-2"
          >
            <div className="relative aspect-[4/3] bg-sage/10 overflow-hidden">
              {recipe.heroSource === 'none' ||
              !recipe.imageUrl ||
              (recipe.id && failedHeroIds[recipe.id]) ? (
                <RecipeCardPlaceholder />
              ) : (
                <img
                  src={getVersionedHeroUrl(
                    searchActive ? recipe.imageUrl : `/api/recipes/${recipe.id}/hero`,
                    recipe.id ? heroRevisions[recipe.id.toLowerCase()] : undefined
                  )}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onError={() => {
                    if (recipe.id) {
                      setFailedHeroIds((prev) => ({ ...prev, [recipe.id!]: true }));
                    }
                  }}
                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                />
              )}
              {recipe.importIssue?.status && (
                <div className="absolute left-2 top-2">
                  <RecipeImportIssueBadge status={recipe.importIssue.status} />
                </div>
              )}
            </div>
            <div className="p-3">
              <p className="line-clamp-2 text-sm font-black leading-tight text-ink-body">
                {recipe.name}
              </p>
              <p className="mt-1 text-xs font-semibold text-ink-muted">
                {tWithVars(
                  'common.readyIn',
                  'READY IN {{time}}',
                  {
                    time: formatRecipeTime(recipe.totalTime, locale),
                  },
                  locale
                )}
              </p>
            </div>
          </button>
        ))}
      </div>
      <div ref={listSentinelRef} className="h-20 w-full" aria-hidden="true" />
      {isPrefetching && (
        <div className="flex justify-center py-4">
          <Loader2 className="animate-spin motion-reduce:animate-none text-hearth-ink" size={28} />
        </div>
      )}
      {searchActive && searchLoadingMore && (
        <p role="status">{t('recipes.loadingMore', 'Loading more…', locale)}</p>
      )}
      {searchActive && searchLoadMoreError && (
        <div
          role="alert"
          data-testid="search-load-more-error"
          className="mt-3 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-center text-sm text-ink-body shadow-sm"
        >
          <p className="font-medium text-hearth-ink">
            {t('recipes.searchFailed', 'Could not load recipes. Try again.', locale)}
          </p>
          <Button
            type="button"
            variant="primary"
            size="md"
            data-testid="search-load-more-retry"
            className="max-w-full whitespace-normal text-center"
            onClick={onRetryLoadMoreSearch}
          >
            {t('common.retry', 'Retry', locale)}
          </Button>
        </div>
      )}
    </div>
  );
}
