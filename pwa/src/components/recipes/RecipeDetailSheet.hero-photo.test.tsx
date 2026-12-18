vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RecipeDetailSheet } from './RecipeDetailSheet';
import { useHeroMediaStore } from '@/store/heroMediaStore';
import { getImageUrl } from '@/lib/imageUtils';

const RECIPE_ID = '550e8400-e29b-41d4-a716-446655440111';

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

describe('RecipeDetailSheet hero photo viewer', () => {
  it('opens the viewer from the reading hero and closes it back to the same detail', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);
    await screen.findByTestId('recipe-detail-name');
    const opener = screen.getByTestId('detail-hero-photo-open');
    expect(opener).toHaveAccessibleName('View photo');

    fireEvent.click(opener);

    const viewer = screen.getByTestId('hero-photo-viewer');
    expect(within(viewer).getByRole('img')).toHaveAttribute(
      'src',
      getImageUrl(`/api/recipes/${RECIPE_ID}/hero`)
    );

    fireEvent.click(viewer);

    expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();
    expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent('Rigatoni Bolognese');
    expect(opener).toHaveFocus();
  });

  it('keeps the hero inert in edit mode while regenerate and camera stay operable', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);
    await screen.findByTestId('recipe-detail-name');

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));

    expect(screen.queryByTestId('detail-hero-photo-open')).toBeNull();
    expect(screen.getByTestId('hero-action-regenerate')).toBeEnabled();
    expect(screen.getByTestId('hero-action-camera')).toBeEnabled();
    expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();
  });

  it('offers no photo control when the hero image fails to load', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);
    fireEvent.error(await screen.findByRole('img', { name: 'Rigatoni Bolognese' }));

    expect(screen.queryByTestId('detail-hero-photo-open')).toBeNull();
  });

  it('keeps View Original acting on its own', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);
    await screen.findByTestId('recipe-detail-name');

    fireEvent.click(screen.getByTestId('action-view-original'));

    expect(screen.queryByTestId('hero-photo-viewer')).toBeNull();
    expect(screen.getByTestId('detail-hero-photo-open')).toBeInTheDocument();
  });

  it('shows the refreshed hero in place when hero_updated arrives while open', async () => {
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByTestId('detail-hero-photo-open'));

    act(() => {
      useHeroMediaStore.getState().applyHeroUpdated({
        recipeId: RECIPE_ID,
        etag: '"new-etag"',
        updatedAt: '2026-12-16T12:05:00Z',
      });
    });

    await waitFor(() =>
      expect(within(screen.getByTestId('hero-photo-viewer')).getByRole('img')).toHaveAttribute(
        'src',
        getImageUrl(`/api/recipes/${RECIPE_ID}/hero?v=new-etag`)
      )
    );
  });

  it('localizes the cue in French', async () => {
    mockLocale = 'fr';
    render(<RecipeDetailSheet recipeId={RECIPE_ID} onClose={vi.fn()} onUseForDay={vi.fn()} />);
    await screen.findByTestId('recipe-detail-name');

    expect(screen.getByTestId('detail-hero-photo-open')).toHaveAccessibleName('Voir la photo');
  });
});
