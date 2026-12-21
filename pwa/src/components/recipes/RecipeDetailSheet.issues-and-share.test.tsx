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
  it('uses the authoritative save response to switch from report to review mode', async () => {
    mockSaveRecipeImportIssue.mockResolvedValue({
      recipe: {
        ...(await mockGetRecipe()),
        importIssue: { reasons: ['ingredients'], note: null, status: 'reported' },
      },
      reimportStarted: false,
      reimportLaunchFailed: false,
      importId: null,
    });
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ingredients' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockSaveRecipeImportIssue).toHaveBeenCalledWith(
        '550e8400-e29b-41d4-a716-446655440111',
        { reasons: ['ingredients'], note: null }
      )
    );
    expect(await screen.findByLabelText('Recipe reported')).toBeVisible();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    expect(screen.getByRole('button', { name: 'Review issue' })).toBeVisible();
  });

  it('applies the idempotent resolve response, closes the report sheet, and toasts success', async () => {
    const recipeWithIssue = {
      ...(await mockGetRecipe()),
      importIssue: { reasons: ['steps'], note: null, status: 'readyToReview' },
    };
    mockGetRecipe.mockResolvedValue(recipeWithIssue);
    mockResolveRecipeImportIssue.mockResolvedValue({ ...recipeWithIssue, importIssue: null });
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    const readyTrigger = await screen.findByLabelText('Recipe ready for review');
    expect(readyTrigger).toHaveClass('h-12', 'w-12', 'bg-sage-50', 'text-garden-ink');
    expect(screen.getByTestId('recipe-detail-hero')).toContainElement(readyTrigger);
    expect(screen.getByTestId('recipe-detail-toolbar')).not.toContainElement(readyTrigger);
    expect(
      within(readyTrigger).getByTestId('recipe-import-issue-status-readyToReview')
    ).toBeVisible();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Review issue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark as resolved' }));

    await waitFor(() =>
      expect(mockResolveRecipeImportIssue).toHaveBeenCalledWith(recipeWithIssue.id)
    );
    expect(screen.queryByRole('dialog', { name: 'Review issue' })).toBeNull();
    expect(screen.queryByLabelText(/Recipe (reported|updated)/)).toBeNull();
    expect(mockAddToast).not.toHaveBeenCalled();
  });

  it('omits toasts for manual import-issue saves while keeping re-import failure toast guidance', async () => {
    const initialRecipe = await mockGetRecipe();
    mockSaveRecipeImportIssue.mockResolvedValueOnce({
      recipe: {
        ...initialRecipe,
        importIssue: { reasons: ['ingredients'], note: null, status: 'reported' },
      },
      reimportStarted: false,
      reimportLaunchFailed: false,
      importId: null,
    });
    render(
      <RecipeDetailSheet recipeId={initialRecipe.id} onClose={vi.fn()} onUseForDay={vi.fn()} />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ingredients' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSaveRecipeImportIssue).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'Report issue' })).toBeNull();
    expect(mockAddToast).not.toHaveBeenCalled();

    mockSaveRecipeImportIssue.mockResolvedValue({
      recipe: {
        ...initialRecipe,
        importIssue: {
          reasons: ['steps'],
          note: 'Updated note',
          status: 'reported',
          reimportFailureMessage: 'We could not re-import this recipe.',
        },
      },
      reimportStarted: false,
      reimportLaunchFailed: false,
      importId: null,
    });
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Review issue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Steps' }));
    fireEvent.change(screen.getByLabelText('What should we check?'), {
      target: { value: 'Updated note' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(mockAddToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Saved for review. Add new detail if you want us to try re-importing again.',
      })
    );
  });

  it('uploads detail photos without an intermediate toast while keeping regeneration and failure toasts', async () => {
    mockUploadRecipeOriginal.mockResolvedValueOnce(undefined);
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-name');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));

    const input = await screen.findByLabelText('Take a photo for hero image');
    const file = new File(['photo-bytes'], 'dish.jpg', { type: 'image/jpeg' });
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });

    expect(mockUploadRecipeOriginal).toHaveBeenCalledWith(
      '550e8400-e29b-41d4-a716-446655440111',
      file
    );
    expect(mockAddToast).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Uploading photo...' })
    );
    expect(screen.getByTestId('hero-refresh-queued-banner')).toHaveTextContent(
      'Hero refresh queued · Updates within 24h'
    );

    mockAddToast.mockClear();
    mockUploadRecipeOriginal.mockRejectedValueOnce(new Error('upload failed'));
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } });
    });
    expect(mockAddToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'Failed to upload photo',
    });
  });

  it('keeps the parent-safe re-import failure message visible on recipe detail', async () => {
    mockGetRecipe.mockResolvedValue({
      ...(await mockGetRecipe()),
      importIssue: {
        reasons: ['steps'],
        note: 'Check the final instructions.',
        status: 'reported',
        isReimporting: false,
        reimportFailureMessage:
          'We couldn’t re-import this recipe. Your report is saved. Add or change a detail, then Save to try again.',
      },
    });
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    const failureMessage = await screen.findByText(
      'We couldn’t re-import this recipe. Your report is saved. Add or change a detail, then Save to try again.'
    );
    expect(failureMessage).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('recipe-detail-reading')).toContainElement(failureMessage);
    expect(screen.getByTestId('recipe-detail-toolbar')).not.toContainElement(failureMessage);
  });

  it('renders reported status as a hero icon button, opens review on click, and hides while editing', async () => {
    mockGetRecipe.mockResolvedValue({
      ...(await mockGetRecipe()),
      importIssue: {
        reasons: ['ingredients'],
        note: null,
        status: 'reported',
      },
    });
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    const trigger = await screen.findByTestId('detail-import-issue-trigger');
    expect(trigger).toHaveAttribute('aria-label', 'Recipe reported');
    expect(trigger).toHaveClass('h-12', 'w-12', 'bg-terracotta-50', 'text-hearth-ink');
    expect(screen.getByTestId('recipe-detail-hero')).toContainElement(trigger);
    expect(screen.getByTestId('recipe-detail-toolbar')).not.toContainElement(trigger);
    expect(within(trigger).getByTestId('recipe-import-issue-status-reported')).toBeVisible();

    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'Review issue' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close review issue' }));

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByTestId('action-edit-recipe'));
    expect(screen.queryByTestId('detail-import-issue-trigger')).toBeNull();
  });

  it('starts ID-addressable polling only from an accepted report Save response', async () => {
    const initialRecipe = await mockGetRecipe();
    const refreshedRecipe = {
      ...initialRecipe,
      importIssue: { reasons: ['ingredients'], note: null, status: 'readyToReview' },
    };
    mockGetRecipe.mockReset();
    mockGetRecipe.mockResolvedValue(refreshedRecipe).mockResolvedValueOnce(initialRecipe);
    mockSaveRecipeImportIssue.mockResolvedValue({
      recipe: {
        ...initialRecipe,
        importIssue: {
          reasons: ['ingredients'],
          note: 'Missing amounts',
          status: 'reported',
          isReimporting: true,
        },
      },
      reimportStarted: true,
      importId: '550e8400-e29b-41d4-a716-446655440222',
      reimportLaunchFailed: false,
    });
    mockGetRecipeImportStatus
      .mockResolvedValueOnce({ status: 'Processing', errorMessage: null })
      .mockResolvedValueOnce({ status: 'Completed', errorMessage: null });

    const view = render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(screen.getByRole('button', { name: 'Report issue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ingredients' }));
    fireEvent.change(screen.getByLabelText('What should we check?'), {
      target: { value: 'Missing amounts' },
    });
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      });

      expect(mockGetRecipeImportStatus).toHaveBeenCalledExactlyOnceWith(
        '550e8400-e29b-41d4-a716-446655440222'
      );
      expect(mockGetRecipe).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog', { name: 'Report issue' })).toBeNull();
      expect(mockAddToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Reimporting in background',
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(mockGetRecipeImportStatus).toHaveBeenNthCalledWith(
        2,
        '550e8400-e29b-41d4-a716-446655440222'
      );
      expect(mockGetRecipe).toHaveBeenCalledTimes(2);
      expect(mockGetRecipe).toHaveBeenLastCalledWith('550e8400-e29b-41d4-a716-446655440111');
      expect(screen.getByLabelText('Recipe ready for review')).toBeVisible();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(mockGetRecipeImportStatus).toHaveBeenCalledTimes(2);
      expect(mockGetRecipe).toHaveBeenCalledTimes(2);
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('keeps a failed hero out of the original recipe photo editor', async () => {
    render(<RecipeDetailSheet {...editProps} />);
    const photo = await screen.findByRole('img', { name: 'Shareable Pasta' });
    fireEvent.error(photo);
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    expect(screen.queryByRole('img', { name: 'Shareable Pasta' })).toBeNull();
    expect(screen.getByTestId('hero-action-regenerate')).toBeVisible();
  });

  it('shows the share button if the recipe is ready even without a hero image', async () => {
    mockGetRecipe.mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Shareable Hero-less Pasta',
      imageUrl: '',
      heroSource: 'none',
      isReady: true,
      sourceType: 'url',
      canReimport: true,
      imageCount: 0,
    });

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    expect(screen.getByTestId('recipe-share-btn')).toBeVisible();
  });

  it('hides the share button if the recipe is not ready', async () => {
    mockGetRecipe.mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Pending Pasta',
      imageUrl: '/api/recipes/550e8400-e29b-41d4-a716-446655440111/hero',
      isReady: false,
      sourceType: 'url',
      canReimport: true,
      imageCount: 1,
    });

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    expect(screen.queryByTestId('recipe-share-btn')).toBeNull();
  });

  it('shows the share button if the imageUrl is a placeholder when the recipe is ready', async () => {
    mockGetRecipe.mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Placeholder Pasta',
      imageUrl: 'https://example.com/placeholder-recipe.jpg',
      heroSource: 'none',
      isReady: true,
      sourceType: 'url',
      canReimport: true,
      imageCount: 1,
    });

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    expect(screen.getByTestId('recipe-share-btn')).toBeVisible();
  });

  it('moves Edit under the gear menu instead of leaving it as a visible header action', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');

    expect(screen.queryByTestId('action-edit-recipe')).toBeNull();

    fireEvent.click(screen.getByTestId('action-gear-menu'));

    expect(await screen.findByTestId('action-edit-recipe')).toBeVisible();
  });

  it('shows only edit actions while editing and restores viewing actions on cancel', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
        planning={{ plannerDayLabel: 'Wednesday, May 13' }}
      />
    );

    expect(await screen.findByTestId('action-add-to-day')).toBeVisible();
    expect(screen.queryByTestId('action-find-similar')).toBeNull();
    expect(screen.getByTestId('action-toggle-discovery')).toBeVisible();

    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));

    expect(screen.getByTestId('recipe-save-edits')).toBeVisible();
    expect(screen.getByTestId('recipe-cancel-edits')).toBeVisible();
    expect(screen.queryByTestId('action-add-to-day')).toBeNull();
    expect(screen.queryByTestId('action-find-similar')).toBeNull();
    expect(screen.queryByTestId('action-toggle-discovery')).toBeNull();

    fireEvent.click(screen.getByTestId('recipe-cancel-edits'));

    expect(screen.getByTestId('action-add-to-day')).toBeVisible();
    expect(screen.queryByTestId('action-find-similar')).toBeNull();
    expect(screen.getByTestId('action-toggle-discovery')).toBeVisible();
  });

  it('shows recipe-share-error when export fails', async () => {
    mockGetRecipeShareBundle.mockRejectedValue(new Error('share failed'));

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('recipe-share-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('recipe-share-error')).toBeVisible();
    });
  });

  it('keeps a preparation toast visible through a slow share bundle and prevents duplicate shares', async () => {
    let resolveBundle: (value: Record<string, unknown>) => void;
    mockGetRecipeShareBundle.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBundle = resolve;
        })
    );

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    const shareButton = await screen.findByTestId('recipe-share-btn');
    fireEvent.click(shareButton);

    expect(mockAddToast).toHaveBeenCalledWith({
      type: 'loading',
      message: 'Preparing recipe…',
      persistent: true,
    });
    expect(shareButton).toBeDisabled();
    expect(mockGetRecipeShareBundle).toHaveBeenCalledTimes(1);

    fireEvent.click(shareButton);
    expect(mockGetRecipeShareBundle).toHaveBeenCalledTimes(1);
    expect(mockRemoveToast).not.toHaveBeenCalled();

    resolveBundle!({ version: '1.0' });

    await waitFor(() => expect(mockDownloadRecipeBundleFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mockRemoveToast).toHaveBeenCalledWith('recipe-share-preparation'));
  });

  it('removes the preparation toast before preserving the existing share failure message', async () => {
    mockGetRecipeShareBundle.mockRejectedValue(new Error('share failed'));

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByTestId('recipe-share-btn'));

    await waitFor(() => expect(mockRemoveToast).toHaveBeenCalledWith('recipe-share-preparation'));
    expect(await screen.findByTestId('recipe-share-error')).toBeVisible();
  });

  it('hides action-view-original for synthesized recipes with no source URL', async () => {
    mockGetRecipe.mockResolvedValue({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Synthesized Recipe',
      imageUrl: '/api/recipes/550e8400-e29b-41d4-a716-446655440111/hero',
      isReady: true,
      sourceType: 'synthesized',
      canReimport: false,
      imageCount: 0,
      sourceUrl: null,
    });

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    expect(screen.queryByTestId('action-view-original')).toBeNull();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    expect(screen.getByTestId('action-report-import-issue')).toBeVisible();
    expect(screen.queryByTestId('action-reimport-recipe')).toBeNull();
  });

  it('shows action-view-original with ExternalLink icon for url-type recipes', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    const viewBtn = await screen.findByTestId('action-view-original');
    expect(viewBtn).toBeVisible();
    expect(viewBtn.textContent).toMatch(/View Original/i);
    expect(viewBtn.querySelector('[data-testid="view-original-icon"]')).not.toBeNull();
  });

  it('renders one contextual Cook entry with the current label', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('action-cooks-mode')).toBeVisible();
    expect(screen.getByTestId('action-cooks-mode')).toHaveTextContent(/Cook/i);
  });

  it('shows cuisine and meal-type badges cluster above description in view mode', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    expect(await screen.findByTestId('recipe-detail-cuisine-badge')).toBeVisible();
    expect(screen.getByTestId('recipe-detail-meal-type-supper')).toBeVisible();
    expect(screen.getByTestId('recipe-detail-meal-type-lunch')).toBeVisible();
  });

  it('shows cuisine input and meal-type pill board in edit mode above description', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));

    expect(await screen.findByTestId('recipe-edit-cuisine-input')).toBeVisible();
    expect(screen.getByTestId('recipe-edit-meal-type-pill-supper')).toBeVisible();
    expect(screen.getByTestId('recipe-edit-meal-type-pill-lunch')).toBeVisible();
    for (const mealType of [
      'breakfast',
      'brunch',
      'snack',
      'lunch',
      'supper',
      'sides',
      'dessert',
      'appetizer',
      'beverage',
      'celebration',
      'holiday',
      'tradition',
      'party',
    ]) {
      expect(screen.getByTestId(`recipe-edit-meal-type-pill-${mealType}`)).toBeVisible();
    }
  });

  it('disables save when no meal types are selected in edit mode', async () => {
    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));

    fireEvent.click(await screen.findByTestId('recipe-edit-meal-type-pill-supper'));
    fireEvent.click(await screen.findByTestId('recipe-edit-meal-type-pill-lunch'));

    expect(screen.getByTestId('recipe-save-edits')).toBeDisabled();
  });

  it('sends cuisineType and mealTypes in PATCH on save', async () => {
    mockUpdateRecipe.mockResolvedValue(undefined);

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));

    fireEvent.change(await screen.findByTestId('recipe-edit-cuisine-input'), {
      target: { value: 'Greek' },
    });
    fireEvent.click(screen.getByTestId('recipe-edit-meal-type-pill-lunch'));
    fireEvent.click(screen.getByTestId('recipe-save-edits'));

    await waitFor(() => {
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        '550e8400-e29b-41d4-a716-446655440111',
        expect.objectContaining({
          cuisineType: 'Greek',
          mealTypes: ['Supper'],
        })
      );
    });
  });

  it('sends an empty cuisineType when a set cuisine is cleared and shows the persisted result', async () => {
    const stored = await mockGetRecipe();
    mockUpdateRecipe.mockResolvedValue({ ...stored, cuisineType: null });

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    expect(screen.getByTestId('recipe-detail-cuisine-badge')).toHaveTextContent('Italian');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    fireEvent.change(await screen.findByTestId('recipe-edit-cuisine-input'), {
      target: { value: '  ' },
    });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));

    await waitFor(() => {
      expect(mockUpdateRecipe).toHaveBeenCalledWith(
        '550e8400-e29b-41d4-a716-446655440111',
        expect.objectContaining({ cuisineType: '' })
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId('recipe-detail-cuisine-badge')).not.toBeInTheDocument();
    });
  });

  it('omits cuisineType from the PATCH when the cuisine is unchanged', async () => {
    mockUpdateRecipe.mockResolvedValue(await mockGetRecipe());

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));
    fireEvent.change(await screen.findByTestId('recipe-edit-name-input'), {
      target: { value: 'Renamed Pasta' },
    });
    fireEvent.click(screen.getByTestId('recipe-save-edits'));

    await waitFor(() => expect(mockUpdateRecipe).toHaveBeenCalledTimes(1));
    expect(mockUpdateRecipe.mock.calls[0]?.[1]).not.toHaveProperty('cuisineType');
  });

  it('defaults empty mealTypes to Supper in edit mode without falling back to retired category', async () => {
    mockGetRecipe.mockResolvedValueOnce({
      id: '550e8400-e29b-41d4-a716-446655440111',
      name: 'Shareable Pasta',
      description: 'Tomato pasta for weeknights.',
      imageUrl: '/api/recipes/550e8400-e29b-41d4-a716-446655440111/hero',
      totalTime: 'PT30M',
      category: 'Lunch',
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
      mealTypes: [],
    } as any);

    render(
      <RecipeDetailSheet
        recipeId="550e8400-e29b-41d4-a716-446655440111"
        onClose={vi.fn()}
        onUseForDay={vi.fn()}
      />
    );

    await screen.findByTestId('recipe-detail-sheet');
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    fireEvent.click(await screen.findByTestId('action-edit-recipe'));

    expect(await screen.findByTestId('recipe-edit-meal-type-pill-supper')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('recipe-edit-meal-type-pill-lunch')).toHaveAttribute(
      'aria-pressed',
      'false'
    );
  });
});
