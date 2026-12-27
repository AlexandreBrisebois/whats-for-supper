import type { Recipe } from '@/lib/api/recipes';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LocaleProvider } from '@/components/common/LocaleProvider';
import { setLocale } from '@/locales';
import { RecipeDetailSheet } from './RecipeDetailSheet';

vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));

const mockGetRecipe = vi.fn();
const mockGetIngredientProjection = vi.fn();
const mockGetIngredientPreview = vi.fn();
const mockUpdateRecipe = vi.fn();

vi.mock('@/lib/api/recipes', () => ({
  getRecipe: (...args: unknown[]) => mockGetRecipe(...args),
  getIngredientProjection: (...args: unknown[]) => mockGetIngredientProjection(...args),
  getIngredientPreview: (...args: unknown[]) => mockGetIngredientPreview(...args),
  getRecipeShareBundle: vi.fn(),
  downloadRecipeBundleFile: vi.fn(),
  updateRecipe: (...args: unknown[]) => mockUpdateRecipe(...args),
  deleteRecipe: vi.fn(),
  getRecipeImportStatus: vi.fn(),
  uploadRecipeOriginal: vi.fn(),
  regenerateHero: vi.fn(),
  saveRecipeImportIssue: vi.fn(),
  resolveRecipeImportIssue: vi.fn(),
}));

const mockAddToast = vi.fn(() => 'toast-1');
const mockRemoveToast = vi.fn();
const mockUiState = { addToast: mockAddToast, removeToast: mockRemoveToast };

vi.mock('@/store/uiStore', () => ({
  useUiStore: (selector: (state: typeof mockUiState) => unknown) => selector(mockUiState),
}));

const mockFamilyState = {
  familySettings: { family_goto: { items: [] } },
  familyMembers: [],
  loadGoTo: vi.fn().mockResolvedValue(undefined),
  saveGoTo: vi.fn(),
  locale: undefined,
};

vi.mock('@/store/familyStore', () => ({
  useFamilyStore: (selector?: (state: Record<string, unknown>) => unknown) =>
    typeof selector === 'function' ? selector(mockFamilyState) : mockFamilyState,
}));

vi.mock('@/lib/imageUtils', () => ({
  getImageUrl: (value: string | null | undefined) => value ?? '',
}));

const recipeId = '550e8400-e29b-41d4-a716-446655440222';

function makeRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    id: recipeId,
    name: 'Weeknight Pasta',
    description: 'Simple supper',
    imageUrl: '',
    totalTime: 'PT25M',
    canReimport: false,
    finishedDishIndex: -1,
    isReady: true,
    ingredients: ['200 g pasta'],
    servings: 4,
    recipeInstructions: ['Cook pasta.'],
    rating: 0,
    isVegetarian: false,
    sourceType: 'synthesized',
    imageCount: 0,
    mealTypes: ['Supper'],
    focuses: null,
    ...overrides,
  };
}

function renderSheet(locale: 'en' | 'fr' = 'en') {
  setLocale(locale);
  return render(
    <LocaleProvider>
      <RecipeDetailSheet
        recipeId={recipeId}
        onClose={vi.fn()}
        onUseForDay={vi.fn().mockResolvedValue(undefined)}
      />
    </LocaleProvider>
  );
}

async function openEditMode(locale: 'en' | 'fr' = 'en') {
  const settingsBtn = await screen.findByTestId('action-gear-menu');
  fireEvent.click(settingsBtn);
  const editName = locale === 'fr' ? 'Modifier' : 'Edit';
  const editBtn = await screen.findByRole('button', { name: editName });
  fireEvent.click(editBtn);
  await screen.findByTestId('recipe-edit-name-input');
}

describe('RecipeDetailSheet focus editing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
    mockGetIngredientProjection.mockResolvedValue(null);
    mockGetIngredientPreview.mockResolvedValue(null);
  });

  it('initializes focus chips from persisted focuses and empty for null', async () => {
    mockGetRecipe.mockResolvedValueOnce(makeRecipe({ focuses: ['fish', 'pasta'] }));
    const { unmount } = renderSheet('en');
    await openEditMode();

    expect(screen.getByTestId('recipe-edit-focus-pill-beef')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('recipe-edit-focus-pill-poultry')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('recipe-edit-focus-pill-pork')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('recipe-edit-focus-pill-fish')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('recipe-edit-focus-pill-pasta')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    unmount();
    window.sessionStorage.clear();

    mockGetRecipe.mockResolvedValueOnce(makeRecipe({ focuses: null }));
    renderSheet('en');
    await openEditMode();
    for (const focus of ['beef', 'poultry', 'pork', 'fish', 'pasta']) {
      expect(screen.getByTestId(`recipe-edit-focus-pill-${focus}`)).toHaveAttribute(
        'aria-pressed',
        'false'
      );
    }
  });

  it('submits updated focuses on save and omits focuses when unchanged on unclassified null recipe', async () => {
    const unclassified = makeRecipe({ focuses: null });
    mockGetRecipe.mockResolvedValueOnce(unclassified);
    mockUpdateRecipe.mockResolvedValueOnce({ ...unclassified, name: 'Renamed Pasta' });

    const { unmount } = renderSheet('en');
    await openEditMode();
    fireEvent.change(screen.getByTestId('recipe-edit-name-input'), {
      target: { value: 'Renamed Pasta' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    expect(mockUpdateRecipe.mock.calls[0]?.[1]).not.toHaveProperty('focuses');
    unmount();
    window.sessionStorage.clear();

    mockUpdateRecipe.mockClear();
    mockGetRecipe.mockResolvedValueOnce(unclassified);
    mockUpdateRecipe.mockResolvedValueOnce({ ...unclassified, focuses: ['pork'] });
    renderSheet('en');
    await openEditMode();
    fireEvent.click(screen.getByTestId('recipe-edit-focus-pill-pork'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    expect(mockUpdateRecipe.mock.calls[0]?.[1]).toMatchObject({ focuses: ['pork'] });
  });

  it('sends explicit empty array when clearing all previously saved focus chips', async () => {
    const initial = makeRecipe({ focuses: ['beef'] });
    mockGetRecipe.mockResolvedValueOnce(initial);
    mockUpdateRecipe.mockResolvedValueOnce({ ...initial, focuses: [] });

    renderSheet('en');
    await openEditMode();
    fireEvent.click(screen.getByTestId('recipe-edit-focus-pill-beef'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    expect(mockUpdateRecipe.mock.calls[0]?.[1]).toMatchObject({ focuses: [] });
  });

  it('clears and disables meat and fish chips when vegetarian is toggled on while keeping pasta operable', async () => {
    const initial = makeRecipe({ focuses: ['fish', 'pasta'], isVegetarian: false });
    mockGetRecipe.mockResolvedValueOnce(initial);
    mockUpdateRecipe.mockResolvedValueOnce({
      ...initial,
      isVegetarian: true,
      focuses: ['pasta'],
    });

    renderSheet('en');
    await openEditMode();
    fireEvent.click(screen.getByTestId('recipe-edit-vegetarian-toggle'));

    for (const nonVeg of ['beef', 'poultry', 'pork', 'fish']) {
      const chip = screen.getByTestId(`recipe-edit-focus-pill-${nonVeg}`);
      expect(chip).toBeDisabled();
      expect(chip).toHaveAttribute('aria-pressed', 'false');
    }
    const pastaChip = screen.getByTestId('recipe-edit-focus-pill-pasta');
    expect(pastaChip).not.toBeDisabled();
    expect(pastaChip).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    expect(mockUpdateRecipe.mock.calls[0]?.[1]).toMatchObject({
      isVegetarian: true,
      focuses: ['pasta'],
    });
  });

  it('renders localized EN and FR focus labels', async () => {
    mockGetRecipe.mockResolvedValueOnce(makeRecipe({ focuses: [] }));
    const { unmount } = renderSheet('en');
    await openEditMode();
    expect(screen.getByTestId('recipe-edit-focus-pill-beef')).toHaveTextContent('Beef');
    expect(screen.getByTestId('recipe-edit-focus-pill-poultry')).toHaveTextContent('Poultry');
    expect(screen.getByTestId('recipe-edit-focus-pill-pork')).toHaveTextContent('Pork');
    expect(screen.getByTestId('recipe-edit-focus-pill-fish')).toHaveTextContent('Fish');
    expect(screen.getByTestId('recipe-edit-focus-pill-pasta')).toHaveTextContent('Pasta');
    unmount();
    window.sessionStorage.clear();

    mockGetRecipe.mockResolvedValueOnce(makeRecipe({ focuses: [] }));
    renderSheet('fr');
    await openEditMode('fr');
    expect(screen.getByTestId('recipe-edit-focus-pill-beef')).toHaveTextContent('Bœuf');
    expect(screen.getByTestId('recipe-edit-focus-pill-poultry')).toHaveTextContent('Volaille');
    expect(screen.getByTestId('recipe-edit-focus-pill-pork')).toHaveTextContent('Porc');
    expect(screen.getByTestId('recipe-edit-focus-pill-fish')).toHaveTextContent('Poisson');
    expect(screen.getByTestId('recipe-edit-focus-pill-pasta')).toHaveTextContent('Pâtes');
  });
});
