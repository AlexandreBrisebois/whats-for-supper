vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getImageUrl } from '@/lib/imageUtils';
import { RecipeDetailSheet } from './RecipeDetailSheet';
import { RecipesListView } from '@/app/(app)/recipes/experience/RecipesListView';
import { RecipesStackView } from '@/app/(app)/recipes/experience/RecipesStackView';
import { useHeroMediaStore } from '@/store/heroMediaStore';
import type { RecipeDto } from '@/lib/api/generated/models/index';

const RECIPE_ID = '550e8400-e29b-41d4-a716-446655440111';
const OTHER_RECIPE_ID = '550e8400-e29b-41d4-a716-446655440222';

const mockGetRecipe = vi.fn();
const mockUploadRecipeOriginal = vi.fn();
const mockRegenerateHero = vi.fn();
const mockAddToast = vi.fn();
const mockRemoveToast = vi.fn();

vi.mock('@/lib/api/recipes', () => ({
  getRecipe: (...args: unknown[]) => mockGetRecipe(...args),
  getIngredientProjection: vi.fn(),
  getIngredientPreview: vi.fn(),
  getRecipeShareBundle: vi.fn(),
  downloadRecipeBundleFile: vi.fn(),
  updateRecipe: vi.fn(),
  deleteRecipe: vi.fn(),
  getRecipeImportStatus: vi.fn(),
  uploadRecipeOriginal: (...args: unknown[]) => mockUploadRecipeOriginal(...args),
  regenerateHero: (...args: unknown[]) => mockRegenerateHero(...args),
  saveRecipeImportIssue: vi.fn(),
  resolveRecipeImportIssue: vi.fn(),
  reindexRecipe: vi.fn(),
}));

let mockLocale: 'en' | 'fr' = 'en';
vi.mock('@/locales', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/locales')>();
  return {
    ...actual,
    getLocale: () => mockLocale,
    t: (key: string, value: string) => actual.t(key, value, mockLocale),
    tWithVars: (key: string, value: string, vars: Record<string, unknown>) =>
      actual.tWithVars(key, value, vars as Record<string, string | number>, mockLocale),
  };
});

vi.mock('@/store/uiStore', () => ({
  useUiStore: (
    selector: (state: {
      addToast: (...args: unknown[]) => string;
      removeToast: (...args: unknown[]) => void;
    }) => unknown
  ) => selector({ addToast: mockAddToast, removeToast: mockRemoveToast }),
}));

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector: (state: any) => unknown) =>
    selector({
      familyMembers: [],
      selectedFamilyMemberId: null,
      updateMemberPreferences: vi.fn(),
      familySettings: { family_goto: { items: [] } },
      loadGoTo: vi.fn().mockResolvedValue(undefined),
      saveGoTo: vi.fn(),
    }),
}));

function makeRecipe() {
  return {
    id: RECIPE_ID,
    name: 'Rigatoni Bolognese',
    description: 'Rich beef ragu.',
    imageUrl: `/api/recipes/${RECIPE_ID}/hero`,
    totalTime: 'PT35M',
    rating: 2,
    notes: null,
    isDiscoverable: true,
    ingredients: ['Rigatoni', 'Beef'],
    contentSchemaVersion: 2,
    contentRevision: 'r1',
    sourceType: 'photo',
    canReimport: true,
    imageCount: 1,
    finishedDishIndex: 0,
    sourceUrl: null,
    isReady: true,
    cuisineType: 'Italian',
    mealTypes: ['Supper'],
  };
}

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  mockLocale = 'en';
  useHeroMediaStore.getState().reset();
  mockGetRecipe.mockResolvedValue(makeRecipe());
  mockRegenerateHero.mockResolvedValue(undefined);
  mockUploadRecipeOriginal.mockResolvedValue(undefined);
});

afterEach(() => {
  useHeroMediaStore.getState().reset();
});

describe('RecipeDetailSheet queued hero refresh & hero_updated', () => {
  it('queues hero refresh, keeps current photo, disables trigger as Queued, keeps Cook & Plan enabled, and persists across close/reopen', async () => {
    const view = render(
      <RecipeDetailSheet
        recipeId={RECIPE_ID}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{
          onBeginPlanning: vi.fn(),
        }}
      />
    );

    const img = await screen.findByRole('img', { name: 'Rigatoni Bolognese' });
    expect(img).toHaveAttribute('src', getImageUrl(`/api/recipes/${RECIPE_ID}/hero`));

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));

    const regenBtn = screen.getByTestId('hero-action-regenerate');
    expect(regenBtn).toHaveAttribute('aria-label', 'Regenerate hero image');
    expect(regenBtn).toHaveAttribute('title', 'Regenerate hero image');

    await act(async () => {
      fireEvent.click(regenBtn);
    });

    expect(mockRegenerateHero).toHaveBeenCalledWith(RECIPE_ID);
    expect(screen.getByRole('img', { name: 'Rigatoni Bolognese' })).toBeVisible();
    expect(screen.getByTestId('hero-action-regenerate')).toBeDisabled();
    expect(screen.getByTestId('hero-action-regenerate')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByTestId('hero-action-regenerate')).toHaveTextContent('Queued');

    const banner = screen.getByTestId('hero-refresh-queued-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveTextContent('Hero refresh queued · Updates within 24h');

    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    expect(screen.getByTestId('hero-refresh-queued-banner')).toBeVisible();
    expect(screen.getByTestId('action-cooks-mode')).toBeEnabled();
    expect(screen.getByTestId('action-begin-planning')).toBeEnabled();

    view.unmount();

    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);

    await screen.findByTestId('recipe-detail-name');
    expect(screen.getByTestId('hero-refresh-queued-banner')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));
    expect(screen.getByTestId('hero-action-regenerate')).toBeDisabled();
  });

  it('shows inline alert when hero regeneration request rejects', async () => {
    mockRegenerateHero.mockRejectedValueOnce(new Error('Network error'));

    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);

    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('hero-action-regenerate'));
    });

    const alert = screen.getByTestId('hero-refresh-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent("Couldn't queue hero refresh. Try again.");
    expect(screen.getByRole('img', { name: 'Rigatoni Bolognese' })).toBeVisible();
    expect(screen.getByTestId('hero-action-regenerate')).toBeEnabled();
    expect(screen.queryByTestId('hero-refresh-queued-banner')).not.toBeInTheDocument();
  });

  it('shows queued banner on photo upload success and keeps upload error toast on failure', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);

    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));

    const input = await screen.findByLabelText('Take a photo for hero image');
    const file = new File(['photo'], 'dish.jpg', { type: 'image/jpeg' });

    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(mockUploadRecipeOriginal).toHaveBeenCalledWith(RECIPE_ID, file);
    expect(screen.getByTestId('hero-refresh-queued-banner')).toBeVisible();
    expect(screen.getByTestId('hero-action-regenerate')).toBeDisabled();
    expect(mockAddToast).not.toHaveBeenCalled();

    mockUploadRecipeOriginal.mockRejectedValueOnce(new Error('upload failed'));
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(mockAddToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'Failed to upload photo',
    });
  });

  it('updates image src, clears queued banner, and recovers a previously failed hero on hero_updated for this recipe only', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);

    const img = await screen.findByRole('img', { name: 'Rigatoni Bolognese' });
    fireEvent.error(img);
    expect(screen.queryByRole('img', { name: 'Rigatoni Bolognese' })).toBeNull();

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('hero-action-regenerate'));
    });
    expect(screen.getByTestId('hero-refresh-queued-banner')).toBeVisible();

    act(() => {
      useHeroMediaStore.getState().applyHeroUpdated({
        recipeId: OTHER_RECIPE_ID,
        etag: '"other-etag"',
        updatedAt: '2026-12-16T12:00:00Z',
      });
    });

    expect(screen.queryByRole('img', { name: 'Rigatoni Bolognese' })).toBeNull();
    expect(screen.getByTestId('hero-refresh-queued-banner')).toBeVisible();

    act(() => {
      useHeroMediaStore.getState().applyHeroUpdated({
        recipeId: RECIPE_ID,
        etag: '"new-etag"',
        updatedAt: '2026-12-16T12:05:00Z',
      });
    });

    await waitFor(() => {
      const recovered = screen.getByRole('img', { name: 'Rigatoni Bolognese' });
      expect(recovered).toHaveAttribute(
        'src',
        getImageUrl(`/api/recipes/${RECIPE_ID}/hero?v=new-etag`)
      );
    });
    expect(screen.queryByTestId('hero-refresh-queued-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('hero-action-regenerate')).toBeEnabled();
  });

  it('renders localized French labels and queued banner copy', async () => {
    mockLocale = 'fr';
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);

    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));

    const regenBtn = screen.getByTestId('hero-action-regenerate');
    expect(regenBtn).toHaveAttribute('aria-label', 'Régénérer l’image');
    expect(screen.getByTestId('hero-action-camera')).toHaveAttribute(
      'aria-label',
      'Prendre une nouvelle photo'
    );

    await act(async () => {
      fireEvent.click(regenBtn);
    });

    const banner = screen.getByTestId('hero-refresh-queued-banner');
    expect(banner).toHaveTextContent('Nouvelle image en file');
    expect(banner).toHaveTextContent('Mise à jour automatique d’ici 24 h');
    expect(screen.getByTestId('hero-action-regenerate')).toHaveTextContent('En file');
  });

  it('updates hero image src in RecipesListView and RecipesStackView on hero_updated without reload', () => {
    const recipes: RecipeDto[] = [
      {
        id: RECIPE_ID,
        name: 'Rigatoni Bolognese',
        imageUrl: `/api/recipes/${RECIPE_ID}/hero`,
        totalTime: 'PT35M',
      },
      {
        id: OTHER_RECIPE_ID,
        name: 'Green Salad',
        imageUrl: `/api/recipes/${OTHER_RECIPE_ID}/hero`,
        totalTime: 'PT10M',
      },
    ];

    const listScrollContainerRef = { current: null };
    const listSentinelRef = { current: null };

    render(
      <>
        <RecipesListView
          visibleRecipes={recipes}
          searchActive={false}
          hasSearchData={false}
          isPrefetching={false}
          searchLoadingMore={false}
          searchLoadMoreError={false}
          listScrollContainerRef={listScrollContainerRef}
          listSentinelRef={listSentinelRef}
          onListScroll={vi.fn()}
          onCardTap={vi.fn()}
          onRetryLoadMoreSearch={vi.fn()}
        />
        <RecipesStackView
          stackVisibleRecipes={[recipes[0]!]}
          visibleRecipesCount={1}
          currentRecipe={recipes[0]!}
          globalIndex={0}
          displayTotal={1}
          stackRenderVersion={0}
          searchActive={false}
          searchLoading={false}
          searchLoadingMore={false}
          searchLoadMoreError={false}
          searchIndex={0}
          hasNextSearchCursor={false}
          isEndCard={false}
          isWrappingToEnd={false}
          failedNavigation={null}
          onSwipeRight={vi.fn()}
          onSwipeLeft={vi.fn()}
          onStackCardTap={vi.fn()}
          onRetryPageNavigation={vi.fn()}
          onToggleIndividualCuration={vi.fn()}
          onRetryLoadMoreSearch={vi.fn()}
        />
      </>
    );

    act(() => {
      useHeroMediaStore.getState().applyHeroUpdated({
        recipeId: RECIPE_ID,
        etag: '"browse-rev"',
        updatedAt: '2026-12-16T12:10:00Z',
      });
    });

    const listCards = screen.getAllByTestId('browse-list-recipe-card');
    const firstImg = listCards[0]!.querySelector('img');
    const secondImg = listCards[1]!.querySelector('img');
    expect(firstImg).toHaveAttribute(
      'src',
      getImageUrl(`/api/recipes/${RECIPE_ID}/hero?v=browse-rev`)
    );
    expect(secondImg).toHaveAttribute('src', getImageUrl(`/api/recipes/${OTHER_RECIPE_ID}/hero`));

    const stackCard = screen.getByTestId('stack-card-front');
    const stackImg = stackCard.querySelector('img');
    expect(stackImg).toHaveAttribute(
      'src',
      getImageUrl(`/api/recipes/${RECIPE_ID}/hero?v=browse-rev`)
    );
  });
});
