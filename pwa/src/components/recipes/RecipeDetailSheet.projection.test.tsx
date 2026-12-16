import { useWeekStore } from '@/store/weekStore';
vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      familyMembers: [],
      selectedFamilyMemberId: null,
      updateMemberPreferences: vi.fn(),
      familySettings: { family_goto: { items: mockGotoItems } },
      loadGoTo: vi.fn().mockResolvedValue(undefined),
      saveGoTo: mockSaveGoTo,
    }),
}));

vi.mock('@/lib/imageUtils', () => ({
  getImageUrl: (value: string | null | undefined) => value ?? '',
}));

beforeEach(() => sessionStorage.clear());

describe('dated ingredient projection', () => {
  beforeEach(() => vi.clearAllMocks());
  it('retries an initially unavailable proposed projection without stale quantities or writes', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440111';
    mockGetRecipe.mockResolvedValue({
      id,
      name: 'Pasta',
      servings: 2,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
    });
    mockGetIngredientProjection.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({
      recipeId: id,
      supperDate: '2026-10-16',
      context: 'proposed',
      baseServings: 2,
      targetServings: 6,
      factor: 3,
      version: 'six',
      status: 'scaled',
      editable: true,
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
      ],
    });
    const onUseForDay = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId={id}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-16' }}
        onClose={vi.fn()}
        onUseForDay={onUseForDay}
        planning={{ plannerDayLabel: 'Friday, October 16' }}
      />
    );
    expect(await screen.findByText('Could not confirm ingredients for this supper.')).toBeVisible();
    expect(screen.queryByText('200 g pasta')).not.toBeInTheDocument();
    expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/ }));
    expect(await screen.findByText('600 g pasta')).toBeVisible();
    expect(mockGetIngredientProjection).toHaveBeenCalledTimes(2);
    expect(mockGetIngredientProjection).toHaveBeenLastCalledWith(id, {
      context: 'proposed',
      supperDate: '2026-10-16',
    });
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(onUseForDay).not.toHaveBeenCalled();
  });

  it('shows the chosen date and target from the server without changing the original basis', async () => {
    mockGetRecipe.mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Pasta',
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      servings: 2,
      recipeInstructions: ['Add 200 g pasta.'],
    });
    mockGetIngredientProjection.mockResolvedValue({
      recipeId: '550e8400-e29b-41d4-a716-446655440111',
      supperDate: '2026-10-14',
      context: 'proposed',
      targetServings: 4,
      baseServings: 2,
      factor: 2,
      version: 'four',
      status: 'scaled',
      editable: true,
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
      ],
    });
    const props = {
      recipeId: '550e8400-e29b-41d4-a716-446655440111',
      plannerDayLabel: 'Wednesday, October 14',
      ingredientContext: { context: 'proposed', supperDate: '2026-10-14' },
      onClose: vi.fn(),
      onUseForDay: vi.fn(),
    };
    render(<RecipeDetailSheet {...(props as any)} />);
    expect(await screen.findByTestId('recipe-servings')).toHaveTextContent('4 servings');
    expect(screen.getByTestId('recipe-ingredient-projection')).toHaveTextContent('400 g pasta');
    expect(screen.queryByTestId('recipe-portion-context')).not.toBeInTheDocument();
    expect(mockGetIngredientProjection).toHaveBeenCalledWith(
      props.recipeId,
      props.ingredientContext
    );
    expect(screen.getByTestId('recipe-instruction-limitation')).toHaveTextContent(
      'Ingredients are adjusted; step amounts remain original.'
    );
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });
  it('offers a basis correction even when an incomplete recipe has no ingredient lines', async () => {
    mockGetRecipe.mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Incomplete',
      ingredients: [],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      servings: null,
      recipeInstructions: [],
    });
    mockGetIngredientProjection.mockResolvedValue({
      recipeId: '550e8400-e29b-41d4-a716-446655440111',
      supperDate: '2026-10-14',
      context: 'proposed',
      targetServings: 4,
      baseServings: null,
      factor: null,
      version: 'incomplete',
      status: 'unresolved',
      editable: true,
      lines: [],
    });
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{ plannerDayLabel: 'Wednesday, October 14' }}
      />
    );
    expect(await screen.findByRole('button', { name: 'Set recipe portions' })).toBeVisible();
  });
  it('retires an open dated projection on invalidation and shows current text or failure', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440111';
    mockGetRecipe.mockResolvedValue({
      id,
      name: 'Pasta',
      servings: 2,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      recipeInstructions: ['Add 200 g pasta.'],
      mealTypes: ['Supper'],
    });
    const four = {
      recipeId: id,
      supperDate: '2026-10-14',
      context: 'assigned',
      occurrenceId: '550e8400-e29b-41d4-a716-446655440222',
      baseServings: 2,
      targetServings: 4,
      version: 'four',
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
      ],
    };
    mockGetIngredientProjection.mockResolvedValue(four);
    render(
      <RecipeDetailSheet
        recipeId={id}
        ingredientContext={{
          context: 'assigned',
          supperDate: '2026-10-14',
          occurrenceId: four.occurrenceId,
        }}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{ plannerDayLabel: 'Wednesday, October 14' }}
      />
    );
    expect(await screen.findByText('400 g pasta')).toBeVisible();
    let resolve!: (value: unknown) => void;
    mockGetIngredientProjection.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        })
    );
    act(() => useWeekStore.setState({ schedule: [...useWeekStore.getState().schedule] }));
    await waitFor(() => expect(mockGetIngredientProjection).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('400 g pasta')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    expect(screen.getByTestId('action-edit-recipe')).toBeEnabled();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    await act(async () =>
      resolve({
        ...four,
        version: 'corrected',
        baseServings: 1,
        lines: [
          {
            originalText: 'current sauce',
            name: 'current sauce',
            quantity: null,
            status: 'unresolved',
            issues: ['stale_source'],
          },
        ],
        status: 'unresolved',
      })
    );
    expect(
      await within(screen.getByTestId('recipe-ingredient-projection')).findByText('current sauce')
    ).toBeVisible();
    expect(screen.queryByText('400 g pasta')).not.toBeInTheDocument();
    mockGetIngredientProjection.mockRejectedValueOnce(new Error('Captured supper changed'));
    act(() => useWeekStore.setState({ schedule: [...useWeekStore.getState().schedule] }));
    expect(await screen.findByText('Could not confirm ingredients for this supper.')).toBeVisible();
    expect(screen.queryByText('current sauce')).not.toBeInTheDocument();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });
  it('identifies original night-away quantities without claiming the configured usual portions are unset', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440111';
    mockGetIngredientProjection.mockResolvedValue({
      recipeId: id,
      supperDate: '2026-10-14',
      context: 'assigned',
      occurrenceId: '550e8400-e29b-41d4-a716-446655440222',
      baseServings: 2,
      targetServings: null,
      factor: null,
      status: 'original',
      editable: false,
      version: 'original-night-away',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 200,
          unitText: 'g',
          status: 'original',
          issues: [],
        },
      ],
    });
    render(
      <RecipeDetailSheet
        recipeId={id}
        ingredientContext={{
          context: 'assigned',
          supperDate: '2026-10-14',
          occurrenceId: '550e8400-e29b-41d4-a716-446655440222',
        }}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{ plannerDayLabel: 'Wednesday, October 14' }}
      />
    );
    expect(await screen.findByText('Original recipe quantities are shown.')).toBeVisible();
    expect(
      screen.queryByText('Usual portions are not set. Original quantities are shown.')
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('2 servings');
    expect(screen.getByTestId('recipe-ingredient-projection')).toHaveTextContent('200 g pasta');
  });

  it('projects validated step quantities across dated and 2/4/6 preview contexts, hides the original-quantities notice when instructionProjection is present, and keeps fixed or uncertain spans legible', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440111';
    mockGetRecipe.mockResolvedValue({
      id,
      name: 'Weeknight Tomato Pasta',
      servings: 2,
      ingredients: ['200 g pasta', '1 can (400 g) tomatoes', 'Salt to taste'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Sauce',
          itemListElement: [
            {
              text: 'Simmer 1 can (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.',
            },
          ],
        },
        {
          '@type': 'HowToSection',
          name: 'Finish',
          itemListElement: [{ text: 'Toss with 200 g pasta and salt to taste.' }],
        },
      ],
    });
    mockGetIngredientProjection.mockResolvedValue({
      recipeId: id,
      supperDate: '2026-10-14',
      context: 'proposed',
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      version: 'dated-4',
      status: 'scaled',
      editable: true,
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
        {
          originalText: '1 can (400 g) tomatoes',
          name: 'tomatoes',
          quantity: 2,
          unitText: 'cans (400 g)',
          status: 'scaled',
          issues: [],
        },
        {
          originalText: 'Salt to taste',
          name: 'Salt to taste',
          quantity: null,
          status: 'unquantified',
          issues: [],
        },
      ],
      instructionProjection: {
        validatedUses: 2,
        uncertainUses: 2,
        sections: [
          {
            sectionId: 'sec-sauce',
            name: 'Sauce',
            steps: [
              {
                stepId: 'step-1',
                textRevision: 'rev-1',
                originalText:
                  'Simmer 1 can (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.',
                text: 'Simmer 2 cans (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.',
              },
            ],
          },
          {
            sectionId: 'sec-finish',
            name: 'Finish',
            steps: [
              {
                stepId: 'step-2',
                textRevision: 'rev-2',
                originalText: 'Toss with 200 g pasta and salt to taste.',
                text: 'Toss with 400 g pasta and salt to taste.',
              },
            ],
          },
        ],
      },
    });
    mockGetIngredientPreview.mockResolvedValue({
      recipeId: id,
      baseServings: 2,
      targetServings: 6,
      factor: 3,
      version: 'preview-6',
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 600,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
        {
          originalText: '1 can (400 g) tomatoes',
          name: 'tomatoes',
          quantity: 3,
          unitText: 'cans (400 g)',
          status: 'scaled',
          issues: [],
        },
        {
          originalText: 'Salt to taste',
          name: 'Salt to taste',
          quantity: null,
          status: 'unquantified',
          issues: [],
        },
      ],
      instructionProjection: {
        validatedUses: 2,
        uncertainUses: 2,
        sections: [
          {
            sectionId: 'sec-sauce',
            name: 'Sauce',
            steps: [
              {
                stepId: 'step-1',
                textRevision: 'rev-1',
                originalText:
                  'Simmer 1 can (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.',
                text: 'Simmer 3 cans (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.',
              },
            ],
          },
          {
            sectionId: 'sec-finish',
            name: 'Finish',
            steps: [
              {
                stepId: 'step-2',
                textRevision: 'rev-2',
                originalText: 'Toss with 200 g pasta and salt to taste.',
                text: 'Toss with 600 g pasta and salt to taste.',
              },
            ],
          },
        ],
      },
    });

    render(
      <RecipeDetailSheet
        recipeId={id}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{ plannerDayLabel: 'Wednesday, October 14' }}
      />
    );

    const instructions = await screen.findByRole('region', { name: 'Instructions' });
    await waitFor(() =>
      expect(
        within(instructions).getByText(
          'Simmer 2 cans (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.'
        )
      ).toBeVisible()
    );
    expect(within(instructions).getByRole('heading', { name: 'Sauce' })).toBeVisible();
    expect(within(instructions).getByRole('heading', { name: 'Finish' })).toBeVisible();
    expect(
      within(instructions).getByText('Toss with 400 g pasta and salt to taste.')
    ).toBeVisible();
    expect(screen.queryByTestId('recipe-instruction-limitation')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() =>
      expect(
        within(instructions).getByText(
          'Simmer 3 cans (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.'
        )
      ).toBeVisible()
    );
    expect(
      within(instructions).getByText('Toss with 600 g pasta and salt to taste.')
    ).toBeVisible();
    expect(screen.queryByTestId('recipe-instruction-limitation')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-original-quantities'));
    expect(
      within(instructions).getByText(
        'Simmer 1 can (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.'
      )
    ).toBeVisible();
    expect(
      within(instructions).getByText('Toss with 200 g pasta and salt to taste.')
    ).toBeVisible();

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset view' }));
    expect(
      within(instructions).getByText(
        'Simmer 2 cans (400 g) tomatoes with a pinch of chili for 20 minutes at 180 °C.'
      )
    ).toBeVisible();
    expect(
      within(instructions).getByText('Toss with 400 g pasta and salt to taste.')
    ).toBeVisible();
  });

  it('renders reduced whole and mixed fractions for scaled ingredients on recipe detail', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440999';
    mockGetRecipe.mockResolvedValueOnce({
      id,
      name: 'Pancakes',
      servings: 4,
      isReady: true,
      ingredients: ['1 cup flour', '1 cup milk'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      recipeInstructions: [{ text: 'Whisk 1 cup flour with 1 cup milk.' }],
    });
    mockGetIngredientPreview.mockResolvedValueOnce({
      recipeId: id,
      contentRevision: 'rev-pancakes',
      contextKey: 'ctx-pancakes-6',
      baseServings: 4,
      targetServings: 6,
      factor: 1.5,
      version: 'ver-pancakes-6',
      status: 'scaled',
      lines: [
        {
          originalText: '1 cup flour',
          displayText: '6/4 cups flour',
          name: 'flour',
          quantity: 1.5,
          unitText: 'cups',
          status: 'scaled',
          issues: [],
        },
        {
          originalText: '2/3 cup milk',
          displayText: '4/2 cups milk',
          name: 'milk',
          quantity: 2,
          unitText: 'cups',
          status: 'scaled',
          issues: [],
        },
      ],
      instructionProjection: {
        validatedUses: 1,
        uncertainUses: 0,
        sections: [
          {
            sectionId: 'sec-batter',
            name: null,
            steps: [
              {
                stepId: 'step-batter',
                textRevision: 'rev-step',
                originalText: 'Whisk 1 cup flour with 1 cup milk.',
                text: 'Whisk 1 1/2 cups flour with 2 cups milk.',
              },
            ],
          },
        ],
      },
    });

    render(<RecipeDetailSheet recipeId={id} onClose={vi.fn()} onUseForDay={vi.fn()} />);

    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));

    const list = await screen.findByTestId('recipe-ingredient-preview');
    expect(list).toHaveTextContent('1 1/2 cups flour');
    expect(list).toHaveTextContent('2 cups milk');
    expect(list).not.toHaveTextContent('6/4');
    expect(list).not.toHaveTextContent('4/2');
    const instructions = screen.getByRole('region', { name: 'Instructions' });
    expect(
      within(instructions).getByText('Whisk 1 1/2 cups flour with 2 cups milk.')
    ).toBeVisible();
  });

  it('places prepared and neutral status banners above the hero in the scrollable reading region while keeping alert tone in the planning dock', async () => {
    const onRetryTarget = vi.fn();
    const onSecondaryPlanningAction = vi.fn();

    const { rerender } = render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{
          planningEnabled: true,
          planningMessage: 'Prepared on Thu, Nov 26',
          planningMessageTone: 'prepared',
          planningActionLabel: 'Plan for another day',
          onRetryTarget: onRetryTarget,
          secondaryPlanningActionLabel: 'Open Thu, Nov 26 in Planner',
          onSecondaryPlanningAction: onSecondaryPlanningAction,
          secondaryPlanningTestId: 'action-open-day-in-planner',
        }}
      />
    );

    const reading = await screen.findByTestId('recipe-detail-reading');
    const hero = screen.getByTestId('recipe-detail-hero');
    const planningActions = screen.getByTestId('recipe-planning-actions');
    const preparedBanner = within(reading).getByTestId('recipe-planning-status-banner');
    expect(preparedBanner).toHaveAttribute('role', 'status');
    expect(preparedBanner).toHaveTextContent('Prepared on Thu, Nov 26');
    expect(preparedBanner).toHaveClass('border-garden-line', 'bg-sage-50', 'text-garden-ink');
    expect(
      Boolean(preparedBanner.compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    expect(within(planningActions).queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    const primary = screen.getByTestId('action-add-to-day');
    const secondary = screen.getByTestId('action-open-day-in-planner');
    expect(primary).toHaveTextContent('Plan for another day');
    expect(secondary).toHaveTextContent('Open Thu, Nov 26 in Planner');
    fireEvent.click(primary);
    fireEvent.click(secondary);
    expect(onRetryTarget).toHaveBeenCalledOnce();
    expect(onSecondaryPlanningAction).toHaveBeenCalledOnce();

    rerender(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{
          planningEnabled: true,
          planningMessage: 'Your household is still voting on Thu, Nov 26.',
          planningMessageTone: 'status',
          planningActionLabel: 'Open voting in Planner',
          onRetryTarget: onRetryTarget,
        }}
      />
    );

    const votingBanner = within(reading).getByTestId('recipe-planning-status-banner');
    expect(votingBanner).toHaveAttribute('role', 'status');
    expect(votingBanner).toHaveTextContent('Your household is still voting on Thu, Nov 26.');
    expect(votingBanner).toHaveClass('border-chrome-line', 'bg-white', 'text-ink-body');
    expect(within(planningActions).queryByRole('status')).not.toBeInTheDocument();

    rerender(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{
          planningEnabled: true,
          planningMessage: 'Your plan changed. Review the selected day in Planner.',
          planningMessageTone: 'alert',
          planningActionLabel: 'Review plan',
          onRetryTarget: onRetryTarget,
        }}
      />
    );

    const alert = await within(planningActions).findByRole('alert');
    expect(alert).toHaveTextContent('Your plan changed. Review the selected day in Planner.');
    expect(alert).toHaveClass('border-hearth-line', 'bg-terracotta-50', 'text-hearth-ink');
    expect(screen.queryByTestId('recipe-planning-status-banner')).not.toBeInTheDocument();
  });

  it('passes loaded recipe and projection into CooksMode without re-fetching getRecipe or getIngredientProjection', async () => {
    const recipe = {
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Shareable Pasta',
      description: 'Tomato pasta for weeknights.',
      imageUrl: '/api/recipes/550e8400-e29b-41d4-a716-446655440111/hero',
      totalTime: 'PT30M',
      rating: 2,
      notes: null,
      isDiscoverable: false,
      sourceType: 'url',
      canReimport: true,
      imageCount: 1,
      finishedDishIndex: 0,
      sourceUrl: 'https://example.com/shareable-pasta',
      isReady: true,
      cuisineType: 'Italian',
      mealTypes: ['Supper', 'Lunch'],
      servings: 4,
      ingredients: ['200 g pasta'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      recipeInstructions: ['Boil 200 g pasta.'],
    };
    mockGetRecipe.mockResolvedValue(recipe);
    mockGetIngredientProjection.mockResolvedValue({
      recipeId: recipe.id,
      supperDate: '2026-05-07',
      context: 'assigned',
      occurrenceId: 'occ-1',
      baseServings: 4,
      targetServings: 8,
      factor: 2,
      servingVersion: 'eight',
      version: 'eight',
      editable: true,
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: 400,
          unitText: 'g',
          status: 'scaled',
        },
      ],
    });

    render(
      <RecipeDetailSheet
        recipeId={recipe.id}
        ingredientContext={{ context: 'assigned', supperDate: '2026-05-07', occurrenceId: 'occ-1' }}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{
          sourceDayLabel: 'Thursday, May 7',
          plannedDayLabel: 'Thursday, May 7',
          onOpenPlannedDay: vi.fn(),
        }}
      />
    );

    await screen.findByText('400 g pasta');
    const recipeCallsBeforeCook = mockGetRecipe.mock.calls.length;
    const projectionCallsBeforeCook = mockGetIngredientProjection.mock.calls.length;

    fireEvent.click(screen.getByTestId('action-cooks-mode'));

    const overlay = await screen.findByTestId('cooks-mode-overlay');
    expect(overlay).toBeInTheDocument();
    expect(await within(overlay).findByText('400 g pasta')).toBeInTheDocument();
    expect(mockGetRecipe).toHaveBeenCalledTimes(recipeCallsBeforeCook);
    expect(mockGetIngredientProjection).toHaveBeenCalledTimes(projectionCallsBeforeCook);
  });

  it('shows honesty notice when projectedSteps exists with zero scaled spans, renders scaled/unscaled spans and marginalia in dated and 2/4/6 previews, and edits untouched originalText on v3 recipes', async () => {
    const id = '550e8400-e29b-41d4-a716-446655440333';
    mockGetRecipe.mockResolvedValue({
      id,
      name: 'Glazed Chicken',
      servings: 2,
      isReady: true,
      contentSchemaVersion: 3,
      contentRevision: 'rev-v3',
      mealTypes: ['Supper'],
      ingredients: ['2 cloves garlic', '2 tbsp sesame oil'],
      ingredientLines: [
        {
          id: '550e8400-e29b-41d4-a716-446655440334',
          description: 'cloves garlic',
          amount: { kind: 'scalar', value: { n: '2', d: '1' } },
          amountText: '2',
          unit: { text: 'cloves', definitionId: null },
          scaling: 'proportional',
          package: null,
          shopping: { name: 'garlic', foodId: null, mappingRevision: null },
          provenance: { origin: 'source', sourceRef: null, protectedFields: [] },
        },
      ],
      instructionSections: [
        {
          id: '550e8400-e29b-41d4-a716-446655440335',
          name: 'Instructions',
          steps: [
            {
              id: '550e8400-e29b-41d4-a716-446655440336',
              text: 'Add 2 cloves garlic and half the oil.',
              textRevision: 'tr-1',
              bindings: [],
            },
          ],
        },
      ],
      recipeInstructions: [
        {
          '@type': 'HowToSection',
          name: 'Instructions',
          itemListElement: [
            { '@type': 'HowToStep', text: 'Add 2 cloves garlic and half the oil.' },
          ],
        },
      ],
    });
    mockGetIngredientProjection.mockResolvedValue({
      recipeId: id,
      supperDate: '2026-10-14',
      context: 'proposed',
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      version: 'dated-zero-scaled',
      status: 'scaled',
      editable: true,
      lines: [
        {
          ingredientLineId: '550e8400-e29b-41d4-a716-446655440334',
          stepNumbers: [1],
          originalText: '2 cloves garlic',
          name: 'garlic',
          quantity: 4,
          unitText: 'cloves',
          status: 'scaled',
          issues: [],
        },
      ],
      instructionProjection: {
        validatedUses: 1,
        uncertainUses: 0,
        sections: [
          {
            sectionId: '550e8400-e29b-41d4-a716-446655440335',
            name: 'Instructions',
            steps: [
              {
                stepId: '550e8400-e29b-41d4-a716-446655440336',
                textRevision: 'tr-1',
                originalText: 'Add 2 cloves garlic and half the oil.',
                text: 'Add 2 cloves garlic and half the oil.',
                projectedSpans: [{ start: 24, end: 36, kind: 'unscaled' }],
                originalSpans: [{ start: 24, end: 36 }],
                marginalia: null,
              },
            ],
          },
        ],
      },
    });
    mockGetIngredientPreview.mockResolvedValue({
      recipeId: id,
      baseServings: 2,
      targetServings: 6,
      factor: 3,
      version: 'preview-6-spans',
      status: 'scaled',
      lines: [
        {
          ingredientLineId: '550e8400-e29b-41d4-a716-446655440334',
          stepNumbers: [1],
          originalText: '2 cloves garlic',
          name: 'garlic',
          quantity: 6,
          unitText: 'cloves',
          status: 'scaled',
          issues: [],
        },
      ],
      instructionProjection: {
        validatedUses: 2,
        uncertainUses: 0,
        sections: [
          {
            sectionId: '550e8400-e29b-41d4-a716-446655440335',
            name: 'Instructions',
            steps: [
              {
                stepId: '550e8400-e29b-41d4-a716-446655440336',
                textRevision: 'tr-1',
                originalText: 'Add 2 cloves garlic and half the oil.',
                text: 'Add 6 cloves garlic and half the oil.',
                projectedSpans: [
                  { start: 4, end: 12, kind: 'scaled' },
                  { start: 24, end: 36, kind: 'unscaled' },
                ],
                originalSpans: [
                  { start: 4, end: 12 },
                  { start: 24, end: 36 },
                ],
                marginalia: '↳ rice vinegar: 60 ml · spice: 24 g',
              },
            ],
          },
        ],
      },
    });

    render(
      <RecipeDetailSheet
        recipeId={id}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{ plannerDayLabel: 'Wednesday, October 14' }}
      />
    );

    const instructions = await screen.findByRole('region', { name: 'Instructions' });
    await waitFor(() =>
      expect(screen.getByTestId('recipe-instruction-limitation')).toHaveTextContent(
        'Ingredients are adjusted; step amounts remain original.'
      )
    );
    expect(within(instructions).queryAllByRole('heading', { name: 'Instructions' })).toHaveLength(
      1
    );
    const unscaledOnly = instructions.querySelector('[data-span-kind="unscaled"]');
    expect(unscaledOnly).toHaveTextContent('half the oil');
    expect(unscaledOnly).toHaveClass('font-bold', 'text-ink-body');

    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() =>
      expect(screen.queryByTestId('recipe-instruction-limitation')).not.toBeInTheDocument()
    );
    const scaledSpan = instructions.querySelector('[data-span-kind="scaled"]');
    expect(scaledSpan).toHaveTextContent('6 cloves');
    expect(scaledSpan).toHaveClass(
      'font-bold',
      'text-hearth-ink',
      'underline',
      'decoration-current',
      'decoration-2',
      'underline-offset-4'
    );
    expect(within(instructions).getByTestId('step-marginalia')).toHaveTextContent(
      '↳ rice vinegar: 60 ml · spice: 24 g'
    );

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));
    expect(await screen.findByTestId('recipe-edit-step-0')).toHaveValue(
      'Add 2 cloves garlic and half the oil.'
    );
  });
});
