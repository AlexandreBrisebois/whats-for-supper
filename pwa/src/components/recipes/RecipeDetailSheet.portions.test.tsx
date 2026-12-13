import { useWeekStore } from '@/store/weekStore';
import type { Recipe } from '@/lib/api/recipes';
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRecipeNotesStore } from '@/store/recipeNotesStore';
import { RecipeDetailSheet } from './RecipeDetailSheet';

const mockGetRecipe = vi.fn();
const mockGetIngredientProjection = vi.fn();
const mockGetIngredientPreview = vi.fn();
const mockGetRecipeShareBundle = vi.fn();
const mockDownloadRecipeBundleFile = vi.fn();
const mockUpdateRecipe = vi.fn();
const mockDeleteRecipe = vi.fn();
const mockGetRecipeImportStatus = vi.fn();
const mockUploadRecipeOriginal = vi.fn();
const mockRegenerateHero = vi.fn();
const mockSaveRecipeImportIssue = vi.fn();
const mockResolveRecipeImportIssue = vi.fn();
const mockAddToast = vi.fn();
const mockRemoveToast = vi.fn();
const mockSaveGoTo = vi.fn();
let mockGotoItems: any[] = [];

vi.mock('@/lib/api/recipes', () => ({
  getRecipe: (...args: unknown[]) => mockGetRecipe(...args),
  getIngredientProjection: (...args: unknown[]) => mockGetIngredientProjection(...args),
  getIngredientPreview: (...args: unknown[]) => mockGetIngredientPreview(...args),
  getRecipeShareBundle: (...args: unknown[]) => mockGetRecipeShareBundle(...args),
  downloadRecipeBundleFile: (...args: unknown[]) => mockDownloadRecipeBundleFile(...args),
  updateRecipe: (...args: unknown[]) => mockUpdateRecipe(...args),
  deleteRecipe: (...args: unknown[]) => mockDeleteRecipe(...args),
  getRecipeImportStatus: (...args: unknown[]) => mockGetRecipeImportStatus(...args),
  uploadRecipeOriginal: (...args: unknown[]) => mockUploadRecipeOriginal(...args),
  regenerateHero: (...args: unknown[]) => mockRegenerateHero(...args),
  saveRecipeImportIssue: (...args: unknown[]) => mockSaveRecipeImportIssue(...args),
  resolveRecipeImportIssue: (...args: unknown[]) => mockResolveRecipeImportIssue(...args),
}));

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, value: string) => value,
  tWithVars: (_key: string, value: string, vars: Record<string, unknown>) =>
    value.replace(/{{(\w+)}}/g, (_, key) => String(vars[key])),
}));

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
      familySettings: { family_goto: { items: mockGotoItems } },
      loadGoTo: vi.fn().mockResolvedValue(undefined),
      saveGoTo: mockSaveGoTo,
    }),
}));

vi.mock('@/lib/imageUtils', () => ({
  getImageUrl: (value: string | null | undefined) => value ?? '',
}));

// Group 5 behavior regressions; actual layout/material measurements belong to browser review.
const id = '550e8400-e29b-41d4-a716-446655440111';
const recipe: Recipe = {
  id,
  name: 'Family pasta',
  description: 'Family supper',
  imageUrl: '',
  totalTime: 'PT20M',
  canReimport: true,
  finishedDishIndex: 0,
  isReady: true,
  ingredients: ['200 g pasta'],
  servings: 2,
  recipeInstructions: ['Boil pasta.'],
  notes: 'Less chilli',
  rating: 2,
  sourceType: 'url',
  sourceUrl: 'https://example.com/pasta',
  imageCount: 0,
};
const props = {
  recipeId: id,
  onClose: vi.fn(),
  onUseForDay: vi.fn().mockResolvedValue(undefined),
  planning: {
    plannerDayLabel: 'Wednesday, October 14',
    planningEnabled: true,
    onChangeDay: vi.fn(),
  },
};
const projection = {
  recipeId: id,
  supperDate: '2026-10-14',
  context: 'proposed' as const,
  targetServings: 4,
  baseServings: 2,
  factor: 2,
  version: 'four',
  status: 'scaled' as const,
  editable: true,
  lines: [
    {
      originalText: '200 g pasta',
      name: 'pasta',
      quantity: 400,
      unitText: 'g',
      status: 'scaled' as const,
      issues: [],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useWeekStore.setState({ schedule: [], groceryRefresh: undefined });
  useRecipeNotesStore.setState({ drafts: {} });
  mockGetRecipe.mockResolvedValue(recipe);
  mockGetIngredientProjection.mockResolvedValue(projection);
  mockUpdateRecipe.mockResolvedValue(undefined);
  mockAddToast.mockReturnValue('notes');
});

describe('quiet portions deliberate reading', () => {
  it('keeps one default count and moves original inspection into overflow', async () => {
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-ingredient-projection');
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('4 servings');
    expect(screen.queryByText('Original recipe: 2 servings')).not.toBeInTheDocument();
    expect(screen.queryByTestId('recipe-portion-context')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'View original ingredients' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    if (!screen.queryByRole('button', { name: 'View original ingredients' }))
      fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'View original ingredients' }));
    expect(screen.getByText('200 g pasta')).toBeVisible();
    expect(screen.getByText('Original recipe: 2 servings')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Planned quantities' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(screen.queryByText('Original recipe: 2 servings')).not.toBeInTheDocument();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('reveals temporary basis for a changed partial preview and collapses when default is selected', async () => {
    mockGetIngredientPreview.mockResolvedValue({
      ...projection,
      baseServings: 2,
      targetServings: 6,
      factor: 3,
      status: 'partial',
      lines: [
        { ...projection.lines[0], quantity: 600 },
        { originalText: 'salt to taste', status: 'unresolved' },
      ],
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('2 servings');
    expect(screen.queryByText('Original recipe: 2 servings')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await screen.findByTestId('recipe-ingredient-preview');
    expect(screen.getByText('Original recipe: 2 servings')).toBeVisible();
    expect(
      screen.queryByText('Preview only. Your plan and shopping list stay unchanged.')
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText('Some amounts need review. Consult the original recipe.')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    expect(screen.getByTestId('action-original-quantities')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Preview 2 portions' }));
    expect(screen.queryByTestId('recipe-ingredient-preview')).not.toBeInTheDocument();
    expect(
      screen.queryByText('Preview only. Your plan and shopping list stay unchanged.')
    ).not.toBeInTheDocument();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('explains saved effects only inside the focused missing-basis editor', async () => {
    mockGetRecipe.mockResolvedValue({
      ...recipe,
      servings: null,
      contentSchemaVersion: 2,
      contentRevision: 'r1',
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(
      screen.queryByText('This updates the saved recipe and may change your shopping list.')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Set recipe portions' }));
    await waitFor(() => expect(screen.getByTestId('recipe-edit-servings-input')).toHaveFocus());
    expect(
      screen.getByText('This updates the saved recipe and may change your shopping list.')
    ).toBeVisible();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });
});

describe('quiet portions captured contexts', () => {
  it('keeps a basis-four preview temporary against dated five without claiming a nonunit factor', async () => {
    mockGetRecipe.mockResolvedValue({ ...recipe, servings: 4 });
    mockGetIngredientProjection.mockResolvedValue({
      ...projection,
      baseServings: 4,
      targetServings: 5,
      factor: 1.25,
      lines: [{ ...projection.lines[0], quantity: 250 }],
    });
    mockGetIngredientPreview.mockResolvedValue({
      ...projection,
      baseServings: 4,
      targetServings: 4,
      factor: 1,
      lines: [{ ...projection.lines[0], quantity: 200 }],
    });
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-ingredient-projection');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 4 portions' }));
    await screen.findByTestId('recipe-ingredient-preview');
    expect(screen.getByText('Original recipe: 4 servings')).toBeVisible();
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('4 servings');
    expect(screen.queryByTestId('recipe-instruction-limitation')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('5 servings');
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Ingredients 5 servings' })).toHaveFocus()
    );
    expect(screen.queryByTestId('recipe-original-yield')).not.toBeInTheDocument();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('keeps frozen prepared seven visible during a temporary preview', async () => {
    mockGetIngredientProjection.mockResolvedValue({
      ...projection,
      targetServings: 7,
      preparation: { servings: 7, preparedOn: '2026-10-12', originalServings: 2 },
    });
    mockGetIngredientPreview.mockResolvedValue({ ...projection, targetServings: 6, factor: 3 });
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{
          context: 'assigned',
          supperDate: '2026-10-14',
          occurrenceId: 'prepared',
        }}
      />
    );
    await screen.findByTestId('recipe-ingredient-projection');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await screen.findByTestId('recipe-ingredient-preview');
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('6 servings');
    expect(screen.getByTestId('recipe-prepared-portions')).toHaveTextContent('Prepared 7 portions');
    expect(screen.getByTestId('preparation-status')).toHaveTextContent('Prepared Monday, Oct 12');
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('retains a known grocery source date once beside an undated Plan transition', async () => {
    render(
      <RecipeDetailSheet
        {...props}
        planning={{ sourceDayLabel: 'Wednesday, October 14', onBeginPlanning: vi.fn() }}
      />
    );
    await screen.findByTestId('recipe-detail-name');
    expect(screen.getAllByText('Wednesday, October 14')).toHaveLength(1);
    expect(screen.getByTestId('action-begin-planning')).toHaveTextContent('Plan');
    expect(screen.queryByTestId('recipe-original-yield')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'View original ingredients' }));
    expect(screen.getByText('Original recipe: 2 servings')).toBeVisible();
    expect(screen.getAllByText('Wednesday, October 14')).toHaveLength(1);
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });
});

describe('simplified detail preview controls', () => {
  it('retains the open keyboard menu during a same-recipe background read and blocks actions until settled', async () => {
    mockGetIngredientPreview.mockResolvedValue({
      ...projection,
      targetServings: 6,
      lines: [{ ...projection.lines[0], quantity: 600 }],
    });
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-ingredient-projection');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await screen.findByTestId('recipe-ingredient-preview');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    const original = screen.getByTestId('action-original-quantities');
    original.focus();
    let finish!: (value: Recipe) => void;
    mockGetRecipe.mockReturnValueOnce(
      new Promise<Recipe>((resolve) => {
        finish = resolve;
      })
    );
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(original).toBeInTheDocument();
    expect(original).toBeDisabled();
    expect(screen.getByTestId('action-gear-menu')).toHaveAttribute('aria-expanded', 'true');
    await act(async () => finish(recipe));
    expect(screen.getByTestId('action-original-quantities')).toBe(original);
    expect(original).toBeEnabled();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(props.onUseForDay).not.toHaveBeenCalled();
  });

  it('resets a failed standalone preview to an original basis outside the preset counts', async () => {
    mockGetRecipe.mockResolvedValue({ ...recipe, servings: 3 });
    mockGetIngredientPreview.mockRejectedValue(new Error('Preview unavailable'));
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await screen.findByText('Preview could not load.');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Original quantities' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Planned quantities' })).not.toBeInTheDocument();
    expect(
      screen.queryByText('Preview only. Your plan and shopping list stay unchanged.')
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    expect(screen.getByRole('button', { name: 'View original ingredients' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('3 servings');
    expect(screen.getByText('200 g pasta')).toBeVisible();
    expect(screen.queryByText('Preview could not load.')).not.toBeInTheDocument();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(props.onUseForDay).not.toHaveBeenCalled();
  });

  it('restores frozen seven through menu reset after inspecting original from a preview', async () => {
    mockGetIngredientProjection.mockResolvedValue({
      ...projection,
      targetServings: 7,
      lines: [{ ...projection.lines[0], quantity: 700 }],
      preparation: { servings: 7, preparedOn: '2026-10-12', originalServings: 2 },
    });
    mockGetIngredientPreview.mockResolvedValue({
      ...projection,
      targetServings: 6,
      factor: 3,
      lines: [{ ...projection.lines[0], quantity: 600 }],
    });
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{
          context: 'assigned',
          supperDate: '2026-10-14',
          occurrenceId: 'prepared',
        }}
      />
    );
    await screen.findByTestId('recipe-ingredient-projection');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await screen.findByTestId('recipe-ingredient-preview');
    expect(screen.getByText('Original recipe: 2 servings')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'View original ingredients' }));
    expect(screen.getByText('200 g pasta')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('7 servings');
    expect(screen.getByTestId('recipe-ingredient-projection')).toHaveTextContent('700 g pasta');
    expect(screen.getByTestId('recipe-prepared-portions')).toHaveTextContent('Prepared 7 portions');
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(props.onUseForDay).not.toHaveBeenCalled();
  });
});
