import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { UnifiedRecipesPage, mocks, resetRecipesPageTestState } from './page.test-helpers';

describe('RecipesPage — search and filters', () => {
  beforeEach(resetRecipesPageTestState);
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not let delayed detail focus restoration steal a newly focused filter', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    const front = await screen.findByTestId('stack-card-front');
    front.focus();
    fireEvent.click(screen.getByTestId('unit-stack-detail'));
    await screen.findByTestId('recipe-detail-sheet');
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    try {
      fireEvent.click(screen.getByTestId('action-close-sheet'));
      await waitFor(() =>
        expect(screen.queryByTestId('recipe-detail-sheet')).not.toBeInTheDocument()
      );
      const filter = screen.getByTestId('mobile-filters-button');
      filter.focus();
      expect(filter).toHaveFocus();
      await act(async () => {
        for (const callback of frames.splice(0)) callback(performance.now());
      });
      expect(filter).toHaveFocus();
    } finally {
      raf.mockRestore();
    }
  });

  it('keeps detail on the front card without an added action row in Explore', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    await screen.findByTestId('stack-card-front');
    expect(screen.queryByTestId('stack-navigation-actions')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('unit-stack-detail'));
    expect(await screen.findByTestId('recipe-detail-sheet')).toBeInTheDocument();
    expect(mocks.getRecipe).toHaveBeenCalledWith('11111111-1111-1111-1111-111111111111');
  });

  it('opens a recognizable Search field and counts only applied scope and filters', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    const input = screen.getByTestId('recipe-search-input');
    expect(input).toHaveAttribute('placeholder', "Try 'Chicken' or 'Quick'…");
    expect(input.parentElement?.querySelector('.lucide-search')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters');

    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-goto'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByRole('button', { name: 'Discovery' }));
    fireEvent.click(screen.getByTestId('mobile-filter-quick'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 3 active');
  });

  it('shows a modest Results heading only for a populated Search list', async () => {
    mocks.setSearchParams('');
    await act(async () => render(<UnifiedRecipesPage />));
    fireEvent.click(screen.getByTestId('browse-view-list'));
    expect(screen.queryByRole('heading', { name: 'Results' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
    fireEvent.keyDown(screen.getByTestId('recipe-search-input'), { key: 'Enter' });
    await waitFor(() => expect(screen.getAllByTestId('browse-list-recipe-card')).toHaveLength(2));
    expect(screen.getByRole('heading', { name: 'Results' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('browse-view-stack'));
    expect(screen.queryByRole('heading', { name: 'Results' })).not.toBeInTheDocument();
  });

  it('searches from Explore and shows ordered results in stack and list without another POST', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    await waitFor(() => expect(screen.getByTestId('recipe-search-input')).toHaveFocus());
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByTestId('recipe-search-input'), { target: { value: 'chicken' } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(mocks.searchRecipes).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'chicken' })
      );
      expect(screen.getByTestId('stack-card-front')).toHaveTextContent('Chicken Soup');
      const postCount = mocks.searchRecipes.mock.calls.length;
      fireEvent.click(screen.getByTestId('browse-view-list'));
      expect(screen.getAllByTestId('browse-list-recipe-card')).toHaveLength(2);
      expect(screen.getAllByTestId('browse-list-recipe-card')[0]).toHaveTextContent('Chicken Soup');
      expect(mocks.searchRecipes).toHaveBeenCalledTimes(postCount);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Filters drafts separate in Explore', async () => {
    mocks.setSearchParams('');
    await act(async () => {
      render(<UnifiedRecipesPage />);
    });
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    fireEvent.click(screen.getByTestId('mobile-filter-goto'));
    fireEvent.click(screen.getByTestId('mobile-filter-apply'));
    await waitFor(() => expect(mocks.recipesGet).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('recipes-search-disclosure'));
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    expect(screen.getByRole('button', { name: 'GOTO' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Discovery' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('stack-toggle-discoverable')).not.toBeInTheDocument();
    expect(screen.getByTestId('mobile-filters-button')).toHaveAccessibleName('Filters, 1 active');
    fireEvent.click(screen.getByTestId('mobile-filters-button'));
    expect(screen.getByRole('button', { name: 'Discovery' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(mocks.searchRecipes).not.toHaveBeenCalled();
  });
});
