vi.mock('@/hooks/useMediaQuery', () => ({ useMediaQuery: () => false }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/recipes',
  useRouter: () => ({ push: vi.fn() }),
}));
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resetOverlayHistoryForTests } from '@/lib/navigation/overlayHistory';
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

beforeEach(() => {
  sessionStorage.clear();
  resetOverlayHistoryForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RecipeDetailSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGotoItems = [];
    mockSaveGoTo.mockImplementation(async (dto) => {
      mockGotoItems = dto.items;
    });
    mockAddToast.mockReturnValue('recipe-share-preparation');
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
    mockUpdateRecipe.mockImplementation(async (_id, updates) => {
      const current = await mockGetRecipe();
      const { totalTime, ...rest } = updates;
      return {
        ...current,
        ...rest,
        ...(totalTime === undefined ? {} : { totalTime: totalTime ?? '' }),
      };
    });
    mockGetRecipeShareBundle.mockResolvedValue({
      version: '1.0',
      recipe: {
        name: 'Shareable Pasta',
        ingredients: ['Pasta', 'Sauce'],
        contentSchemaVersion: 2,
        contentRevision: 'r1',
        instructions: ['Boil pasta'],
        isSynthesized: false,
      },
      info: {
        exportedAtUtc: new Date('2026-05-14T16:00:00Z'),
        bundleSource: 'wfs-share',
        appVersion: '0.1.0',
      },
      hero: null,
      originals: [],
    });
    mockDownloadRecipeBundleFile.mockResolvedValue(undefined);
  });

  const editProps = {
    recipeId: '550e8400-e29b-41d4-a716-446655440111',
    plannerDayLabel: null,
    onClose: vi.fn(),
    onUseForDay: vi.fn(),
  };
  it('exposes the dated action directly, suppresses duplicates and retains visible failure', async () => {
    let reject!: (error: Error) => void;
    const onUseForDay = vi.fn(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        })
    );
    render(
      <RecipeDetailSheet
        {...editProps}
        onUseForDay={onUseForDay}
        planning={{ plannerDayLabel: 'Wednesday, May 13' }}
      />
    );
    const action = await screen.findByTestId('action-add-to-day');
    expect(action).toHaveAccessibleName('Plan for Wednesday, May 13');
    expect(screen.queryByTestId('action-cook-tonight')).not.toBeInTheDocument();
    fireEvent.click(action);
    fireEvent.click(action);
    expect(action).toBeDisabled();
    expect(onUseForDay).toHaveBeenCalledTimes(1);
    await act(async () => reject(new Error('Your plan changed. Review Wednesday.')));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your plan changed. Review Wednesday.'
    );
    expect(action).toBeEnabled();
    expect(screen.getByTestId('recipe-detail-sheet')).toBeInTheDocument();
  });

  async function enterServingsEdit() {
    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    return screen.findByTestId('recipe-edit-servings-input');
  }
  it.each([
    [4, '3', 3],
    [null, '2', 2],
    [null, '', undefined],
  ])('saves the serving draft %s → %s', async (initial, draft, expected) => {
    mockGetRecipe.mockResolvedValue({ ...(await mockGetRecipe()), servings: initial });
    render(<RecipeDetailSheet {...editProps} />);
    const input = await enterServingsEdit();
    expect(input).toHaveValue(initial == null ? '' : String(initial));
    expect(input).toHaveAccessibleName('Servings');
    fireEvent.change(input, { target: { value: draft } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        editProps.recipeId,
        expect.objectContaining(expected === undefined ? {} : { servings: expected })
      )
    );
    if (expected === undefined)
      expect(mockUpdateRecipe.mock.calls.at(-1)?.[1]).not.toHaveProperty('servings');
    await waitFor(() => expect(screen.queryByTestId('recipe-edit-servings-input')).toBeNull());
    if (expected)
      expect(screen.getByTestId('recipe-servings')).toHaveTextContent(`${expected} servings`);
  });
  it.each(['', '0', '-1', '1.5', '2147483648', 'abc', '1e2'])(
    'rejects invalid known count %s with an associated error',
    async (value) => {
      mockGetRecipe.mockResolvedValue({ ...(await mockGetRecipe()), servings: 4 });
      render(<RecipeDetailSheet {...editProps} />);
      const input = await enterServingsEdit();
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveAccessibleDescription('Enter a whole number from 1 to 2147483647.');
      expect(screen.getByTestId('recipe-save-edits')).toBeDisabled();
      expect(screen.getByTestId('recipe-servings')).toHaveTextContent('4 servings');
    }
  );
  it('edits only details for a recipe that has no current content yet', async () => {
    const current = await mockGetRecipe();
    mockGetRecipe.mockResolvedValue({
      ...current,
      contentSchemaVersion: undefined,
      contentRevision: undefined,
      servings: 4,
    });
    render(<RecipeDetailSheet {...editProps} />);

    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    const name = await screen.findByDisplayValue('Shareable Pasta');
    expect(screen.queryByTestId('recipe-edit-servings-input')).toBeNull();
    fireEvent.change(name, {
      target: { value: 'Renamed Pasta' },
    });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));

    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    const [, updates] = mockUpdateRecipe.mock.calls[0]!;
    expect(updates).toMatchObject({ name: 'Renamed Pasta' });
    for (const field of [
      'ingredientLines',
      'instructionSections',
      'expectedContentRevision',
      'servings',
    ])
      expect(updates).not.toHaveProperty(field);
  });

  it('discards on Cancel and retains the draft after failure for retry', async () => {
    mockGetRecipe.mockResolvedValue({ ...(await mockGetRecipe()), servings: 4 });
    render(<RecipeDetailSheet {...editProps} />);
    let input = await enterServingsEdit();
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));
    expect(mockUpdateRecipe).not.toHaveBeenCalled();
    input = await enterServingsEdit();
    expect(input).toHaveValue('4');
    fireEvent.change(input, { target: { value: '3' } });
    mockUpdateRecipe.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await screen.findByText('Could not save changes. Try again.');
    expect(input).toHaveValue('3');
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('4 servings');
    expect(screen.queryByRole('button', { name: 'Check saved recipe' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('recipe-save-edits')).toBeEnabled());
    const failure = screen
      .getByText('Could not save changes. Try again.')
      .closest('[role="alert"]');
    expect(failure).toHaveClass('bg-terracotta-50', 'border-hearth-line');
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() => expect(screen.queryByTestId('recipe-edit-servings-input')).toBeNull());
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('3 servings');
  });

  it('edits, clears, and validates total cooking time in minutes', async () => {
    mockGetRecipe.mockResolvedValue({ ...(await mockGetRecipe()), totalTime: 'PT30M' });
    render(<RecipeDetailSheet {...editProps} />);

    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));

    const timeInput = await screen.findByTestId('recipe-edit-total-time-input');
    expect(timeInput).toHaveValue('30');
    expect(timeInput).toHaveAccessibleName('Time (minutes)');

    fireEvent.change(timeInput, { target: { value: '0' } });
    expect(timeInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('recipe-edit-total-time-error')).toHaveTextContent(
      'Enter a whole number of minutes from 1 to 10080.'
    );
    expect(screen.getByTestId('recipe-save-edits')).toBeDisabled();

    fireEvent.change(timeInput, { target: { value: '90' } });
    expect(screen.getByTestId('recipe-save-edits')).toBeEnabled();
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        editProps.recipeId,
        expect.objectContaining({ totalTime: 'PT1H30M' })
      )
    );
    await waitFor(() => expect(screen.queryByTestId('recipe-edit-total-time-input')).toBeNull());
    expect(screen.getByTestId('recipe-ready-in')).toHaveTextContent(/1H 30 MINS/i);

    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    const timeInputAgain = await screen.findByTestId('recipe-edit-total-time-input');
    expect(timeInputAgain).toHaveValue('90');
    fireEvent.change(timeInputAgain, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    await waitFor(() =>
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        editProps.recipeId,
        expect.objectContaining({ totalTime: null })
      )
    );
    await waitFor(() => expect(screen.queryByTestId('recipe-edit-total-time-input')).toBeNull());
    expect(screen.queryByTestId('recipe-ready-in')).toBeNull();
  });
  it('resets a draft and validation when the recipe identity changes', async () => {
    const known = { ...(await mockGetRecipe()), servings: 4 };
    mockGetRecipe.mockResolvedValue(known);
    const view = render(<RecipeDetailSheet {...editProps} />);
    fireEvent.change(await enterServingsEdit(), { target: { value: '0' } });
    const id = '550e8400-e29b-41d4-a716-446655440112';
    mockGetRecipe.mockResolvedValue({ ...known, id, servings: null });
    view.rerender(<RecipeDetailSheet {...editProps} recipeId={id} />);
    await screen.findByTestId('action-gear-menu');
    const input = await enterServingsEdit();
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('aria-invalid', 'false');
  });

  it('ignores a completed save from the previous recipe identity', async () => {
    const known = { ...(await mockGetRecipe()), servings: 4 };
    mockGetRecipe.mockResolvedValue(known);
    let finish!: () => void;
    mockUpdateRecipe.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const view = render(<RecipeDetailSheet {...editProps} />);
    fireEvent.change(await enterServingsEdit(), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    const id = '550e8400-e29b-41d4-a716-446655440112';
    mockGetRecipe.mockResolvedValue({ ...known, id, servings: null });
    view.rerender(<RecipeDetailSheet {...editProps} recipeId={id} />);
    const input = await enterServingsEdit();
    fireEvent.change(input, { target: { value: '2' } });
    await act(async () => finish());
    expect(input).toHaveValue('2');
    expect(screen.queryByTestId('recipe-servings')).toBeNull();
  });

  it('ignores a save from an earlier visit when returning to the same recipe', async () => {
    const known = { ...(await mockGetRecipe()), servings: 4 };
    mockGetRecipe.mockResolvedValue(known);
    let finish!: () => void;
    mockUpdateRecipe.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        })
    );
    const view = render(<RecipeDetailSheet {...editProps} />);
    fireEvent.change(await enterServingsEdit(), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));
    const otherId = '550e8400-e29b-41d4-a716-446655440112';
    mockGetRecipe.mockResolvedValue({ ...known, id: otherId, servings: null });
    view.rerender(<RecipeDetailSheet {...editProps} recipeId={otherId} />);
    await screen.findByRole('heading', { name: 'Ingredients' });
    mockGetRecipe.mockResolvedValue(known);
    view.rerender(<RecipeDetailSheet {...editProps} />);
    const input = await screen.findByTestId('recipe-edit-servings-input');
    expect(input).toHaveValue('3');
    await waitFor(() => expect(screen.getByTestId('recipe-save-edits')).toBeEnabled());
    fireEvent.change(input, { target: { value: '2' } });
    await act(async () => finish());
    expect(input).toBeInTheDocument();
    expect(input).toHaveValue('2');
    expect(screen.getByTestId('recipe-servings')).toHaveTextContent('4 servings');
  });

  it.each([4, 1])(
    'shows the read-only %s original serving basis once beside portion controls',
    async (servings) => {
      const recipe = await mockGetRecipe();
      mockGetRecipe.mockResolvedValue({
        ...recipe,
        servings,
        ingredients: ['510 g beef', '340 g pasta'],
      });
      render(<RecipeDetailSheet recipeId={recipe.id} onClose={vi.fn()} onUseForDay={vi.fn()} />);
      const heading = await screen.findByRole('heading', {
        name: new RegExp(`Ingredients.*${servings} ${servings === 1 ? 'serving' : 'servings'}`),
      });
      expect(heading.querySelector('button, input, [tabindex]')).toBeNull();
      expect(screen.getByTestId('recipe-servings')).toHaveTextContent(
        `${servings} ${servings === 1 ? 'serving' : 'servings'}`
      );
      expect(
        screen.queryByText(
          `Original recipe: ${servings} ${servings === 1 ? 'serving' : 'servings'}`
        )
      ).not.toBeInTheDocument();
      expect(screen.getByText('510 g beef')).toBeInTheDocument();
      expect(screen.getByText('340 g pasta')).toBeInTheDocument();
    }
  );

  it('clears the prior count while another identity loads and when its count is unknown', async () => {
    const known = { ...(await mockGetRecipe()), servings: 4 };
    mockGetRecipe.mockResolvedValueOnce(known);
    const props = {
      recipeId: known.id,
      plannerDayLabel: null,
      onClose: vi.fn(),
      onUseForDay: vi.fn(),
    };
    const view = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-servings');
    let finish!: (value: unknown) => void;
    mockGetRecipe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const nextId = '550e8400-e29b-41d4-a716-446655440112';
    view.rerender(<RecipeDetailSheet {...props} recipeId={nextId} />);
    expect(screen.queryByTestId('recipe-servings')).not.toBeInTheDocument();
    await act(async () => finish({ ...known, id: nextId, servings: null }));
    await screen.findByRole('heading', { name: 'Ingredients' });
    expect(screen.queryByTestId('recipe-servings')).not.toBeInTheDocument();
  });

  it('labels both star states and preserves pressed, pending and save feedback', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );
    const add = await screen.findByTestId('action-set-goto');
    expect(add).toHaveTextContent('GOTO');
    expect(add).toHaveAccessibleName('Set as GOTO');
    expect(add).toHaveAttribute('aria-pressed', 'false');
    let finish!: () => void;
    mockSaveGoTo.mockImplementationOnce(
      (dto) =>
        new Promise<void>((resolve) => {
          finish = () => {
            mockGotoItems = dto.items;
            resolve();
          };
        })
    );
    fireEvent.click(add);
    expect(add).toBeDisabled();
    await act(async () => finish());
    const selected = await screen.findByTestId('action-current-goto');
    expect(selected).toHaveTextContent('GOTO');
    expect(selected).toHaveAccessibleName('Remove from GOTO');
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    expect(mockAddToast).not.toHaveBeenCalled();

    let removeFinish!: () => void;
    mockSaveGoTo.mockImplementationOnce(
      (dto) =>
        new Promise<void>((resolve) => {
          removeFinish = () => {
            mockGotoItems = dto.items;
            resolve();
          };
        })
    );
    fireEvent.click(selected);
    await act(async () => removeFinish());
    const removed = await screen.findByTestId('action-set-goto');
    expect(removed).toHaveAttribute('aria-pressed', 'false');
    expect(mockAddToast).not.toHaveBeenCalled();

    let readdFinish!: () => void;
    mockSaveGoTo.mockImplementationOnce(
      (dto) =>
        new Promise<void>((resolve) => {
          readdFinish = () => {
            mockGotoItems = dto.items;
            resolve();
          };
        })
    );
    fireEvent.click(removed);
    await act(async () => readdFinish());
    const reselected = await screen.findByTestId('action-current-goto');

    mockSaveGoTo.mockRejectedValueOnce(new Error('offline'));
    fireEvent.click(reselected);
    await waitFor(() => expect(reselected).not.toBeDisabled());
    expect(reselected).toHaveAttribute('aria-pressed', 'true');
    expect(mockAddToast).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Could not update GOTO' })
    );
    expect(mockAddToast).toHaveBeenCalledTimes(1);
  });

  it('recovers a failed first read through Retry while Close remains available', async () => {
    mockGetRecipe.mockRejectedValueOnce(new Error('offline'));
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this recipe.');
    expect(screen.getByTestId('action-close-sheet')).toBeEnabled();
    expect(screen.queryByText('Loading recipe...')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('recipe-detail-retry'));
    expect(await screen.findByTestId('recipe-detail-name')).toHaveTextContent('Shareable Pasta');
  });

  it('opens a confirmed Planner source day without a second occurrence shortcut', async () => {
    const onOpenPlannedDay = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{
          sourceDayLabel: 'Wednesday, May 6',
          plannedDayLabel: 'Wednesday, May 6',
          onOpenPlannedDay: onOpenPlannedDay,
        }}
      />
    );
    expect(await screen.findByTestId('recipe-planning-actions')).toHaveTextContent(
      'Wednesday, May 6'
    );
    expect(screen.getByTestId('action-cooks-mode')).toHaveAccessibleName('Cook');
    fireEvent.click(screen.getByTestId('action-planned'));
    expect(onOpenPlannedDay).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('action-plan-another-day')).not.toBeInTheDocument();
    expect(screen.queryByTestId('action-cook-this')).not.toBeInTheDocument();
  });
  it('hides old content when a replacement identity fails', async () => {
    const props = {
      recipeId: '550e8400-e29b-41d4-a716-446655440111',
      plannerDayLabel: null,
      onClose: vi.fn(),
      onUseForDay: vi.fn(),
    };
    const view = render(<RecipeDetailSheet {...props} />);
    await screen.findByTestId('recipe-detail-name');
    mockGetRecipe.mockRejectedValueOnce(new Error('offline'));
    view.rerender(<RecipeDetailSheet {...props} recipeId="550e8400-e29b-41d4-a716-446655440112" />);
    await screen.findByRole('alert');
    expect(screen.queryByTestId('recipe-detail-name')).not.toBeInTheDocument();
    expect(screen.queryByTestId('action-cook-this')).not.toBeInTheDocument();
  });

  it('ignores a late read response for a departed recipe identity', async () => {
    let finish!: (recipe: unknown) => void;
    const next = await mockGetRecipe();
    mockGetRecipe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const props = {
      recipeId: '550e8400-e29b-41d4-a716-446655440110',
      plannerDayLabel: null,
      onClose: vi.fn(),
      onUseForDay: vi.fn(),
    };
    const view = render(<RecipeDetailSheet {...props} />);
    view.rerender(<RecipeDetailSheet {...props} recipeId={next.id} />);
    await screen.findByTestId('recipe-detail-name');
    await act(async () => finish({ ...next, id: props.recipeId, name: 'Departed recipe' }));
    expect(screen.getByTestId('recipe-detail-name')).toHaveTextContent('Shareable Pasta');
  });

  it('keeps detail open and explains a failed move to bin', async () => {
    mockDeleteRecipe.mockRejectedValueOnce(new Error('offline'));
    const onClose = vi.fn();
    const onDeleted = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onDeleted={onDeleted}
        onUseForDay={vi.fn()}
      />
    );
    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-move-to-bin'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not move this recipe to the Recycle Bin. Try again.'
    );
    expect(screen.getByTestId('recipe-detail-name')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('surfaces the 409 conflict message returned by the API when moving to Recycle Bin fails', async () => {
    const serverMessage =
      'This recipe is the headline dish for Friday Feast on Friday, May 15. Change or cancel it from Hosting before moving this recipe to the Recycle Bin.';
    mockDeleteRecipe.mockRejectedValueOnce({
      responseStatusCode: 409,
      messageEscaped: serverMessage,
      message: 'unexpected error',
    });
    const onClose = vi.fn();
    const onDeleted = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onDeleted={onDeleted}
        onUseForDay={vi.fn()}
      />
    );
    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-move-to-bin'));
    expect(await screen.findByRole('alert')).toHaveTextContent(serverMessage);
    expect(onClose).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('clears failed move feedback when another recipe opens', async () => {
    mockDeleteRecipe.mockRejectedValueOnce(new Error('offline'));
    const props = {
      recipeId: '550e8400-e29b-41d4-a716-446655440111',
      plannerDayLabel: null,
      onClose: vi.fn(),
      onUseForDay: vi.fn(),
    };
    const view = render(<RecipeDetailSheet {...props} />);
    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-move-to-bin'));
    await screen.findByRole('alert');
    const next = {
      ...(await mockGetRecipe()),
      id: '550e8400-e29b-41d4-a716-446655440112',
      name: 'Next recipe',
    };
    mockGetRecipe.mockResolvedValueOnce(next);
    view.rerender(<RecipeDetailSheet {...props} recipeId={next.id} />);
    expect(await screen.findByTestId('recipe-detail-name')).toHaveTextContent('Next recipe');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders Share in the visible action slot while keeping View Original separate', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('recipe-share-btn')).toBeVisible();
    expect(screen.getByTestId('action-view-original')).toBeVisible();
  });

  it('pushes a history sentinel on mount and calls onClose on popstate', async () => {
    window.history.replaceState({ fromHome: true }, '', '/recipes');
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('recipe-detail-name')).toBeVisible();
    expect(window.history.state?.__wfsOverlay).toBeTruthy();

    act(() => {
      window.history.replaceState({ fromHome: true }, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes via popstate during inline editing and retains recoverable draft', async () => {
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    const servingsInput = await screen.findByTestId('recipe-edit-servings-input');
    fireEvent.change(servingsInput, { target: { value: '8' } });

    act(() => {
      window.history.replaceState({}, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(sessionStorage.length).toBeGreaterThan(0);
  });

  it('blocks popstate dismissal while onUseForDay is pending and allows it after completion', async () => {
    let resolveUse!: () => void;
    const onUseForDay = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveUse = resolve;
        })
    );
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        planning={{
          planningEnabled: true,
          planningActionLabel: 'Add to day',
        }}
        onClose={onClose}
        onUseForDay={onUseForDay}
      />
    );

    const addBtn = await screen.findByTestId('action-add-to-day');
    fireEvent.click(addBtn);
    const sentinelToken = window.history.state?.__wfsOverlay;
    expect(sentinelToken).toBeTruthy();

    const pushSpy = vi.spyOn(window.history, 'pushState');
    act(() => {
      window.history.replaceState({}, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledWith(
      expect.objectContaining({ __wfsOverlay: sentinelToken }),
      '',
      window.location.href
    );

    await act(async () => {
      resolveUse();
    });

    act(() => {
      window.history.replaceState({}, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('pops sentinel cleanly on explicit Close without calling onClose twice', async () => {
    const onClose = vi.fn();
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState({}, '', '/recipes');
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });
    const view = render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('recipe-detail-name')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-close-sheet'));
    expect(onClose).toHaveBeenCalledTimes(1);

    view.unmount();
    await Promise.resolve();
    await Promise.resolve();

    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not call history.back when unmounting after forward route navigation', async () => {
    const backSpy = vi.spyOn(window.history, 'back');
    const view = render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('recipe-detail-name')).toBeVisible();
    window.history.pushState({ nextRoute: true }, '', '/planner');
    view.unmount();
    await Promise.resolve();
    await Promise.resolve();

    expect(backSpy).not.toHaveBeenCalled();
  });

  it('dismisses OriginalPhotosViewer before RecipeDetailSheet on sequential popstate', async () => {
    mockGetRecipe.mockResolvedValueOnce({
      ...(await mockGetRecipe()),
      sourceType: 'photo',
      sourceUrl: null,
      imageCount: 2,
    });
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('action-view-original'));
    expect(await screen.findByTestId('action-close-viewer')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('action-close-viewer')).toBeNull());
    expect(screen.getByTestId('recipe-detail-sheet')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismisses CooksMode before RecipeDetailSheet on sequential popstate', async () => {
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('action-cooks-mode'));
    expect(await screen.findByTestId('cooks-mode-overlay')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('cooks-mode-overlay')).toBeNull());
    expect(screen.getByTestId('recipe-detail-sheet')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismisses RecipeImportIssueSheet before RecipeDetailSheet on sequential popstate', async () => {
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-report-import-issue'));
    expect(await screen.findByTestId('import-issue-save')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('import-issue-save')).toBeNull());
    expect(screen.getByTestId('recipe-detail-sheet')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismisses PairedDuplicateReviewSheet before RecipeDetailSheet on sequential popstate', async () => {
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
      importIssue: {
        reasons: ['duplicate'],
        suspectedDuplicateRecipeId: '550e8400-e29b-41d4-a716-446655440999',
      },
    });
    const onClose = vi.fn();
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        initialReviewDuplicate
        onClose={onClose}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('paired-duplicate-review-sheet')).toBeVisible();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    await waitFor(() => expect(screen.queryByTestId('paired-duplicate-review-sheet')).toBeNull());
    expect(screen.getByTestId('recipe-detail-sheet')).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
