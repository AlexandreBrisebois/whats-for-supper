import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import type { RecipeDto } from '@/lib/api/generated/models/index';
import { useBrowseStackStore } from '@/store/browseStackStore';
import { useRecipesBrowsePagination } from './useRecipesBrowsePagination';

const mocks = vi.hoisted(() => ({
  librarySummaryGet: vi.fn(),
  recipesGet: vi.fn(),
  handleListScroll: vi.fn(),
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      recipes: {
        librarySummary: {
          get: (...args: unknown[]) => mocks.librarySummaryGet(...args),
        },
        get: (...args: unknown[]) => mocks.recipesGet(...args),
      },
    },
  },
}));

vi.mock('./useRecipesListInfiniteScroll', () => ({
  useRecipesListInfiniteScroll: () => ({
    handleListScroll: mocks.handleListScroll,
  }),
}));

function makeRecipes(ids: string[]): RecipeDto[] {
  return ids.map((id) => ({
    id,
    name: `Recipe ${id}`,
    isDiscoverable: false,
  })) as RecipeDto[];
}

describe('useRecipesBrowsePagination', () => {
  const bumpStackRenderVersion = vi.fn();
  const loadMoreSearch = vi.fn().mockResolvedValue(undefined);
  const listScrollContainerRef = React.createRef<HTMLDivElement>();
  const listSentinelRef = React.createRef<HTMLDivElement>();

  beforeEach(() => {
    vi.clearAllMocks();
    useBrowseStackStore.getState().reset();
    useShellBootstrapStore.setState({ status: 'ready' } as never);
    mocks.librarySummaryGet.mockResolvedValue({ data: { total: 40 } });
    mocks.recipesGet.mockResolvedValue({
      recipes: makeRecipes(['r-1', 'r-2']),
      pagination: { total: 40 },
      historyGeneration: 'hist-1',
    });
  });

  function renderPagination(
    overrides: Partial<Parameters<typeof useRecipesBrowsePagination>[0]> = {}
  ) {
    return renderHook(
      (props: Parameters<typeof useRecipesBrowsePagination>[0]) =>
        useRecipesBrowsePagination(props),
      {
        initialProps: {
          browseViewMode: 'stack' as const,
          browseSortMode: 'smart' as const,
          isDiscoverableOnly: false,
          gotoOnly: false,
          appliedGotoVersion: 0,
          browseRefreshVersion: 0,
          searchActive: false,
          loadMoreSearch,
          bumpStackRenderVersion,
          listScrollContainerRef,
          listSentinelRef,
          ...overrides,
        },
      }
    );
  }

  it('loads initial library summary and recipes when bootstrap is ready and search is inactive', async () => {
    const { result } = renderPagination();

    await waitFor(() => {
      expect(result.current.isInitialLoading).toBe(false);
    });

    expect(mocks.librarySummaryGet).toHaveBeenCalledTimes(1);
    expect(mocks.recipesGet).toHaveBeenCalledWith({
      queryParameters: expect.objectContaining({
        page: 1,
        limit: 20,
        discoverableOnly: false,
      }),
    });
    expect(result.current.recipes.map((r) => r.id)).toEqual(['r-1', 'r-2']);
    expect(result.current.totalCount).toBe(40);
    expect(result.current.loadError).toBe(false);
  });

  it('skips initial fetch when bootstrapStatus is loading or searchActive is true', async () => {
    useShellBootstrapStore.setState({ status: 'loading' } as never);
    const first = renderPagination();
    await Promise.resolve();
    expect(mocks.recipesGet).not.toHaveBeenCalled();
    first.unmount();

    useShellBootstrapStore.setState({ status: 'ready' } as never);
    renderPagination({ searchActive: true });
    await Promise.resolve();
    expect(mocks.recipesGet).not.toHaveBeenCalled();
  });

  it('sets loadError on initial fetch failure and prefetchFailed + historyRestartRequired on expired append', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.recipesGet.mockRejectedValueOnce(new Error('offline'));

    const { result } = renderPagination();
    await waitFor(() => {
      expect(result.current.loadError).toBe(true);
    });
    expect(result.current.isInitialLoading).toBe(false);

    mocks.recipesGet.mockResolvedValueOnce({
      recipes: makeRecipes(['r-1']),
      pagination: { total: 40 },
      historyGeneration: 'hist-1',
    });
    await act(async () => {
      await result.current.fetchLibraryData(1, false, false, true);
    });
    expect(result.current.loadError).toBe(false);

    mocks.recipesGet.mockRejectedValueOnce({ status: 409, code: 'history_expired' });
    await act(async () => {
      await result.current.fetchLibraryData(2, false, true);
    });

    expect(result.current.historyRestartRequired).toBe(true);
    consoleSpy.mockRestore();
  });

  it('navigates between stack pages, caches visited pages, and handles empty last page fallback', async () => {
    const page1 = makeRecipes(['p1-1', 'p1-2']);
    const page2 = makeRecipes(['p2-1', 'p2-2']);
    mocks.recipesGet.mockImplementation(
      ({ queryParameters }: { queryParameters: { page: number } }) => {
        if (queryParameters.page === 1) {
          return Promise.resolve({
            recipes: page1,
            pagination: { total: 60 },
            historyGeneration: 'hist-1',
          });
        }
        if (queryParameters.page === 3) {
          return Promise.resolve({ recipes: [], pagination: { total: 60 } });
        }
        return Promise.resolve({ recipes: page2, pagination: { total: 60 } });
      }
    );

    const { result } = renderPagination();
    await waitFor(() => {
      expect(result.current.isInitialLoading).toBe(false);
    });

    // Navigate to page 3 with last=true; page 3 is empty so it falls back to page 2 and selects last item
    await act(async () => {
      await result.current.navigatePage(3, true);
    });

    expect(result.current.stackPage).toBe(2);
    expect(result.current.recipes.map((r) => r.id)).toEqual(['p2-1', 'p2-2']);
    expect(result.current.currentIndex).toBe(1);
    expect(bumpStackRenderVersion).toHaveBeenCalledTimes(1);

    // Navigate back to cached page 1 without extra API call
    const callsBeforeCached = mocks.recipesGet.mock.calls.length;
    await act(async () => {
      await result.current.navigatePage(1, false);
    });
    expect(mocks.recipesGet).toHaveBeenCalledTimes(callsBeforeCached);
    expect(result.current.stackPage).toBe(1);
    expect(result.current.currentIndex).toBe(0);
  });

  it('records failedNavigation when navigatePage errors', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.librarySummaryGet.mockResolvedValue({ data: { total: 2 } });
    mocks.recipesGet.mockResolvedValueOnce({
      recipes: makeRecipes(['r-1', 'r-2']),
      pagination: { total: 2 },
      historyGeneration: 'hist-1',
    });
    const { result } = renderPagination();
    await waitFor(() => {
      expect(result.current.isInitialLoading).toBe(false);
    });

    mocks.recipesGet.mockRejectedValueOnce(new Error('network'));
    await act(async () => {
      await result.current.navigatePage(2, false);
    });

    expect(result.current.failedNavigation).toEqual({ page: 2, last: false });
    consoleSpy.mockRestore();
  });

  it('clamps currentIndex to valid bounds when recipes change', async () => {
    const { result } = renderPagination();
    await waitFor(() => {
      expect(result.current.isInitialLoading).toBe(false);
      expect(result.current.recipes).toHaveLength(2);
    });

    act(() => {
      result.current.setCurrentIndex(99);
    });

    await waitFor(() => {
      expect(result.current.currentIndex).toBe(1);
    });
  });

  it('prefetches next stack page when within 5 cards of end', async () => {
    const page1 = makeRecipes(Array.from({ length: 20 }, (_, i) => `r-${i}`));
    const page2 = makeRecipes(['r-20', 'r-21']);
    mocks.recipesGet
      .mockResolvedValueOnce({
        recipes: page1,
        pagination: { total: 40 },
        historyGeneration: 'hist-1',
      })
      .mockResolvedValueOnce({
        recipes: page2,
        pagination: { total: 40 },
      });

    const { result } = renderPagination();
    await waitFor(() => {
      expect(result.current.isInitialLoading).toBe(false);
    });

    act(() => {
      result.current.setCurrentIndex(16);
    });

    await waitFor(() => {
      expect(mocks.recipesGet).toHaveBeenCalledWith(
        expect.objectContaining({
          queryParameters: expect.objectContaining({ page: 2 }),
        })
      );
    });
  });
});
