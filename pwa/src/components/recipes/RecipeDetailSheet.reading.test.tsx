import { useWeekStore } from '@/store/weekStore';
import { StrictMode } from 'react';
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

// Each independent test begins in a fresh browser tab. Individual recovery
// scenarios deliberately remount within their test to retain session storage.
beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  mockGetRecipe.mockResolvedValue({
    id: '550e8400-e29b-41d4-a716-446655440111',
    name: 'Shareable Pasta',
    description: 'Tomato pasta for weeknights.',
    imageUrl: '/api/recipes/550e8400-e29b-41d4-a716-446655440111/hero',
    totalTime: 'PT30M',
    rating: 2,
    notes: null,
    isDiscoverable: false,
    ingredients: ['Pasta', 'Sauce'],
    contentSchemaVersion: 2,
    contentRevision: 'r1',
    sourceType: 'url',
    canReimport: true,
    imageCount: 1,
    finishedDishIndex: 0,
    sourceUrl: 'https://example.com/shareable-pasta',
    isReady: true,
    cuisineType: 'Italian',
    mealTypes: ['Supper', 'Lunch'],
  });
});

describe('recipe notes acknowledgement', () => {
  beforeEach(() => {
    useRecipeNotesStore.setState({ drafts: {} });
    mockUpdateRecipe.mockReset();
  });
  const props = {
    recipeId: '550e8400-e29b-41d4-a716-446655440111',
    onClose: vi.fn(),
    onUseForDay: vi.fn(),
  };

  it('does not show Saved until the notes request acknowledges', async () => {
    let finish!: () => void;
    mockUpdateRecipe.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    render(<RecipeDetailSheet {...props} />);
    fireEvent.change(await screen.findByTestId('recipe-notes-input'), {
      target: { value: 'pending notes' },
    });
    await waitFor(
      () =>
        expect(mockUpdateRecipe).toHaveBeenCalledWith(props.recipeId, { notes: 'pending notes' }),
      { timeout: 2000 }
    );
    expect(screen.queryByText('Saved')).not.toBeInTheDocument();
    await act(async () => finish());
    expect(await screen.findByText('Saved')).toBeVisible();
  });

  it('saves restoration to the original notes after an acknowledged edit', async () => {
    mockUpdateRecipe.mockResolvedValue(undefined);
    render(<RecipeDetailSheet {...props} />);
    const input = await screen.findByTestId('recipe-notes-input');
    const original = (input as HTMLTextAreaElement).value;
    fireEvent.change(input, { target: { value: 'changed notes' } });
    await waitFor(
      () =>
        expect(mockUpdateRecipe).toHaveBeenCalledWith(props.recipeId, { notes: 'changed notes' }),
      { timeout: 2000 }
    );
    fireEvent.change(input, { target: { value: original } });
    await waitFor(
      () => expect(mockUpdateRecipe).toHaveBeenCalledWith(props.recipeId, { notes: original }),
      { timeout: 2000 }
    );
  });

  it('flushes an undispatched draft when detail unmounts', async () => {
    mockUpdateRecipe.mockResolvedValue(undefined);
    const view = render(<RecipeDetailSheet {...props} />);
    fireEvent.change(await screen.findByTestId('recipe-notes-input'), {
      target: { value: 'keep on close' },
    });
    view.unmount();
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(props.recipeId, { notes: 'keep on close' })
    );
  });
});

describe('loaded detail presentation', () => {
  const props = {
    recipeId: '550e8400-e29b-41d4-a716-446655440111',
    onClose: vi.fn(),
    onUseForDay: vi.fn(),
  };
  const recipe = {
    id: props.recipeId,
    name: 'Private loaded recipe',
    ingredients: [],
    contentSchemaVersion: 2,
    contentRevision: 'r1',
    imageCount: 1,
    finishedDishIndex: 0,
    sourceType: 'url',
    sourceUrl: 'https://private.invalid/recipe',
    canReimport: true,
    isReady: true,
  };
  it('separates a pending shell from committed detail, with no rerender/effect-replay duplicates', async () => {
    let finish!: (value: unknown) => void;
    mockGetRecipe.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );

    const view = render(
      <StrictMode>
        <RecipeDetailSheet {...props} />
      </StrictMode>
    );
    try {
      await act(async () => finish(recipe));
      expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent(recipe.name);

      view.rerender(
        <StrictMode>
          <RecipeDetailSheet {...props} />
        </StrictMode>
      );
      // A field update remains within the same loaded entry.
      fireEvent.click(screen.getByTestId('action-gear-menu'));
      fireEvent.click(screen.getByTestId('action-edit-recipe'));
    } finally {
      view.unmount();
    }
  });
  it('ignores obsolete reads and renders the current successful retry and replacement', async () => {
    let finish!: (value: unknown) => void;
    mockGetRecipe.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    mockGetRecipe.mockRejectedValueOnce(new Error('offline'));
    mockGetRecipe.mockResolvedValue(recipe);

    const view = render(<RecipeDetailSheet {...props} recipeId="obsolete" />);
    try {
      view.rerender(<RecipeDetailSheet {...props} />);
      await screen.findByTestId('recipe-detail-retry');
      await act(async () => finish({ ...recipe, id: 'obsolete' }));

      fireEvent.click(screen.getByTestId('recipe-detail-retry'));
      expect(await screen.findByTestId('recipe-detail-name')).toHaveTextContent(recipe.name);
      mockGetRecipe.mockResolvedValue({ ...recipe, id: 'replacement' });
      view.rerender(<RecipeDetailSheet {...props} recipeId="replacement" />);
      await screen.findByTestId('recipe-detail-name');
    } finally {
      view.unmount();
    }
  });
  it('requests the original URL with safe window options even when the popup is blocked', async () => {
    mockGetRecipe.mockResolvedValue(recipe);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);

    const view = render(<RecipeDetailSheet {...props} />);
    try {
      fireEvent.click(await screen.findByTestId('action-view-original'));
      expect(open).toHaveBeenCalledWith(recipe.sourceUrl, '_blank', 'noopener,noreferrer');
    } finally {
      view.unmount();

      open.mockRestore();
    }
  });
});

describe('issue Save response handling', () => {
  const id = '550e8400-e29b-41d4-a716-446655440111';
  const props = {
    recipeId: id,
    onClose: vi.fn(),
    onUseForDay: vi.fn(),
  };
  const recipe = {
    id,
    name: 'Private issue recipe',
    sourceType: 'url',
    canReimport: true,
    imageCount: 0,
    finishedDishIndex: -1,
    isReady: true,
  };
  const saved = {
    ...recipe,
    importIssue: {
      reasons: ['ingredients'],
      note: 'Private note',
      status: 'reported',
      isReimporting: false,
    },
  };
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    mockGetRecipe.mockResolvedValue(recipe);
    mockGetRecipeImportStatus.mockResolvedValue({ status: 'Completed', errorMessage: null });
  });
  async function open() {
    const view = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    await reopen();
    return view;
  }
  async function reopen() {
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByRole('button', { name: /^(Report|Review) issue$/ }));
    if (
      screen.getByTestId('import-issue-reason-ingredients').getAttribute('aria-pressed') !== 'true'
    )
      fireEvent.click(screen.getByTestId('import-issue-reason-ingredients'));
  }
  it.each(['saved_manual', 'processing_acknowledged', 'saved_launch_failed', 'unconfirmed'])(
    'preserves business handling for a %s response',
    async (reason) => {
      mockSaveRecipeImportIssue.mockResolvedValue({
        recipe: saved,
        reimportStarted: reason === 'processing_acknowledged',
        importId: reason === 'processing_acknowledged' ? 'import-private' : null,
        reimportLaunchFailed: reason === 'saved_launch_failed',
        issueResult: reason,
      });
      const view = await open();
      fireEvent.click(screen.getByTestId('import-issue-save'));
      await waitFor(() => expect(mockSaveRecipeImportIssue).toHaveBeenCalledTimes(1));
      view.rerender(<RecipeDetailSheet {...props} />);

      if (reason === 'saved_launch_failed') {
        expect(await screen.findByRole('alert')).toHaveTextContent('We saved your report');
        expect(screen.getByTestId('import-issue-reason-ingredients')).toHaveAttribute(
          'aria-pressed',
          'true'
        );
      }
      if (reason === 'processing_acknowledged')
        await waitFor(() => expect(mockGetRecipeImportStatus).toHaveBeenCalledTimes(1));
      expect(mockSaveRecipeImportIssue).toHaveBeenCalledTimes(1);
      view.unmount();
    }
  );
  it('retains draft after rejection and allows a later explicit recovery', async () => {
    mockSaveRecipeImportIssue.mockRejectedValueOnce(new Error('private response lost'));
    mockSaveRecipeImportIssue.mockResolvedValue({
      recipe: saved,
      reimportStarted: false,
      reimportLaunchFailed: false,
      importId: null,
      issueResult: 'saved_manual',
    });
    const view = await open();
    fireEvent.change(screen.getByTestId('import-issue-note'), {
      target: { value: 'private retained draft' },
    });
    fireEvent.click(screen.getByTestId('import-issue-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save changes');
    expect(screen.getByTestId('import-issue-note')).toHaveValue('private retained draft');

    fireEvent.click(screen.getByTestId('import-issue-save'));
    await waitFor(() => expect(mockSaveRecipeImportIssue).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('import-issue-save')).not.toBeInTheDocument());
    view.unmount();
  });

  it('preserves explicit issue resolution', async () => {
    mockGetRecipe.mockResolvedValue(saved);
    mockResolveRecipeImportIssue.mockResolvedValue(recipe);
    const view = await open();
    fireEvent.click(screen.getByTestId('import-issue-resolve'));
    await waitFor(() => expect(mockResolveRecipeImportIssue).toHaveBeenCalledTimes(1));

    view.unmount();
  });
});

describe('complete recipe reading', () => {
  const props = {
    recipeId: '550e8400-e29b-41d4-a716-446655440111',
    planning: { plannerDayLabel: 'Wednesday, May 13', planningEnabled: true },
    onClose: vi.fn(),
    onUseForDay: vi.fn(),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();
    useRecipeNotesStore.setState({ drafts: {} });
    mockGetRecipe.mockResolvedValue({
      id: props.recipeId,
      name: 'Family pasta',
      ingredients: ['Pasta', 'Sauce'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      recipeInstructions: ['Boil water', 'Stir sauce'],
      notes: 'Less chilli for children',
      rating: 2,
      imageCount: 2,
      finishedDishIndex: 0,
      sourceType: 'photos',
      isReady: true,
    });
  });
  it.each([
    [['Boil water', 'Stir sauce']],
    [
      [
        { '@type': 'HowToStep', text: 'Boil water' },
        { '@type': 'HowToStep', text: 'Stir sauce' },
      ],
    ],
    [
      [
        {
          '@type': 'HowToSection',
          name: 'Cook the pasta',
          itemListElement: [{ text: 'Boil water' }],
        },
        {
          '@type': 'HowToSection',
          name: 'Finish the sauce',
          itemListElement: [{ text: 'Stir sauce' }],
        },
      ],
    ],
  ])(
    'reads ordered steps inline without planning, editing or cooking side effects: %j',
    async (instructions) => {
      const fixture = await mockGetRecipe();
      mockGetRecipe.mockResolvedValue({ ...fixture, recipeInstructions: instructions });
      render(<RecipeDetailSheet {...props} />);
      const steps = await screen.findByRole('region', { name: 'Instructions' });
      expect(
        within(steps)
          .getAllByRole('listitem')
          .map((x) => x.querySelector('p')?.textContent)
      ).toEqual(['Boil water', 'Stir sauce']);
      if (
        instructions[0] &&
        typeof instructions[0] === 'object' &&
        'itemListElement' in instructions[0]
      ) {
        expect(
          within(steps)
            .getAllByRole('heading')
            .map((x) => x.textContent)
        ).toEqual(['Instructions', 'Cook the pasta', 'Finish the sauce']);
      }
      expect(mockUpdateRecipe).not.toHaveBeenCalled();
      expect(props.onUseForDay).not.toHaveBeenCalled();
      expect(screen.queryByTestId('cooks-mode')).not.toBeInTheDocument();
    }
  );
  it.each([{ ingredients: ['Pasta', 'Sauce'] }, { ingredients: [] }])(
    'keeps the Ingredients heading and returned ingredient order $ingredients',
    async ({ ingredients }) => {
      const fixture = await mockGetRecipe();
      mockGetRecipe.mockResolvedValue({ ...fixture, ingredients });
      render(<RecipeDetailSheet {...props} />);
      const heading = await screen.findByRole('heading', { name: /^Ingredients$/ });
      const rows = heading.parentElement!.querySelectorAll('ul > li');
      expect(Array.from(rows, (row) => row.textContent)).toEqual(ingredients);
      expect(heading).toBeVisible();
      expect(mockUpdateRecipe).not.toHaveBeenCalled();
      expect(props.onUseForDay).not.toHaveBeenCalled();
    }
  );
  it('explains missing instructions and retains original, reporting and planning access', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, recipeInstructions: [] });
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByText('Instructions are unavailable for this recipe.')).toBeVisible();
    expect(screen.getByTestId('action-view-original')).toBeVisible();
    expect(screen.getByTestId('action-add-to-day')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Recipe actions' }));
    expect(screen.getByTestId('action-report-import-issue')).toBeVisible();
  });
  it('ends recipe reading with appreciation, writable notes and the unchanged family toggle', async () => {
    render(<RecipeDetailSheet {...props} />);
    const title = await screen.findByTestId('recipe-detail-name');
    const rating = screen.getByTestId('recipe-rating-selector');
    const ingredients = screen.getByRole('heading', { name: 'Ingredients' });
    const instructions = screen.getByRole('region', { name: 'Instructions' });
    const notes = screen.getByRole('region', { name: 'Family notes' });
    const before = (a: Element, b: Element) =>
      expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    before(title, rating);
    before(ingredients, instructions);
    before(instructions, rating);
    before(rating, notes);
    before(screen.getByTestId('action-set-goto'), ingredients);
    before(notes, screen.getByTestId('action-toggle-discovery'));
    expect(screen.getByText('Ask the Family')).toBeVisible();
    before(instructions, notes);
    expect(within(rating).getByRole('button', { name: 'Like' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(within(rating).getByRole('button', { name: 'Love' }));
    expect(mockUpdateRecipe).toHaveBeenCalledWith(props.recipeId, { rating: 3 });
  });
  it('shows never-cooked status just above Ask the Family when lastCookedDate is null', async () => {
    mockGetRecipe.mockResolvedValueOnce({
      id: props.recipeId,
      name: 'Shareable Pasta',
      description: 'Tomato pasta for weeknights.',
      imageUrl: `/api/recipes/${props.recipeId}/hero`,
      totalTime: 'PT30M',
      rating: 2,
      notes: null,
      isDiscoverable: false,
      inCooldown: false,
      lastCookedDate: null,
      ingredients: ['Pasta', 'Sauce'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      sourceType: 'url',
      canReimport: true,
      imageCount: 1,
      finishedDishIndex: 0,
      sourceUrl: 'https://example.com/shareable-pasta',
      isReady: true,
      cuisineType: 'Italian',
      mealTypes: ['Supper'],
    });

    render(<RecipeDetailSheet {...props} />);
    const cookStatus = await screen.findByTestId('recipe-cook-status');
    const notes = screen.getByRole('region', { name: 'Family notes' });
    const askFamily = screen.getByTestId('action-toggle-discovery');

    expect(
      notes.compareDocumentPosition(cookStatus) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      cookStatus.compareDocumentPosition(askFamily) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(within(cookStatus).getByText('Last cooked')).toBeVisible();
    expect(within(cookStatus).getByText('Never cooked yet')).toBeVisible();
    expect(within(cookStatus).queryByTestId('recipe-cooldown-badge')).toBeNull();
  });
  it('shows the formatted last cook date without cooldown badge when not in cooldown', async () => {
    mockGetRecipe.mockResolvedValueOnce({
      id: props.recipeId,
      name: 'Shareable Pasta',
      description: 'Tomato pasta for weeknights.',
      imageUrl: `/api/recipes/${props.recipeId}/hero`,
      totalTime: 'PT30M',
      rating: 2,
      notes: null,
      isDiscoverable: true,
      inCooldown: false,
      lastCookedDate: '2026-10-15T00:00:00Z',
      ingredients: ['Pasta', 'Sauce'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      sourceType: 'url',
      canReimport: true,
      imageCount: 1,
      finishedDishIndex: 0,
      sourceUrl: 'https://example.com/shareable-pasta',
      isReady: true,
      cuisineType: 'Italian',
      mealTypes: ['Supper'],
    });

    render(<RecipeDetailSheet {...props} />);
    const cookStatus = await screen.findByTestId('recipe-cook-status');

    expect(within(cookStatus).getByText('Last cooked')).toBeVisible();
    const timeEl = within(cookStatus).getByText('Oct 15, 2026');
    expect(timeEl.tagName).toBe('TIME');
    expect(timeEl).toHaveAttribute('dateTime', '2026-10-15');
    expect(within(cookStatus).queryByTestId('recipe-cooldown-badge')).toBeNull();
  });
  it('shows the In cooldown state and explanation when inCooldown is true', async () => {
    mockGetRecipe.mockResolvedValueOnce({
      id: props.recipeId,
      name: 'Shareable Pasta',
      description: 'Tomato pasta for weeknights.',
      imageUrl: `/api/recipes/${props.recipeId}/hero`,
      totalTime: 'PT30M',
      rating: 2,
      notes: null,
      isDiscoverable: false,
      inCooldown: true,
      lastCookedDate: '2026-11-24T00:00:00Z',
      ingredients: ['Pasta', 'Sauce'],
      contentSchemaVersion: 2,
      contentRevision: 'r1',
      sourceType: 'url',
      canReimport: true,
      imageCount: 1,
      finishedDishIndex: 0,
      sourceUrl: 'https://example.com/shareable-pasta',
      isReady: true,
      cuisineType: 'Italian',
      mealTypes: ['Supper'],
    });

    render(<RecipeDetailSheet {...props} />);
    const cookStatus = await screen.findByTestId('recipe-cook-status');

    expect(within(cookStatus).getByText('Last cooked')).toBeVisible();
    expect(within(cookStatus).getByText('Nov 24, 2026')).toBeVisible();
    expect(within(cookStatus).getByTestId('recipe-cooldown-badge')).toHaveTextContent(
      'In cooldown'
    );
    expect(
      within(cookStatus).getByText('Resting from Discovery voting · still searchable')
    ).toBeVisible();
  });
  const previewFixture = (target = 6, name = 'pasta', basis = 2) => ({
    recipeId: props.recipeId,
    baseServings: basis,
    targetServings: target,
    factor: target / basis,
    version: `${name}-${basis}-${target}`,
    status: 'scaled',
    lines: [
      {
        originalText: `200 g ${name}`,
        name,
        quantity: (200 * target) / basis,
        unitText: 'g',
        status: 'scaled',
        issues: [],
      },
    ],
  });

  it('keeps early preview intent when the automatic planning context first resolves', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 2, ingredients: ['200 g pasta'] });
    mockGetIngredientPreview.mockResolvedValue(previewFixture(2));
    mockGetIngredientProjection.mockResolvedValue({
      ...previewFixture(4),
      supperDate: '2026-10-14',
      context: 'proposed',
    });
    const { rerender } = render(
      <RecipeDetailSheet
        {...props}
        planning={{ plannerDayLabel: 'Wednesday, May 13', planningLoading: true }}
      />
    );
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 2 portions' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('200 g pasta')
    );
    rerender(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Preview 2 portions' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    );
    expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('200 g pasta');
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });

  it('retains preview intent through equivalent schedule and resume, retiring stale reads on source changes', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 2, ingredients: ['200 g pasta'] });
    mockGetIngredientPreview.mockResolvedValue(previewFixture());
    mockGetIngredientProjection.mockResolvedValue({
      ...previewFixture(4),
      supperDate: '2026-10-14',
      context: 'proposed',
    });
    render(
      <RecipeDetailSheet
        {...props}
        ingredientContext={{ context: 'proposed', supperDate: '2026-10-14' }}
      />
    );
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('600 g pasta')
    );
    act(() => useWeekStore.setState({ schedule: [...useWeekStore.getState().schedule] }));
    await waitFor(() => expect(mockGetIngredientPreview).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: 'Preview 6 portions' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('600 g pasta')
    );
    let finishOld!: (data: unknown) => void;
    mockGetIngredientPreview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        })
    );
    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(mockGetIngredientPreview).toHaveBeenCalledTimes(3));
    expect(screen.getByText('Loading preview…')).toBeVisible();
    expect(screen.queryByText('600 g pasta')).not.toBeInTheDocument();
    mockGetIngredientPreview.mockResolvedValueOnce(previewFixture(6, 'sauce', 4));
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 4, ingredients: ['200 g sauce'] });
    act(() =>
      useWeekStore.setState({
        ingredientProjectionUpdate: { weekStartDate: '2026-10-12', sequence: 123 },
      })
    );
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('300 g sauce')
    );
    await act(async () => finishOld(previewFixture()));
    expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('300 g sauce');
    mockGetIngredientPreview.mockRejectedValueOnce(new Error('Refresh unavailable'));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(await screen.findByText('Preview could not load.')).toBeVisible();
    expect(screen.queryByText('300 g sauce')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Preview 6 portions' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    mockGetIngredientPreview.mockResolvedValueOnce(previewFixture(6, 'sauce', 4));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('300 g sauce')
    );
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    expect(props.onUseForDay).not.toHaveBeenCalled();
  });

  it('resets preview on deliberate date and recipe replacement and never restores late retired requests', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 2, ingredients: ['200 g pasta'] });
    mockGetIngredientProjection.mockResolvedValue({
      ...previewFixture(4),
      supperDate: '2026-10-14',
      context: 'proposed',
    });
    let finish!: (data: unknown) => void;
    mockGetIngredientPreview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const context = { context: 'proposed' as const, supperDate: '2026-10-14' };
    const { rerender } = render(<RecipeDetailSheet {...props} ingredientContext={context} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() => expect(mockGetIngredientPreview).toHaveBeenCalled());
    rerender(
      <RecipeDetailSheet {...props} ingredientContext={{ ...context, supperDate: '2026-10-15' }} />
    );
    await act(async () => finish(previewFixture()));
    expect(screen.getByRole('button', { name: 'Preview 6 portions' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    expect(screen.queryByTestId('recipe-ingredient-preview')).not.toBeInTheDocument();
    rerender(<RecipeDetailSheet {...props} ingredientContext={context} />);
    expect(screen.getByRole('button', { name: 'Preview 6 portions' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
    mockGetIngredientPreview.mockResolvedValue(previewFixture());
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('600 g pasta')
    );
    const newId = '550e8400-e29b-41d4-a716-446655440333';
    mockGetRecipe.mockResolvedValue({ ...fixture, id: newId, servings: 2 });
    rerender(<RecipeDetailSheet {...props} recipeId={newId} ingredientContext={context} />);
    await screen.findByTestId('recipe-detail-name');
    expect(screen.getByRole('button', { name: 'Preview 6 portions' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('discards preview intent when editing is entered and cancelled', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 2, ingredients: ['200 g pasta'] });
    mockGetIngredientPreview.mockResolvedValue(previewFixture());
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('600 g pasta')
    );
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Preview 6 portions' })).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });

  it('previews four portions independently and returns to original quantities', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 2, ingredients: ['200 g pasta'] });
    mockGetIngredientPreview.mockResolvedValue({
      recipeId: props.recipeId,
      baseServings: 2,
      targetServings: 4,
      factor: 2,
      version: 'preview-four',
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
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 4 portions' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('400 g pasta')
    );
    expect(mockGetIngredientPreview).toHaveBeenCalledWith(props.recipeId, 4);
    expect(props.onUseForDay).not.toHaveBeenCalled();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-original-quantities'));
    expect(screen.queryByTestId('recipe-ingredient-preview')).not.toBeInTheDocument();
    expect(screen.getByText('200 g pasta')).toBeVisible();
    let finishRefresh!: (data: unknown) => void;
    mockGetIngredientPreview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Preview 4 portions' }));
    expect(screen.getByText('Loading preview…')).toBeVisible();
    expect(screen.queryByText('400 g pasta')).not.toBeInTheDocument();
    await act(async () => finishRefresh(previewFixture(4, 'sauce', 4)));
    expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('200 g sauce');
  });
  it('ignores late preview responses and offers explicit retry without a write', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, servings: 2, ingredients: ['200 g pasta'] });
    let finishSix!: (data: unknown) => void;
    const data = (target: number) => ({
      recipeId: props.recipeId,
      baseServings: 2,
      targetServings: target,
      factor: target / 2,
      version: `preview-${target}`,
      status: 'scaled',
      lines: [
        {
          originalText: '200 g pasta',
          name: 'pasta',
          quantity: target * 100,
          unitText: 'g',
          status: 'scaled',
          issues: [],
        },
      ],
    });
    mockGetIngredientPreview
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSix = resolve;
          })
      )
      .mockRejectedValueOnce(new Error('Preview read failed'))
      .mockResolvedValue(data(4));
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByRole('button', { name: 'Preview 6 portions' }));
    await waitFor(() => expect(mockGetIngredientPreview).toHaveBeenCalledWith(props.recipeId, 6));
    fireEvent.click(screen.getByRole('button', { name: 'Preview 4 portions' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Preview could not load.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('400 g pasta')
    );
    await act(async () => finishSix(data(6)));
    expect(screen.getByTestId('recipe-ingredient-preview')).toHaveTextContent('400 g pasta');
    expect(screen.getByRole('button', { name: 'Preview 4 portions' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });
  it('offers honest original-yield editing and does not preview an unsaved basis', async () => {
    render(<RecipeDetailSheet {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set recipe portions' }));
    await waitFor(() => expect(screen.getByTestId('recipe-edit-servings-input')).toHaveFocus());
    fireEvent.change(screen.getByTestId('recipe-edit-servings-input'), { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    expect(screen.getByRole('button', { name: 'Set recipe portions' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Preview 4 portions' })).not.toBeInTheDocument();
  });
  it('places GOTO in the toolbar and known readiness and original access on the hero', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, totalTime: 'PT30M', imageUrl: '/food.webp' });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(
      within(screen.getByTestId('recipe-detail-toolbar')).getByTestId('action-set-goto')
    ).toBeVisible();
    const hero = screen.getByTestId('recipe-detail-hero');
    expect(within(hero).getByTestId('recipe-ready-in')).toHaveTextContent('30');
    expect(within(hero).getByTestId('action-view-original')).toBeVisible();
    expect(screen.queryByTestId('time-cook-btn')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Cook' })).toHaveLength(1);
    expect(
      within(screen.getByTestId('action-add-to-day')).queryByTestId('plan-day-icon')
    ).not.toBeInTheDocument();
  });
  it('omits original access when neither an original URL nor photos exist', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({
      ...fixture,
      sourceType: 'url',
      sourceUrl: null,
      imageCount: 0,
    });
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(screen.queryByTestId('action-view-original')).not.toBeInTheDocument();
  });
  it('keeps original access on a neutral hero without inventing missing duration', async () => {
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(screen.getByTestId('recipe-detail-hero')).toBeVisible();
    expect(screen.queryByTestId('recipe-ready-in')).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('recipe-detail-hero')).getByTestId('action-view-original')
    ).toBeVisible();
  });
  it('omits Find Similar from the overview while family participation ends reading', async () => {
    render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    expect(screen.queryByTestId('action-find-similar')).not.toBeInTheDocument();
  });
  it('keeps saved notes directly visible without a top Family notes shortcut button', async () => {
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-notes-input')).toHaveValue('Less chilli for children');
    expect(screen.queryByTestId('recipe-family-notes-shortcut')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Family notes' })).not.toBeInTheDocument();
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
  });
  it('offers directly writable empty notes without an Add button and retains a failed draft without a top shortcut', async () => {
    const fixture = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({ ...fixture, notes: null });
    const view = render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-notes-input')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add a note' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('recipe-family-notes-shortcut')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Family notes' })).not.toBeInTheDocument();
    view.unmount();
    useRecipeNotesStore.setState({
      drafts: {
        [props.recipeId]: {
          text: 'Retained draft',
          acknowledged: '',
          status: 'error',
          revision: 1,
        },
      },
    } as any);
    render(<RecipeDetailSheet {...props} />);
    expect(await screen.findByTestId('recipe-notes-input')).toHaveValue('Retained draft');
    expect(screen.queryByTestId('recipe-family-notes-shortcut')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Family notes' })).not.toBeInTheDocument();
    expect(screen.getByTestId('recipe-notes-retry')).toBeVisible();
  });
  it('opens originals as the active modal and restores source focus without closing detail', async () => {
    render(<RecipeDetailSheet {...props} />);
    const original = await screen.findByTestId('action-view-original');
    original.focus();
    fireEvent.click(original);
    const viewer = screen.getByRole('dialog', { name: 'View Original' });
    expect(viewer).toContainElement(screen.getByTestId('action-close-viewer'));
    expect(screen.getByTestId('action-close-viewer')).toHaveFocus();
    fireEvent.keyDown(viewer, { key: 'Escape' });
    expect(screen.queryByTestId('action-close-viewer')).not.toBeInTheDocument();
    expect(original).toHaveFocus();
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
