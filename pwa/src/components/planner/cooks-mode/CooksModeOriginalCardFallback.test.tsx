import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Recipe } from '@/lib/api/recipes';
import { CooksModeOriginalCardFallback } from './CooksModeOriginalCardFallback';

function makeRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    id: 'r-1',
    name: 'Grandma Pie',
    description: '',
    imageUrl: '',
    totalTime: '',
    rating: 0,
    sourceType: 'photos',
    canReimport: false,
    imageCount: 2,
    finishedDishIndex: 0,
    isReady: true,
    ...overrides,
  };
}

describe('CooksModeOriginalCardFallback', () => {
  it('renders View Original and Add ingredients & steps without extraction jargon for photo/PDF cards', () => {
    const onOpenOriginals = vi.fn();
    const onOpenDetails = vi.fn();

    render(
      <CooksModeOriginalCardFallback
        recipe={makeRecipe({ imageCount: 2, sourceUrl: null })}
        onOpenOriginals={onOpenOriginals}
        onOpenDetails={onOpenDetails}
      />
    );

    expect(screen.getByTestId('cooks-mode-original-card-fallback')).toBeInTheDocument();
    expect(screen.queryByText(/extraction in progress/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('cooks-mode-fallback-view-original'));
    expect(onOpenOriginals).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('cooks-mode-fallback-add-details'));
    expect(onOpenDetails).toHaveBeenCalledTimes(1);
  });

  it('opens sourceUrl in a new tab when there are no saved original images', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const onOpenOriginals = vi.fn();
    const onOpenDetails = vi.fn();

    render(
      <CooksModeOriginalCardFallback
        recipe={makeRecipe({
          sourceType: 'url',
          imageCount: 0,
          sourceUrl: 'https://example.com/pie',
        })}
        onOpenOriginals={onOpenOriginals}
        onOpenDetails={onOpenDetails}
      />
    );

    fireEvent.click(screen.getByTestId('cooks-mode-fallback-view-original'));
    expect(openSpy).toHaveBeenCalledWith(
      'https://example.com/pie',
      '_blank',
      'noopener,noreferrer'
    );
    expect(onOpenOriginals).not.toHaveBeenCalled();

    openSpy.mockRestore();
  });
});
