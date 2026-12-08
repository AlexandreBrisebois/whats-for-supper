import { useWeekStore } from '@/store/weekStore';
import type { Recipe } from '@/lib/api/recipes';
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

describe('canonical original ingredient editing', () => {
  const canonical = {
    ...recipe,
    contentSchemaVersion: 2,
    contentRevision: 'original-revision',
    servings: 4,
    ingredients: ['200 g pasta', '100 ml sauce'],
    ingredientLines: [
      {
        id: '550e8400-e29b-41d4-a716-446655440211',
        description: 'pasta',
        amount: { kind: 'scalar', value: { n: '200', d: '1' } },
        amountText: '200',
        unit: { text: 'g', definitionId: null },
        scaling: 'proportional',
        packageEscaped: null,
        shopping: { name: 'pasta', foodId: null, mappingRevision: null },
      },
      {
        id: '550e8400-e29b-41d4-a716-446655440212',
        description: 'sauce',
        amount: { kind: 'scalar', value: { n: '100', d: '1' } },
        amountText: '100',
        unit: { text: 'ml', definitionId: null },
        scaling: 'proportional',
        packageEscaped: null,
        shopping: { name: 'sauce', foodId: null, mappingRevision: null },
      },
    ],
  };
  async function edit() {
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    return screen.findByTestId('recipe-edit-amount-0');
  }
  it.each([false, true])(
    'shows package-only conflicts, including a remote clear, in both review choices: %s',
    async (cleared) => {
      const pack = {
        countUnit: { text: 'cans', definitionId: null },
        capacity: {
          amount: { kind: 'scalar', value: { n: '400', d: '1' } },
          unit: { text: 'g', definitionId: null },
        },
        basis: 'net',
      };
      const initial = {
        ...canonical,
        ingredientLines: [
          {
            ...canonical.ingredientLines[0],
            description: 'tomatoes',
            amountText: '2',
            amount: { kind: 'scalar', value: { n: '2', d: '1' } },
            unit: { text: 'cans', definitionId: null },
            packageEscaped: pack,
          },
          canonical.ingredientLines[1],
        ],
      };
      mockGetRecipe.mockResolvedValue(initial);
      const first = render(<RecipeDetailSheet {...props} />);
      await screen.findByTestId('recipe-detail-name');
      await edit();
      fireEvent.change(screen.getByTestId('recipe-edit-package-capacity-0'), {
        target: { value: '600' },
      });
      first.unmount();
      mockGetRecipe.mockResolvedValue({
        ...initial,
        contentRevision: 'package-remote',
        ingredientLines: [
          {
            ...initial.ingredientLines[0],
            packageEscaped: cleared
              ? null
              : {
                  ...pack,
                  capacity: {
                    ...pack.capacity,
                    amount: { kind: 'scalar', value: { n: '800', d: '1' } },
                  },
                  basis: 'drained',
                },
          },
          initial.ingredientLines[1],
        ],
      });
      render(<RecipeDetailSheet {...props} />);
      expect(await screen.findByTestId('recipe-edit-package-capacity-0')).toHaveValue('600');
      const review = await screen.findByRole('group', { name: 'Ingredients' });
      expect(screen.queryByRole('button', { name: 'Reconcile draft' })).not.toBeInTheDocument();
      expect(review).toHaveClass('bg-white', 'border-chrome-line');
      expect(screen.getByRole('button', { name: 'Keep my draft: Ingredients' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      expect(review).toHaveTextContent('600 g');
      expect(review).toHaveTextContent('Net amount');
      expect(review).toHaveTextContent(cleared ? 'No package details' : '800 g');
      if (!cleared) expect(review).toHaveTextContent('Drained amount');
      expect(mockUpdateRecipe).not.toHaveBeenCalled();
    }
  );
  it('retains explicit package fields through failed Save and tab draft recovery, then discards on Cancel', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockRejectedValue(new Error('offline'));
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '2' } });
    fireEvent.change(screen.getByTestId('recipe-edit-unit-0'), { target: { value: 'can' } });
    fireEvent.click(screen.getByTestId('recipe-edit-package-enabled-0'));
    fireEvent.change(screen.getByTestId('recipe-edit-package-count-unit-0'), {
      target: { value: 'tins' },
    });
    fireEvent.change(screen.getByTestId('recipe-edit-package-capacity-0'), {
      target: { value: '⅓–½' },
    });
    fireEvent.change(screen.getByTestId('recipe-edit-package-unit-0'), { target: { value: 'kg' } });
    fireEvent.change(screen.getByTestId('recipe-edit-package-basis-0'), {
      target: { value: 'drained' },
    });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    await screen.findByText('Could not save changes. Try again.');
    expect(mockUpdateRecipe).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        ingredientLines: expect.arrayContaining([
          expect.objectContaining({
            amountText: '2',
            unit: { text: 'can', definitionId: null },
            packageEscaped: {
              countUnit: { text: 'tins', definitionId: null },
              capacity: {
                amount: { kind: 'range', min: { n: '1', d: '3' }, max: { n: '1', d: '2' } },
                unit: { text: 'kg', definitionId: null },
              },
              basis: 'drained',
            },
          }),
        ]),
      })
    );
    first.unmount();
    const recovered = render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-edit-package-capacity-0')).toHaveValue('⅓–½');
    expect(screen.getByTestId('recipe-edit-package-count-unit-0')).toHaveValue('tins');
    expect(screen.getByTestId('recipe-edit-package-unit-0')).toHaveValue('kg');
    expect(screen.getByTestId('recipe-edit-package-basis-0')).toHaveValue('drained');
    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    recovered.unmount();
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();
    expect(screen.getByTestId('recipe-edit-package-enabled-0')).not.toBeChecked();
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
  });
  it('corrects flagged original ingredients and unbound steps even when the dated projection fails', async () => {
    const original = {
      ...canonical,
      isReady: false,
      importIssue: { reasons: ['ingredients', 'steps'], note: null, status: 'reported' as const },
      instructionSections: [
        {
          id: '550e8400-e29b-41d4-a716-446655440220',
          name: null,
          steps: [
            {
              id: '550e8400-e29b-41d4-a716-446655440221',
              text: 'Stir gently.',
              textRevision: 't1',
              bindings: [],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          itemListElement: [{ '@type': 'HowToStep', text: 'Stir gently.' }],
        },
      ],
    };
    mockGetRecipe.mockResolvedValue(original);
    mockGetIngredientProjection.mockRejectedValue(new Error('projection unavailable'));
    mockUpdateRecipe.mockImplementation(async (_id, update) => ({
      ...original,
      contentRevision: 'saved',
      ingredientLines: update.ingredientLines,
      instructionSections: update.instructionSections,
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          itemListElement: [{ '@type': 'HowToStep', text: 'Stir and taste.' }],
        },
      ],
    }));
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-detail-name');
    await edit();
    expect(screen.getByTestId('recipe-edit-amount-0')).toHaveValue('200');
    fireEvent.change(screen.getByTestId('recipe-edit-amount-0'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('recipe-edit-unit-0'), { target: { value: '' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Step 1 instructions' }), {
      target: { value: 'Stir and taste.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const firstCanonicalLine = canonical.ingredientLines[0];
    const firstOriginalSection = original.instructionSections[0];
    const firstOriginalStep = firstOriginalSection?.steps[0];
    expect(firstCanonicalLine).toBeDefined();
    expect(firstOriginalSection).toBeDefined();
    expect(firstOriginalStep).toBeDefined();
    if (!firstCanonicalLine || !firstOriginalSection || !firstOriginalStep) return;
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          expectedContentRevision: 'original-revision',
          ingredientLines: expect.arrayContaining([
            expect.objectContaining({
              id: firstCanonicalLine.id,
              amount: null,
              unit: null,
            }),
          ]),
          instructionSections: [
            {
              id: firstOriginalSection.id,
              name: null,
              steps: [{ id: firstOriginalStep.id, text: 'Stir and taste.' }],
            },
          ],
        })
      )
    );
    expect(await screen.findByText('Stir and taste.')).toBeVisible();
    expect(screen.getByLabelText('Recipe reported')).toBeVisible();
  });

  it('edits original separate facts and installs authoritative returned content', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockResolvedValue({
      ...canonical,
      name: 'Authoritative saved name',
      contentRevision: 'saved-revision',
      ingredients: ['250 g pasta', '100 ml sauce'],
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    const amount = await edit();
    expect(amount).toHaveValue('200');
    expect(screen.getByTestId('recipe-edit-unit-0')).toHaveValue('g');
    expect(screen.getByTestId('recipe-edit-ingredient-0')).toHaveValue('pasta');
    fireEvent.change(amount, { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const firstLine = canonical.ingredientLines[0];
    const secondLine = canonical.ingredientLines[1];
    expect(firstLine).toBeDefined();
    expect(secondLine).toBeDefined();
    if (!firstLine || !secondLine) return;
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          expectedContentRevision: 'original-revision',
          ingredientLines: [
            expect.objectContaining({
              id: firstLine.id,
              amountText: '250',
              amount: { kind: 'scalar', value: { n: '250', d: '1' } },
            }),
            expect.objectContaining({ id: secondLine.id, amountText: '100' }),
          ],
        })
      )
    );
    expect(mockUpdateRecipe.mock.calls[0]?.[1]).not.toHaveProperty('ingredients');
    await waitFor(() =>
      expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent('Authoritative saved name')
    );
    expect(screen.getByText('250 g pasta')).toBeVisible();
  });
  it('installs independently changed household feedback from the authoritative Save response', async () => {
    mockGetRecipe.mockResolvedValue({ ...canonical, rating: 0, isDiscoverable: true });
    mockUpdateRecipe.mockResolvedValue({
      ...canonical,
      rating: 3,
      isDiscoverable: false,
      contentRevision: 'saved-feedback',
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '250' } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() =>
      expect(screen.queryByTestId('recipe-edit-amount-0')).not.toBeInTheDocument()
    );
    expect(
      within(screen.getByTestId('recipe-rating-selector')).getByRole('button', { name: 'Love' })
    ).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('action-toggle-discovery')).toHaveAttribute('aria-pressed', 'false');
  });
  it('retains every draft on a failed or lost save and requires reconciliation before retry', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockRejectedValue(new Error('Reply lost after possible commit'));
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '⅓' } });
    fireEvent.change(screen.getByTestId('recipe-edit-name-input'), {
      target: { value: 'Draft name' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText('Could not save changes. Try again.');
    expect(screen.getByTestId('recipe-edit-amount-0')).toHaveValue('⅓');
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('Draft name');
    expect(screen.queryByRole('button', { name: 'Check saved recipe' })).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetRecipe).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled());
    expect(screen.getByTestId('recipe-edit-amount-0')).toHaveValue('⅓');
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('Draft name');
  });
  it('keeps the draft in a Hearth alert with one 48px Retry when the automatic saved-recipe read fails', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockRejectedValue(new Error('Reply lost after possible commit'));
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '⅓' } });
    mockGetRecipe.mockRejectedValueOnce(new Error('read unavailable'));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const error = await screen.findByTestId('recipe-reconcile-error');
    expect(error).toHaveAttribute('role', 'alert');
    expect(error).toHaveClass('bg-terracotta-50', 'border-hearth-line');
    expect(screen.getByTestId('recipe-edit-amount-0')).toHaveValue('⅓');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    const retry = screen.getByTestId('recipe-reconcile-retry');
    expect(retry).toHaveClass('min-h-12');
    expect(within(error).getAllByRole('button')).toHaveLength(1);
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled());
    expect(screen.queryByTestId('recipe-reconcile-error')).not.toBeInTheDocument();
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
  });
  it('uses the canonical saved basis with its rows when a dated projection has an older basis', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-ingredient-projection');
    await edit();
    expect(screen.getByTestId('recipe-edit-servings-input')).toHaveValue('4');
    expect(screen.getByTestId('recipe-edit-amount-0')).toHaveValue('200');
  });
  it('recovers every field after unmount and rereads before a recovered draft can save', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '⅓–½' } });
    for (const [field, value] of Object.entries({
      name: 'Unsaved name',
      description: '',
      cuisine: 'Quebec',
      servings: '6',
    }))
      fireEvent.change(screen.getByTestId(`recipe-edit-${field}-input`), { target: { value } });
    fireEvent.change(screen.getByTestId('recipe-edit-unit-0'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('recipe-edit-ingredient-0'), {
      target: { value: 'Fresh pasta' },
    });
    const [shoppingNameInput] = screen.getAllByRole('textbox', { name: 'Shopping name' });
    expect(shoppingNameInput).toBeDefined();
    if (!shoppingNameInput) return;
    fireEvent.change(shoppingNameInput, {
      target: { value: 'Family pasta' },
    });
    const [fixedAmountCheckbox] = screen.getAllByRole('checkbox', {
      name: 'Keep amount fixed when portions change',
    });
    expect(fixedAmountCheckbox).toBeDefined();
    if (!fixedAmountCheckbox) return;
    fireEvent.click(fixedAmountCheckbox);
    fireEvent.click(screen.getByTestId('recipe-edit-meal-type-pill-lunch'));
    fireEvent.click(screen.getByTestId('recipe-remove-ingredient-1'));
    fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }));
    fireEvent.change(screen.getByTestId('recipe-edit-ingredient-1'), {
      target: { value: 'Basil leaves' },
    });
    first.unmount();
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-edit-amount-0')).toHaveValue('⅓–½');
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('Unsaved name');
    expect(screen.getByTestId('recipe-edit-description-input')).toHaveValue('');
    expect(screen.getByTestId('recipe-edit-cuisine-input')).toHaveValue('Quebec');
    expect(screen.getByTestId('recipe-edit-servings-input')).toHaveValue('6');
    expect(screen.getByTestId('recipe-edit-unit-0')).toHaveValue('');
    expect(screen.getByTestId('recipe-edit-ingredient-1')).toHaveValue('Basil leaves');
    expect(screen.getAllByRole('textbox', { name: 'Shopping name' })[0]).toHaveValue(
      'Family pasta'
    );
    expect(
      screen.getAllByRole('checkbox', { name: 'Keep amount fixed when portions change' })[0]
    ).toBeChecked();
    expect(screen.getByTestId('recipe-edit-meal-type-pill-lunch')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    // The recovered draft is checked against the recipe fetched on mount: no extra GET, no gate.
    expect(screen.queryByRole('button', { name: 'Check saved recipe' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('recipe-save-edits')).toBeEnabled());
    expect(mockGetRecipe).toHaveBeenCalledTimes(2);
  });

  it('reconciles changed saved fields automatically with the draft preselected', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '250' } });
    fireEvent.change(screen.getByTestId('recipe-edit-name-input'), {
      target: { value: 'My name' },
    });
    first.unmount();
    const current = {
      ...canonical,
      contentRevision: 'someone-else',
      name: 'Their name',
      description: 'Their description',
      servings: 8,
    };
    mockGetRecipe.mockResolvedValue(current);
    mockUpdateRecipe.mockResolvedValue({ ...current, name: 'My name' });
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-edit-amount-0')).toHaveValue('250');
    const keep = await screen.findByRole('button', { name: 'Keep my draft: Name' });
    expect(screen.queryByRole('button', { name: 'Reconcile draft' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply reviewed draft' })).not.toBeInTheDocument();
    expect(keep).toHaveAttribute('aria-pressed', 'true');
    expect(keep).toHaveClass('min-h-12');
    expect(screen.getByRole('button', { name: 'Use currently saved: Name' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.getByTestId('recipe-save-edits')).toBeEnabled();
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('My name');
    expect(screen.queryByText('Original recovered draft')).not.toBeInTheDocument();
    expect(screen.getByTestId('recipe-edit-amount-0')).toHaveValue('250');
    expect(screen.getByTestId('recipe-edit-description-input')).toHaveValue('Their description');
    expect(screen.getByTestId('recipe-edit-servings-input')).toHaveValue('8');
    // Toggling a pill updates the editor immediately and Save stays direct.
    fireEvent.click(screen.getByRole('button', { name: 'Use currently saved: Name' }));
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('Their name');
    expect(keep).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(keep);
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('My name');
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          expectedContentRevision: 'someone-else',
          name: 'My name',
          description: 'Their description',
          servings: 8,
        })
      )
    );
  });

  it('discards persisted field drafts only on explicit Cancel or acknowledged Save', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '250' } });
    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    first.unmount();
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(screen.queryByTestId('recipe-edit-amount-0')).not.toBeInTheDocument();
    expect(await edit()).toHaveValue('200');
  });

  it('prevents further field edits while an acknowledged Save is pending', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    let finish!: (saved: Recipe) => void;
    mockUpdateRecipe.mockImplementation(
      () =>
        new Promise<Recipe>((resolve) => {
          finish = resolve;
        })
    );
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '250' } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    expect(screen.getByTestId('recipe-edit-amount-0')).toBeDisabled();
    expect(screen.getByTestId('recipe-edit-name-input')).toBeDisabled();
    expect(screen.getByTestId('recipe-edit-meal-type-pill-lunch')).toBeDisabled();
    await act(async () => finish({ ...canonical, contentRevision: 'saved' } as Recipe));
  });
});
