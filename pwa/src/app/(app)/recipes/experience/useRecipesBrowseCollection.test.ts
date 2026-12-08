import { act, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import type { RecipeDto } from '@/lib/api/generated/models/index';
import type { RecipeSearchResponse } from '@/lib/api/recipes';
import { useBrowseStackStore } from '@/store/browseStackStore';
import { useFamilyStore } from '@/store/familyStore';
import { useBrowseViewModeState, useRecipesBrowseCollection } from './useRecipesBrowseCollection';

const mocks = vi.hoisted(() => ({
  updateRecipe: vi.fn(),
  pagination: {
    recipes: [] as RecipeDto[],
    currentIndex: 0,
    setCurrentIndex: vi.fn(),
    totalCount: 0,
    isEndCard: false,
    setIsEndCard: vi.fn(),
    isPrefetching: false,
    isInitialLoading: false,
    loadError: false,
    isWrappingToEnd: false,
    historyRestartRequired: false,
    stackPage: 1,
    failedNavigation: null as { page: number; last: boolean } | null,
    isNavigationPending: vi.fn(() => false),
    fetchLibraryData: vi.fn(),
    navigatePage: vi.fn(),
    handleListScroll: vi.fn(),
  },
}));

vi.mock('@/lib/api/recipes', () => ({
  updateRecipe: (...args: unknown[]) => mocks.updateRecipe(...args),
}));

vi.mock('./useRecipesBrowsePagination', () => ({
  useRecipesBrowsePagination: () => mocks.pagination,
}));

function makeRecipes(ids: string[]): RecipeDto[] {
  return ids.map((id) => ({
    id,
    name: `Recipe ${id}`,
    isDiscoverable: false,
  })) as RecipeDto[];
}

describe('useBrowseViewModeState & useRecipesBrowseCollection', () => {
  const loadFamilyMembers = vi.fn().mockResolvedValue(undefined);
  const updateMemberPreferences = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
    useBrowseStackStore.getState().reset();
    useShellBootstrapStore.setState({ status: 'ready' } as never);
    useFamilyStore.setState({
      familyMembers: [
        {
          id: 'member-1',
          name: 'Alex',
          browseViewMode: 'stack',
          browseSortMode: 'smart',
        } as never,
      ],
      selectedFamilyMemberId: 'member-1',
      gotoMembershipVersion: 1,
      loadFamilyMembers,
      updateMemberPreferences,
    } as never);

    mocks.pagination.recipes = makeRecipes(['r-1', 'r-2', 'r-3']);
    mocks.pagination.currentIndex = 0;
    mocks.pagination.totalCount = 30;
    mocks.pagination.stackPage = 1;
    mocks.pagination.isInitialLoading = false;
    mocks.pagination.loadError = false;
    mocks.pagination.isNavigationPending.mockReturnValue(false);
    mocks.updateRecipe.mockResolvedValue({});
  });

  function renderCollection(
    overrides: Partial<Parameters<typeof useRecipesBrowseCollection>[0]> = {}
  ) {
    const viewModeState = {
      browseViewMode: 'stack' as const,
      browseSortMode: 'smart' as const,
      selectedFamilyMemberId: 'member-1',
      gotoMembershipVersion: 1,
      setBrowseViewModeOverride: vi.fn(),
      setBrowseSortModeOverride: vi.fn(),
      updateMemberPreferences,
    };

    const props: Parameters<typeof useRecipesBrowseCollection>[0] = {
      viewModeState,
      isDiscoverableOnly: false,
      gotoOnly: false,
      browseRefreshVersion: 0,
      searchActive: false,
      searchData: null,
      searchIndex: 0,
      setSearchIndex: vi.fn(),
      loadMoreSearch: vi.fn().mockResolvedValue(undefined),
      bumpStackRenderVersion: vi.fn(),
      listScrollContainerRef: React.createRef<HTMLDivElement>(),
      listSentinelRef: React.createRef<HTMLDivElement>(),
      ...overrides,
    };

    return {
      props,
      ...renderHook(
        (hookProps: Parameters<typeof useRecipesBrowseCollection>[0]) =>
          useRecipesBrowseCollection(hookProps),
        { initialProps: props }
      ),
    };
  }

  it('reads member browseViewMode and browseSortMode and loads family members when empty', async () => {
    useFamilyStore.setState({
      familyMembers: [],
      selectedFamilyMemberId: 'member-1',
      loadFamilyMembers,
    } as never);

    const { result } = renderHook(() => useBrowseViewModeState());

    await waitFor(() => {
      expect(loadFamilyMembers).toHaveBeenCalledTimes(1);
    });
    expect(result.current.browseViewMode).toBe('list');
    expect(result.current.browseSortMode).toBe('alphabetical');

    act(() => {
      result.current.setBrowseViewModeOverride({ memberId: 'member-1', mode: 'stack' });
      result.current.setBrowseSortModeOverride({ memberId: 'member-1', mode: 'smart' });
    });

    expect(result.current.browseViewMode).toBe('stack');
    expect(result.current.browseSortMode).toBe('smart');
  });

  it('derives visibleRecipes, currentRecipe, globalIndex, displayTotal, and stackVisibleRecipes in browse mode', () => {
    mocks.pagination.currentIndex = 1;
    mocks.pagination.stackPage = 2;
    const { result } = renderCollection();

    expect(result.current.visibleRecipes).toHaveLength(3);
    expect(result.current.currentRecipe?.id).toBe('r-2');
    expect(result.current.globalIndex).toBe(21);
    expect(result.current.displayTotal).toBe(30);
    expect(result.current.stackVisibleRecipes.map((r) => r.id)).toEqual(['r-2', 'r-3']);
    expect(result.current.isEmpty).toBe(false);
  });

  it('deduplicates searchData results and computes search-mode indices when searchActive is true', () => {
    const searchData = {
      results: [
        { id: 's-1', name: 'One', isDiscoverable: true, importIssueStatus: 'failed' },
        { id: 's-1', name: 'Duplicate', isDiscoverable: true },
        { id: 's-2', name: 'Two', isDiscoverable: false },
      ],
      nextCursor: null,
    } as unknown as RecipeSearchResponse;

    const { result } = renderCollection({
      searchActive: true,
      searchData,
      searchIndex: 1,
    });

    expect(result.current.visibleRecipes.map((r) => r.id)).toEqual(['s-1', 's-2']);
    expect(result.current.visibleRecipes[0]?.importIssue).toEqual({ status: 'failed' });
    expect(result.current.currentRecipe?.id).toBe('s-2');
    expect(result.current.globalIndex).toBe(1);
    expect(result.current.displayTotal).toBe(2);
    expect(result.current.cursor.activeOffset).toBe(1);
    expect(result.current.cursor.canSwipeLeft).toBe(false);
    expect(result.current.cursor.canSwipeRight).toBe(true);
  });

  it('handles swipe left/right in both browse mode and search mode', () => {
    // Browse mode: advance index, then navigatePage at end
    mocks.pagination.currentIndex = 0;
    const { result, rerender } = renderCollection();

    act(() => {
      result.current.handleSwipeLeft();
    });
    expect(mocks.pagination.setCurrentIndex).toHaveBeenCalledWith(1);

    act(() => {
      result.current.handleSwipeRight();
    });
    expect(mocks.pagination.navigatePage).toHaveBeenCalledWith(2, true);

    // Search mode: advance searchIndex or loadMoreSearch at end
    const setSearchIndex = vi.fn();
    const loadMoreSearch = vi.fn().mockResolvedValue(undefined);
    rerender({
      viewModeState: {
        browseViewMode: 'stack',
        browseSortMode: 'smart',
        selectedFamilyMemberId: 'member-1',
        gotoMembershipVersion: 1,
        setBrowseViewModeOverride: vi.fn(),
        setBrowseSortModeOverride: vi.fn(),
        updateMemberPreferences,
      },
      isDiscoverableOnly: false,
      gotoOnly: false,
      browseRefreshVersion: 0,
      searchActive: true,
      searchData: {
        results: [{ id: 's-1' }, { id: 's-2' }],
        nextCursor: 'next-1',
      } as unknown as RecipeSearchResponse,
      searchIndex: 1,
      setSearchIndex,
      loadMoreSearch,
      bumpStackRenderVersion: vi.fn(),
      listScrollContainerRef: React.createRef<HTMLDivElement>(),
      listSentinelRef: React.createRef<HTMLDivElement>(),
    });

    act(() => {
      result.current.handleSwipeLeft();
    });
    expect(loadMoreSearch).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleSwipeRight();
    });
    expect(setSearchIndex).toHaveBeenCalledWith(0);

    // Search mode does not wrap at index 0 or at end without nextCursor
    rerender({
      viewModeState: {
        browseViewMode: 'stack',
        browseSortMode: 'smart',
        selectedFamilyMemberId: 'member-1',
        gotoMembershipVersion: 1,
        setBrowseViewModeOverride: vi.fn(),
        setBrowseSortModeOverride: vi.fn(),
        updateMemberPreferences,
      },
      isDiscoverableOnly: false,
      gotoOnly: false,
      browseRefreshVersion: 0,
      searchActive: true,
      searchData: {
        results: [{ id: 's-1' }],
        nextCursor: null,
      } as unknown as RecipeSearchResponse,
      searchIndex: 0,
      setSearchIndex,
      loadMoreSearch,
      bumpStackRenderVersion: vi.fn(),
      listScrollContainerRef: React.createRef<HTMLDivElement>(),
      listSentinelRef: React.createRef<HTMLDivElement>(),
    });

    expect(result.current.cursor.canSwipeLeft).toBe(false);
    expect(result.current.cursor.canSwipeRight).toBe(false);
    act(() => {
      result.current.handleSwipeLeft();
      result.current.handleSwipeRight();
    });
    expect(setSearchIndex).toHaveBeenCalledTimes(1);
    expect(loadMoreSearch).toHaveBeenCalledTimes(1);
  });

  it('persists view mode and sort mode changes and rolls back on failure', async () => {
    updateMemberPreferences.mockRejectedValueOnce(new Error('save failed'));
    const { result, props } = renderCollection();

    act(() => {
      result.current.handleViewModeChange('list');
    });

    expect(props.viewModeState.setBrowseViewModeOverride).toHaveBeenCalledWith({
      memberId: 'member-1',
      mode: 'list',
    });
    expect(props.setSearchIndex).toHaveBeenCalledWith(0);

    await waitFor(() => {
      expect(props.viewModeState.setBrowseViewModeOverride).toHaveBeenLastCalledWith({
        memberId: 'member-1',
        mode: 'stack',
      });
    });

    updateMemberPreferences.mockRejectedValueOnce(new Error('save failed'));
    let returnedSort: string | undefined;
    act(() => {
      returnedSort = result.current.handleSortModeToggle();
    });
    expect(returnedSort).toBe('alphabetical');
    expect(props.bumpStackRenderVersion).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(props.viewModeState.setBrowseSortModeOverride).toHaveBeenLastCalledWith({
        memberId: 'member-1',
        mode: 'smart',
      });
    });
  });

  it('updates browseStackStore and search results on handleIndividualToggleDiscoverable', async () => {
    useBrowseStackStore.getState().setRecipes(makeRecipes(['r-1', 'r-2']));
    const updateSearchResultDiscoverable = vi.fn();
    const { result } = renderCollection({
      searchActive: true,
      updateSearchResultDiscoverable,
    });

    await act(async () => {
      await result.current.handleIndividualToggleDiscoverable('r-1', true);
    });

    expect(mocks.updateRecipe).toHaveBeenCalledWith('r-1', { isDiscoverable: true });
    expect(useBrowseStackStore.getState().recipes.find((r) => r.id === 'r-1')?.isDiscoverable).toBe(
      true
    );
    expect(updateSearchResultDiscoverable).toHaveBeenCalledWith('r-1', true);
  });
});
