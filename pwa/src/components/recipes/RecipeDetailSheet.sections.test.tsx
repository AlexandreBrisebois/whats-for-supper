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

describe('canonical original ingredient editing — sections and save recovery', () => {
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
  it('recovers an uncertain save after reload without sending another write', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockRejectedValue(new Error('Lost committed response'));
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '250' } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await screen.findByText('Could not save changes. Try again.');
    first.unmount();
    mockGetRecipe.mockResolvedValue({ ...canonical, contentRevision: 'committed-response-lost' });
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-edit-amount-0')).toHaveValue('250');
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
    // The reload reconciles against the changed revision without replaying the write.
    await waitFor(() => expect(screen.getByTestId('recipe-save-edits')).toBeEnabled());
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
  });

  it('ignores an automatic reconciliation read that settles after the draft was cancelled', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockRejectedValue(new Error('Uncertain save'));
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.change(await edit(), { target: { value: '250' } });
    let lateReply!: (value: Recipe) => void;
    mockGetRecipe.mockImplementationOnce(
      () =>
        new Promise<Recipe>((resolve) => {
          lateReply = resolve;
        })
    );
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await screen.findByText('Could not save changes. Try again.');
    await waitFor(() => expect(mockGetRecipe).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    await act(async () =>
      lateReply({ ...canonical, name: 'Late current name', contentRevision: 'late' } as Recipe)
    );
    expect(screen.getByTestId('recipe-detail-name')).not.toHaveTextContent('Late current name');
    expect(screen.queryByTestId('recipe-edit-amount-0')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep my draft: Name' })).not.toBeInTheDocument();
  });
  it('retires the old dated projection when a lost-save reread is accepted with Cancel', async () => {
    mockGetRecipe.mockResolvedValue(canonical);
    mockUpdateRecipe.mockRejectedValue(new Error('Committed response lost'));
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-detail-name');
    await screen.findByTestId('recipe-ingredient-projection');
    fireEvent.change(await edit(), { target: { value: '250' } });
    // The automatic reread observes the committed content.
    mockGetRecipe.mockResolvedValue({
      ...canonical,
      contentRevision: 'committed-current',
      ingredients: ['250 g pasta', '100 ml sauce'],
      ingredientLines: [
        {
          ...canonical.ingredientLines[0],
          amountText: '250',
          amount: { kind: 'scalar', value: { n: '250', d: '1' } },
        },
        canonical.ingredientLines[1],
      ],
    });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await screen.findByText('Could not save changes. Try again.');
    await waitFor(() => expect(screen.getByTestId('recipe-save-edits')).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Reconcile draft' })).not.toBeInTheDocument();
    mockGetIngredientProjection.mockResolvedValue({
      ...projection,
      lines: [{ ...projection.lines[0], originalText: '250 g pasta', quantity: 500 }],
    });
    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    await waitFor(() => expect(mockGetIngredientProjection).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('recipe-ingredient-projection')).toHaveTextContent('500 g pasta');
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
  });

  it('retains a legacy full-editor draft through a canonical format upgrade without replaying its strings', async () => {
    mockGetRecipe.mockResolvedValue(recipe);
    mockUpdateRecipe.mockRejectedValue(new Error('Upgrade required'));
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByTestId('recipe-edit-name-input'), {
      target: { value: 'Legacy name' },
    });
    fireEvent.change(screen.getByTestId('recipe-edit-ingredient-0'), {
      target: { value: '250 g legacy pasta' },
    });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await screen.findByText('Could not save changes. Try again.');
    first.unmount();
    mockGetRecipe.mockResolvedValue(canonical);
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-edit-name-input')).toHaveValue('Legacy name');
    // Incompatible ingredients default to the current saved format automatically.
    const useCurrent = await screen.findByRole('button', {
      name: 'Use currently saved: Ingredients',
    });
    expect(useCurrent).toHaveAttribute('aria-pressed', 'true');
    expect(
      within(screen.getByTestId('recipe-reconcile-conflicts')).getByText('250 g legacy pasta')
    ).toBeVisible();
    expect(
      screen.queryByRole('button', { name: 'Keep my draft: Ingredients' })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Apply reviewed draft' })).not.toBeInTheDocument();
    expect(await screen.findByTestId('recipe-edit-amount-0')).toHaveValue('200');
    expect(screen.getByTestId('recipe-edit-name-input')).toHaveValue('Legacy name');
    expect(screen.getByText('Original recovered draft')).toBeInTheDocument();
    expect(mockUpdateRecipe).toHaveBeenCalledTimes(1);
  });

  it('edits step section headers and step content, adds/removes sections and steps, and submits trimmed sections', async () => {
    const sectioned = {
      ...canonical,
      instructionSections: [
        {
          id: '550e8400-e29b-41d4-a716-446655440310',
          name: 'Sauce',
          steps: [
            {
              id: '550e8400-e29b-41d4-a716-446655440311',
              text: 'Simmer tomatoes.',
              textRevision: 't1',
              bindings: [],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Sauce',
          itemListElement: [{ '@type': 'HowToStep', text: 'Simmer tomatoes.' }],
        },
      ],
    };
    mockGetRecipe.mockResolvedValue(sectioned);
    mockUpdateRecipe.mockImplementation(async (_id, update) => ({
      ...sectioned,
      contentRevision: 'saved-sections',
      instructionSections: update.instructionSections,
      recipeInstructions: (
        (update.instructionSections ?? []) as Array<{
          name: string | null;
          steps: Array<{ text: string }>;
        }>
      ).map((sec) => ({
        '@type': 'HowToSection',
        name: sec.name,
        itemListElement: sec.steps.map((s) => ({ '@type': 'HowToStep', text: s.text })),
      })),
    }));

    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();

    const header0 = screen.getByTestId('recipe-edit-section-header-0');
    expect(header0).toHaveValue('Sauce');
    fireEvent.change(header0, { target: { value: '  Marinade  ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Step 1 instructions' }), {
      target: { value: 'Whisk tomatoes.' },
    });

    fireEvent.click(screen.getByTestId('recipe-add-step-section-0'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Step 2 instructions' }), {
      target: { value: 'Season to taste.' },
    });

    fireEvent.click(screen.getByTestId('recipe-add-section'));
    const header1 = screen.getByTestId('recipe-edit-section-header-1');
    expect(header1).toHaveValue('');
    fireEvent.change(header1, { target: { value: '   ' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Step 3 instructions' }), {
      target: { value: 'Serve warm.' },
    });

    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        id,
        expect.objectContaining({
          expectedContentRevision: 'original-revision',
          instructionSections: [
            {
              id: '550e8400-e29b-41d4-a716-446655440310',
              name: 'Marinade',
              steps: [
                { id: '550e8400-e29b-41d4-a716-446655440311', text: 'Whisk tomatoes.' },
                { clientId: expect.any(String), text: 'Season to taste.' },
              ],
            },
            {
              clientId: expect.any(String),
              name: null,
              steps: [{ clientId: expect.any(String), text: 'Serve warm.' }],
            },
          ],
        })
      )
    );
    expect(await screen.findByRole('heading', { level: 4, name: 'Marinade' })).toBeVisible();
    expect(screen.getByText('Whisk tomatoes.')).toBeVisible();
    expect(screen.getByText('Serve warm.')).toBeVisible();
  });

  it('discards section removal and header/step edits when Cancel is activated', async () => {
    const sectioned = {
      ...canonical,
      instructionSections: [
        {
          id: '550e8400-e29b-41d4-a716-446655440320',
          name: 'Prep',
          steps: [
            {
              id: '550e8400-e29b-41d4-a716-446655440321',
              text: 'Chop herbs.',
              textRevision: 't1',
              bindings: [],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Prep',
          itemListElement: [{ '@type': 'HowToStep', text: 'Chop herbs.' }],
        },
      ],
    };
    mockGetRecipe.mockResolvedValue(sectioned);
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();

    fireEvent.change(screen.getByTestId('recipe-edit-section-header-0'), {
      target: { value: 'Changed' },
    });
    fireEvent.click(screen.getByTestId('recipe-remove-section-0'));
    expect(screen.queryByTestId('recipe-edit-section-header-0')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(await screen.findByRole('heading', { level: 4, name: 'Prep' })).toBeVisible();
    expect(screen.getByText('Chop herbs.')).toBeVisible();
  });

  it('shows section headers in conflict reconciliation diff and preserves chosen header draft', async () => {
    const sectioned = {
      ...canonical,
      instructionSections: [
        {
          id: '550e8400-e29b-41d4-a716-446655440330',
          name: 'Original header',
          steps: [
            {
              id: '550e8400-e29b-41d4-a716-446655440331',
              text: 'Stir gently.',
              textRevision: 't1',
              bindings: [],
            },
          ],
        },
      ],
    };
    mockGetRecipe.mockResolvedValue(sectioned);
    const first = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();
    fireEvent.change(screen.getByTestId('recipe-edit-section-header-0'), {
      target: { value: 'My header' },
    });
    first.unmount();

    const concurrent = {
      ...sectioned,
      contentRevision: 'someone-else',
      instructionSections: [
        {
          ...sectioned.instructionSections[0],
          name: 'Their header',
        },
      ],
    };
    mockGetRecipe.mockResolvedValue(concurrent);
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-edit-section-header-0')).toHaveValue('My header');
    const keep = await screen.findByRole('button', { name: 'Keep my draft: Instructions' });

    expect(keep).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText(/My header/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Their header/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Apply reviewed draft' })).not.toBeInTheDocument();
    expect(screen.getByTestId('recipe-edit-section-header-0')).toHaveValue('My header');
  });

  it('uses a right-aligned joined servings stepper with direct input and below-row error', async () => {
    mockGetRecipe.mockResolvedValue({ ...canonical, servings: null });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();

    const input = screen.getByTestId('recipe-edit-servings-input');
    const decrement = screen.getByTestId('recipe-edit-servings-decrement');
    const increment = screen.getByTestId('recipe-edit-servings-increment');
    const label = screen.getByText('Servings');
    const row = label.parentElement!;

    expect(row.className).toContain('flex');
    expect(row.className).toContain('items-center');
    expect(row.className).toContain('justify-between');
    expect(increment.closest('div')?.className).toContain('ml-auto');
    expect(decrement).toHaveAccessibleName('Decrease servings');
    expect(increment).toHaveAccessibleName('Increase servings');
    expect(input).toHaveValue('');
    expect(decrement).toBeDisabled();

    fireEvent.click(increment);
    expect(input).toHaveValue('1');
    expect(decrement).toBeDisabled();

    fireEvent.click(increment);
    expect(input).toHaveValue('2');
    expect(decrement).toBeEnabled();

    fireEvent.click(decrement);
    expect(input).toHaveValue('1');

    fireEvent.change(input, { target: { value: '0' } });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a whole number from 1 to 2147483647.')).toBeVisible();
    expect(screen.getByTestId('recipe-save-edits')).toBeDisabled();

    fireEvent.change(input, { target: { value: '4' } });
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(
      screen.queryByText('Enter a whole number from 1 to 2147483647.')
    ).not.toBeInTheDocument();
  });

  it('renders standardized unit selects and preserves unrecognized legacy units until changed', async () => {
    const standardUnits = [
      '',
      'tsp',
      'tbsp',
      'cup',
      'ml',
      'cl',
      'dl',
      'l',
      'mg',
      'g',
      'kg',
      'piece',
      'clove',
      'pinch',
      'slice',
      'can',
      'jar',
      'pkg',
      'bunch',
      'head',
      'sprig',
      'stalk',
      'leaf',
    ];
    mockGetRecipe.mockResolvedValue({
      ...canonical,
      ingredientLines: [
        {
          ...canonical.ingredientLines[0],
          unit: { text: 'dash', definitionId: null },
          packageEscaped: {
            countUnit: { text: 'jar', definitionId: null },
            capacity: {
              amount: { kind: 'scalar', value: { n: '250', d: '1' } },
              unit: { text: 'Gousses', definitionId: null },
            },
            basis: 'net',
          },
        },
      ],
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();

    const unitSelect = screen.getByTestId('recipe-edit-unit-0') as HTMLSelectElement;
    expect(unitSelect.tagName).toBe('SELECT');
    expect(unitSelect).toHaveValue('dash');
    const unitValues = Array.from(unitSelect.options).map((opt) => opt.value);
    for (const unit of standardUnits) expect(unitValues).toContain(unit);
    expect(unitValues).toContain('dash');

    fireEvent.change(unitSelect, { target: { value: 'g' } });
    expect(unitSelect).toHaveValue('g');
    expect(Array.from(unitSelect.options).map((opt) => opt.value)).not.toContain('dash');

    const pkgSelect = screen.getByTestId('recipe-edit-package-unit-0') as HTMLSelectElement;
    expect(pkgSelect.tagName).toBe('SELECT');
    expect(pkgSelect).toHaveValue('Gousses');
    const pkgValues = Array.from(pkgSelect.options).map((opt) => opt.value);
    for (const unit of standardUnits) expect(pkgValues).toContain(unit);
    expect(pkgValues).toContain('Gousses');

    fireEvent.click(screen.getByRole('button', { name: 'Add ingredient' }));
    const addedUnitSelect = screen.getByTestId('recipe-edit-unit-1') as HTMLSelectElement;
    expect(addedUnitSelect.tagName).toBe('SELECT');
    expect(addedUnitSelect).toHaveValue('');
  });

  it('uses compact mobile cards, Solar Earth labels, icon remove buttons, and omits footer micro-caption', async () => {
    const sectioned = {
      ...canonical,
      instructionSections: [
        {
          id: '550e8400-e29b-41d4-a716-446655440330',
          name: 'Prep',
          steps: [
            {
              id: '550e8400-e29b-41d4-a716-446655440331',
              text: 'Chop herbs.',
              textRevision: 't1',
              bindings: [],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Prep',
          itemListElement: [{ '@type': 'HowToStep', text: 'Chop herbs.' }],
        },
      ],
    };
    mockGetRecipe.mockResolvedValue(sectioned);
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await edit();

    const topRow = screen.getByTestId('recipe-ingredient-top-row-0');
    expect(within(topRow).getByTestId('recipe-edit-amount-0')).toBeInTheDocument();
    expect(within(topRow).getByTestId('recipe-edit-unit-0')).toBeInTheDocument();
    const removeIngredient = within(topRow).getByTestId('recipe-remove-ingredient-0');
    expect(removeIngredient.className).toContain('h-12');
    expect(removeIngredient.className).toContain('w-12');
    expect(removeIngredient.textContent?.trim()).toBe('');
    expect(removeIngredient).toHaveAccessibleName('Remove ingredient');
    expect(topRow.contains(screen.getByTestId('recipe-edit-ingredient-0'))).toBe(false);

    const removeSection = screen.getByTestId('recipe-remove-section-0');
    expect(removeSection.className).toContain('h-12');
    expect(removeSection.className).toContain('w-12');
    expect(removeSection.textContent?.trim()).toBe('');
    expect(removeSection).toHaveAccessibleName('Remove section 1');

    const removeStep = screen.getByTestId('recipe-remove-step-0');
    expect(removeStep.className).toContain('h-12');
    expect(removeStep.className).toContain('w-12');
    expect(removeStep.textContent?.trim()).toBe('');
    expect(removeStep).toHaveAccessibleName('Remove step 1');

    for (const labelText of ['Name', 'Cuisine', 'Meal types', 'Description', 'Section 1 header']) {
      const [labelEl] = screen.getAllByText(labelText);
      expect(labelEl).toBeDefined();
      if (!labelEl) continue;
      expect(labelEl.className).toContain('text-sm');
      expect(labelEl.className).toContain('font-semibold');
      expect(labelEl.className).not.toContain('text-[10px]');
      expect(labelEl.className).not.toContain('uppercase');
    }

    expect(screen.queryByText('Save recipe edits')).not.toBeInTheDocument();
  });
});
