import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { UnifiedRecipesPage, mocks, resetRecipesPageTestState } from './page.test-helpers';
import { LocaleProvider } from '@/components/common/LocaleProvider';

describe('RecipesPage', () => {
  beforeEach(resetRecipesPageTestState);
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('parallelizes library-summary and initial recipes requests at offset 0', async () => {
    mocks.setSearchParams('');
    let resolveSummary!: (value: { data: { total: number } }) => void;
    mocks.librarySummaryGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve;
        })
    );

    render(<UnifiedRecipesPage />);

    await waitFor(() => expect(mocks.librarySummaryGet).toHaveBeenCalledTimes(1));
    expect(mocks.recipesGet).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSummary({ data: { total: 1 } });
    });
  });

  it('opens ordinary Recipes in collapsed Explore after its library summary', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.librarySummaryGet).toHaveBeenCalledTimes(1);
    const summaryOrder = mocks.librarySummaryGet.mock.invocationCallOrder[0];
    const recipesOrder = mocks.recipesGet.mock.invocationCallOrder[0];
    expect(summaryOrder).toBeDefined();
    expect(recipesOrder).toBeDefined();
    if (summaryOrder === undefined || recipesOrder === undefined) return;
    expect(summaryOrder).toBeLessThan(recipesOrder);
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recipe-search-input')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /search/i })).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    expect(screen.queryByTestId('stack-toggle-discoverable')).not.toBeInTheDocument();
    const toolbar = [
      'recipes-search-disclosure',
      'mobile-filters-button',
      'recipes-sort-toggle',
      'recipes-add-capture',
      'browse-view-stack',
      'browse-view-list',
      'recycle-bin-entry',
    ].map((id) => screen.getByTestId(id));
    const [firstToolbarItem] = toolbar;
    expect(firstToolbarItem).toBeDefined();
    if (!firstToolbarItem) return;
    expect(toolbar.map((element) => element.compareDocumentPosition(firstToolbarItem))).toEqual([
      0, 2, 2, 2, 2, 2, 2,
    ]);
    expect(screen.queryByTestId('browse-all-exit')).not.toBeInTheDocument();
  });

  it('defaults Sort to alphabetical (order=alphabetical), toggles to Smart Sort (order=explore), and persists browseSortMode', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers(
      [{ id: 'member-1', name: 'Alex', browseViewMode: 'list', browseSortMode: 'alphabetical' }],
      'member-1'
    );

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ order: 'alphabetical' }),
      })
    );
    const sortButton = screen.getByTestId('recipes-sort-toggle');
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(sortButton);

    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).toHaveBeenCalledWith('member-1', {
      browseSortMode: 'smart',
    });
    await waitFor(() =>
      expect(mocks.recipesGet).toHaveBeenLastCalledWith(
        expect.objectContaining({
          queryParameters: expect.objectContaining({ order: 'explore' }),
        })
      )
    );
  });

  it('defaults text search to non-persisted smart mode, toggles without persisting, and restores preference on clear', async () => {
    mocks.setSearchParams('focus=search');
    mocks.setFamilyMembers(
      [{ id: 'member-1', name: 'Alex', browseViewMode: 'list', browseSortMode: 'alphabetical' }],
      'member-1'
    );

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    const sortButton = screen.getByTestId('recipes-sort-toggle');
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    const input = screen.getByTestId('recipe-search-input');
    fireEvent.change(input, { target: { value: 'pasta' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'pasta',
        order: 'explore',
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();

    fireEvent.click(sortButton);

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(2));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'pasta',
        order: 'alphabetical',
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();

    fireEvent.click(sortButton);

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(3));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: 'pasta',
        order: 'explore',
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('recipes-clear-search'));

    await waitFor(() => expect(sortButton).toHaveAttribute('aria-pressed', 'false'));
    expect(mocks.updateMemberPreferences).not.toHaveBeenCalled();
  });

  it('sends active sort order on filter-only search and re-runs and persists when Sort is toggled', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers(
      [{ id: 'member-1', name: 'Alex', browseViewMode: 'list', browseSortMode: 'alphabetical' }],
      'member-1'
    );

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    const sortButton = screen.getByTestId('recipes-sort-toggle');
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-quick'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(1));
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: '',
        order: 'alphabetical',
        filters: expect.objectContaining({ quickOnly: true }),
      })
    );
    expect(sortButton).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(sortButton);

    await waitFor(() => expect(mocks.searchRecipes).toHaveBeenCalledTimes(2));
    expect(sortButton).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.updateMemberPreferences).toHaveBeenCalledWith('member-1', {
      browseSortMode: 'smart',
    });
    expect(mocks.searchRecipes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: '',
        order: 'explore',
        filters: expect.objectContaining({ quickOnly: true }),
      })
    );
  });

  it('navigates to /capture?returnTo=/recipes when + Add is clicked', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    fireEvent.click(screen.getByTestId('recipes-add-capture'));
    expect(mocks.push).toHaveBeenCalledWith('/capture?returnTo=/recipes');
  });

  it('defaults library presentation to list (limit 12) when member has no saved stack preference', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: null }], 'member-1');

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(mocks.recipesGet).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({
          limit: 12,
          order: 'alphabetical',
          discoverableOnly: false,
        }),
      })
    );
    expect(screen.getByTestId('browse-view-list')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('stack-card-front')).not.toBeInTheDocument();
  });

  it('defaults to list when no member is selected and honors explicit stack when saved', async () => {
    mocks.setSearchParams('');
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: 'stack' }], null);

    const view = render(<UnifiedRecipesPage />);
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('browse-view-list')).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ limit: 12 }),
      })
    );

    view.unmount();
    mocks.recipesGet.mockClear();
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', browseViewMode: 'stack' }], 'member-1');

    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('browse-view-stack')).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.recipesGet).toHaveBeenLastCalledWith(
      expect.objectContaining({
        queryParameters: expect.objectContaining({ limit: 20 }),
      })
    );
  });

  it('renders French UI labels when LocaleProvider has preferredLanguage fr and localStorage is empty', async () => {
    localStorage.clear();
    mocks.setSearchParams('');
    mocks.setFamilyMembers([{ id: 'member-1', name: 'Alex', preferredLanguage: 'fr' }], 'member-1');

    await act(async () => {
      render(
        <LocaleProvider>
          <UnifiedRecipesPage />
        </LocaleProvider>
      );
    });

    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('recipes-search-disclosure')).toHaveAttribute(
      'aria-label',
      'Rechercher'
    );
    expect(screen.getByTestId('mobile-filters-button')).toHaveAttribute('aria-label', 'Filtres');
    expect(screen.getByTestId('recipes-sort-toggle')).toHaveAttribute('aria-label', 'Tri : A–Z');
    expect(screen.getByTestId('recipes-add-capture')).toHaveAttribute(
      'aria-label',
      'Ajouter une recette'
    );
    expect(screen.getByTestId('browse-view-stack')).toHaveAttribute(
      'aria-label',
      'Afficher les fiches de recettes'
    );
    expect(screen.getByTestId('browse-view-list')).toHaveAttribute(
      'aria-label',
      'Afficher la liste des recettes'
    );
  });
});
