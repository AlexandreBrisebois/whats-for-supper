import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecipeSearchRequestDto_orderObject } from '@/lib/api/generated/models/index';
import type { RecipeSearchResponse } from '@/lib/api/recipes';
import { useRecipesSearchExecution } from './useRecipesSearchExecution';

const mocks = vi.hoisted(() => ({
  searchRecipes: vi.fn(),
}));

vi.mock('@/lib/api/recipes', () => ({
  searchRecipes: (...args: unknown[]) => mocks.searchRecipes(...args),
}));

function makeSearchResponse(
  ids: string[],
  overrides: Partial<RecipeSearchResponse> = {}
): RecipeSearchResponse {
  return {
    results: ids.map((id) => ({
      id,
      name: `Recipe ${id}`,
      isDiscoverable: false,
    })),
    nextCursor: null,
    resultPath: 'search',
    ...overrides,
  } as RecipeSearchResponse;
}

describe('useRecipesSearchExecution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderExecution(
    overrides: Partial<Parameters<typeof useRecipesSearchExecution>[0]> = {}
  ) {
    return renderHook(
      (props: Parameters<typeof useRecipesSearchExecution>[0]) => useRecipesSearchExecution(props),
      {
        initialProps: {
          isDiscoverableOnly: false,
          gotoOnly: false,
          weekOffset: '1',
          addToDay: '3',
          browseViewMode: 'stack' as const,
          browseSortMode: 'alphabetical' as const,
          ...overrides,
        },
      }
    );
  }

  it('executes runSearch with resolved order and scope, and ignores stale generations', async () => {
    let resolveFirst!: (val: RecipeSearchResponse) => void;
    const firstPromise = new Promise<RecipeSearchResponse>((resolve) => {
      resolveFirst = resolve;
    });
    const secondResponse = makeSearchResponse(['r-2']);

    mocks.searchRecipes.mockReturnValueOnce(firstPromise).mockResolvedValueOnce(secondResponse);

    const { result } = renderExecution();

    let firstRun!: Promise<void>;
    act(() => {
      firstRun = result.current.runSearch('pasta');
    });

    expect(result.current.searchActive).toBe(true);
    expect(result.current.searchLoading).toBe(true);
    expect(mocks.searchRecipes).toHaveBeenCalledWith(
      expect.objectContaining({
        query: 'pasta',
        limit: 12,
        order: RecipeSearchRequestDto_orderObject.Explore,
        weekOffset: 1,
        dayIndex: 3,
        filters: { discoverableOnly: false, gotoOnly: false },
      })
    );

    await act(async () => {
      await result.current.runSearch('tacos');
    });

    await act(async () => {
      resolveFirst(makeSearchResponse(['r-1']));
      await firstRun;
    });

    expect(result.current.searchData?.results.map((r) => r.id)).toEqual(['r-2']);
    expect(result.current.searchLoading).toBe(false);
  });

  it('sets searchError on failed runSearch', async () => {
    mocks.searchRecipes.mockRejectedValueOnce(new Error('network'));

    const { result } = renderExecution();

    await act(async () => {
      await result.current.runSearch('soup');
    });

    expect(result.current.searchError).toBe(true);
    expect(result.current.searchLoading).toBe(false);
  });

  it('toggles text search sort mode only when text search is active', async () => {
    mocks.searchRecipes.mockResolvedValue(makeSearchResponse(['r-1']));
    const { result } = renderExecution();

    await act(async () => {
      await result.current.toggleTextSearchSortMode();
    });
    expect(mocks.searchRecipes).not.toHaveBeenCalled();

    act(() => {
      result.current.setQuery('curry');
    });
    await act(async () => {
      await result.current.runSearch('curry');
    });

    expect(result.current.isTextSearchActive).toBe(true);
    expect(result.current.effectiveSortMode).toBe('smart');

    await act(async () => {
      await result.current.toggleTextSearchSortMode();
    });

    expect(result.current.effectiveSortMode).toBe('alphabetical');
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        order: RecipeSearchRequestDto_orderObject.Alphabetical,
      })
    );
  });

  it('reruns active search for a new sort mode', async () => {
    mocks.searchRecipes.mockResolvedValue(makeSearchResponse(['r-1']));
    const { result } = renderExecution();

    await act(async () => {
      await result.current.rerunForSortMode('smart');
    });
    expect(mocks.searchRecipes).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.runSearch('');
    });
    await act(async () => {
      await result.current.rerunForSortMode('smart');
    });

    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        order: RecipeSearchRequestDto_orderObject.Explore,
      })
    );
  });

  it('loads more search results, deduplicates ids, and advances stack index', async () => {
    mocks.searchRecipes
      .mockResolvedValueOnce(
        makeSearchResponse(['r-1', 'r-2'], { nextCursor: 'cursor-1', resultPath: 'browse' })
      )
      .mockResolvedValueOnce(
        makeSearchResponse(['r-2', 'r-3'], { nextCursor: null, resultPath: 'browse' })
      );

    const { result } = renderExecution({ browseViewMode: 'stack' });

    await act(async () => {
      await result.current.runSearch('salad');
    });

    await act(async () => {
      await result.current.loadMoreSearch();
    });

    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        continuationToken: 'cursor-1',
        limit: 24,
      })
    );
    expect(result.current.searchData?.results.map((r) => r.id)).toEqual(['r-1', 'r-2', 'r-3']);
    expect(result.current.searchIndex).toBe(2);
  });

  it('restarts search once on 409 expired cursor and supports retry after failure', async () => {
    mocks.searchRecipes
      .mockResolvedValueOnce(makeSearchResponse(['r-1'], { nextCursor: 'cursor-1' }))
      .mockRejectedValueOnce({ status: 409 })
      .mockRejectedValueOnce(new Error('restart failed'))
      .mockResolvedValueOnce(makeSearchResponse(['r-fresh']));

    const { result } = renderExecution();

    await act(async () => {
      await result.current.runSearch('bread');
    });

    await act(async () => {
      await result.current.loadMoreSearch();
    });

    expect(result.current.searchLoadMoreError).toBe(true);

    // Non-retry call is ignored while searchLoadMoreError is true
    await act(async () => {
      await result.current.loadMoreSearch(false);
    });
    expect(mocks.searchRecipes).toHaveBeenCalledTimes(3);

    // Retry uses fresh search because lastContinuationExpiredRef is true
    await act(async () => {
      await result.current.loadMoreSearch(true);
    });

    expect(result.current.searchLoadMoreError).toBe(false);
    expect(result.current.searchData?.results.map((r) => r.id)).toEqual(['r-fresh']);
  });

  it('deactivates and resets search state via deactivate* and resetAllSearchState', async () => {
    mocks.searchRecipes.mockResolvedValue(makeSearchResponse(['r-1']));
    const { result } = renderExecution();

    act(() => {
      result.current.setQuery('cake');
      result.current.setActiveFilters({ maxTime: 30 } as never);
    });
    await act(async () => {
      await result.current.runSearch('cake');
    });
    expect(result.current.getSubmittedSearchRequest()).not.toBeNull();

    act(() => {
      result.current.deactivateSearchFromUrlSync();
    });
    expect(result.current.searchActive).toBe(false);
    expect(result.current.searchData).toBeNull();
    expect(result.current.getSubmittedSearchRequest()).toBeNull();

    await act(async () => {
      await result.current.runSearch('cake');
    });
    act(() => {
      result.current.deactivateSearchFromFilterApply();
    });
    expect(result.current.searchActive).toBe(false);
    expect(result.current.searchData).toBeNull();
    expect(result.current.searchLoading).toBe(false);
    expect(result.current.searchError).toBe(false);
    expect(result.current.getSubmittedSearchRequest()).toBeNull();

    await act(async () => {
      await result.current.runSearch('cake');
    });
    act(() => {
      result.current.deactivateInlineSearch(true);
    });
    expect(result.current.searchActive).toBe(false);
    expect(result.current.getSubmittedSearchRequest()).toBeNull();

    await act(async () => {
      await result.current.runSearch('cake');
    });
    act(() => {
      result.current.resetAllSearchState();
    });
    expect(result.current.query).toBe('');
    expect(result.current.activeFilters).toEqual({});
    expect(result.current.activePreferences).toEqual({});
    expect(result.current.searchActive).toBe(false);
  });

  it('schedules and clears debounced search callbacks', () => {
    vi.useFakeTimers();
    const { result } = renderExecution();
    const spy = vi.fn();

    act(() => {
      result.current.scheduleDebouncedSearch(spy, 300);
      result.current.clearSearchDebounce();
    });

    vi.advanceTimersByTime(500);
    expect(spy).not.toHaveBeenCalled();

    act(() => {
      result.current.scheduleDebouncedSearch(spy, 300);
    });
    vi.advanceTimersByTime(300);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('updates isDiscoverable in searchData.results via updateSearchResultDiscoverable', async () => {
    mocks.searchRecipes.mockResolvedValueOnce(makeSearchResponse(['r-1', 'r-2']));
    const { result } = renderExecution();

    await act(async () => {
      await result.current.runSearch('soup');
    });

    act(() => {
      result.current.updateSearchResultDiscoverable('r-2', true);
    });

    expect(result.current.searchData?.results.find((r) => r.id === 'r-2')?.isDiscoverable).toBe(
      true
    );
    expect(result.current.searchData?.results.find((r) => r.id === 'r-1')?.isDiscoverable).toBe(
      false
    );
  });
});
