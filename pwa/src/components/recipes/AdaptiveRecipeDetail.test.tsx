import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useAiCapabilityStore } from '@/components/ai/AiCapabilityProvider';
import { useDemoMode } from '@/components/demo/DemoModeProvider';
import { RecipeCardPlaceholder } from './RecipeCardPlaceholder';
import { RecipeStackCard } from './RecipeStackCard';
import { DiscoveryCard } from '../discovery/DiscoveryCard';
import { RecipesListView } from '@/app/(app)/recipes/experience/RecipesListView';
import { RecipeDetailToolbar } from './detail/RecipeDetailToolbar';
import { RecipeDetailHeroAndHeader } from './detail/RecipeDetailHeroAndHeader';
import { RecipeDetailReadingBody } from './detail/RecipeDetailReadingBody';
import { RecipeAiUpgradeActions } from './detail/RecipeAiUpgradeActions';
import { RecipeEditorMetadataFields } from './detail/RecipeEditorMetadataFields';
import { RecipeImportIssueSheet } from './RecipeImportIssueSheet';
import { RecipeImportIssueReasonObject } from '@/lib/api/generated/models/index';
import type { Recipe } from '@/lib/api/recipes';

const mockUploadUserRecipeHero = vi.fn();
const mockAiFillRecipe = vi.fn();

vi.mock('@/components/demo/DemoModeProvider', () => ({
  useDemoMode: vi.fn(() => ({ mode: false })),
}));

vi.mock('@/components/demo/DemoAiActionGate', () => ({
  DemoAiActionGate: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="demo-ai-gate">{children}</div>
  ),
}));

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: 'en' as const, setLocale: vi.fn() }),
}));

vi.mock('@/lib/api/recipes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/recipes')>();
  return {
    ...actual,
    uploadUserRecipeHero: (...args: unknown[]) => mockUploadUserRecipeHero(...args),
    aiFillRecipe: (...args: unknown[]) => mockAiFillRecipe(...args),
  };
});

const baseRecipe: Recipe = {
  id: 'recipe-1',
  name: 'Manual Soup',
  description: 'Warm soup',
  imageUrl: '',
  totalTime: 'PT30M',
  rating: 4,
  sourceType: 'synthesized',
  canReimport: false,
  imageCount: 0,
  finishedDishIndex: 0,
  heroSource: 'none',
  isReady: true,
  isVegetarian: false,
  contentSchemaVersion: 3,
  contentRevision: 'rev-1',
  ingredientLines: [],
  instructionSections: [],
  mealTypes: ['Supper'],
};

describe('Adaptive Recipe Detail & Placeholder Cards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAiCapabilityStore.getState().setAiCapability('active', null);
    vi.mocked(useDemoMode).mockReturnValue({ mode: false } as ReturnType<typeof useDemoMode>);
    mockUploadUserRecipeHero.mockResolvedValue({
      imageUrl: '/api/recipes/recipe-1/hero',
      heroSource: 'user',
      etag: 'etag-1',
      updatedAt: '2026-12-20T00:00:00Z',
    });
    mockAiFillRecipe.mockResolvedValue({
      queued: true,
      recipeId: 'recipe-1',
      workflowInstanceId: 'wf-1',
    });
  });

  it('renders RecipeCardPlaceholder with bg-cream and text-garden-ink', () => {
    render(<RecipeCardPlaceholder />);
    const el = screen.getByTestId('recipe-card-placeholder');
    expect(el).toHaveClass('bg-cream', 'text-garden-ink');
  });

  it('renders placeholder in RecipesListView when heroSource is none and on img error', () => {
    render(
      <RecipesListView
        visibleRecipes={[
          { id: 'r1', name: 'No Hero', imageUrl: '/api/recipes/r1/hero', heroSource: 'none' },
          { id: 'r2', name: 'Broken Hero', imageUrl: '/api/recipes/r2/hero', heroSource: 'ai' },
        ]}
        searchActive={false}
        hasSearchData={false}
        isPrefetching={false}
        searchLoadingMore={false}
        searchLoadMoreError={false}
        listScrollContainerRef={{ current: null }}
        listSentinelRef={{ current: null }}
        onListScroll={vi.fn()}
        onCardTap={vi.fn()}
        onRetryLoadMoreSearch={vi.fn()}
      />
    );

    expect(screen.getAllByTestId('recipe-card-placeholder')).toHaveLength(1);
    const img = document.querySelector('img');
    expect(img).not.toBeNull();
    fireEvent.error(img!);
    expect(screen.getAllByTestId('recipe-card-placeholder')).toHaveLength(2);
  });

  it('renders placeholder in RecipeStackCard and DiscoveryCard when heroSource is none', () => {
    render(
      <>
        <RecipeStackCard
          id="r1"
          name="Stack No Hero"
          description=""
          imageUrl=""
          heroSource="none"
          totalTime="PT15M"
          isFront
          stackIndex={0}
          onSwipeRight={vi.fn()}
          onSwipeLeft={vi.fn()}
          onTap={vi.fn()}
        />
        <DiscoveryCard
          id="r2"
          name="Discovery No Hero"
          description=""
          imageUrl=""
          heroSource="none"
          totalTime="PT15M"
          isFront
          stackIndex={0}
          onSwipeRight={vi.fn()}
          onSwipeLeft={vi.fn()}
        />
      </>
    );

    expect(screen.getAllByTestId('recipe-card-placeholder')).toHaveLength(2);
  });

  it('shows $0 user dish photo upload in all tiers and hides Create illustrated photo when AI is not active', () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    const { rerender } = render(
      <RecipeDetailHeroAndHeader
        recipe={baseRecipe}
        isEditing
        isScrollableStatusBanner={false}
        messageTone="status"
        failedHero={null}
        onFailedHero={vi.fn()}
        readyTime="30m"
        shareError={null}
        originalButtonRef={{ current: null }}
        heroPhotoButtonRef={{ current: null }}
        fileInputRef={{ current: null }}
        userHeroFileInputRef={{ current: null }}
        onOpenOriginalPhotos={vi.fn()}
        onOpenHeroPhoto={vi.fn()}
        onOpenIssueReview={vi.fn()}
        onHeroRegenerate={vi.fn()}
        onHeroCameraClick={vi.fn()}
        onUserHeroClick={vi.fn()}
        onFileChange={vi.fn()}
        onUserHeroFileChange={vi.fn()}
        editorMetadataProps={{
          isSavingRecipe: false,
          draftName: 'Manual Soup',
          onDraftNameChange: vi.fn(),
          draftCuisineType: '',
          onDraftCuisineTypeChange: vi.fn(),
          draftTotalTime: '30',
          onDraftTotalTimeChange: vi.fn(),
          totalTimeInvalid: false,
          parsedDraftTotalTimeMinutes: 30,
          draftMealTypes: ['Supper'],
          onToggleMealType: vi.fn(),
          draftIsVegetarian: false,
          onToggleVegetarian: vi.fn(),
          draftDescription: '',
          onDraftDescriptionChange: vi.fn(),
        }}
      />
    );

    expect(screen.getByTestId('hero-action-user-photo')).toBeInTheDocument();
    expect(screen.queryByTestId('hero-action-regenerate')).toBeNull();

    useAiCapabilityStore.getState().setAiCapability('active', null);
    rerender(
      <RecipeDetailHeroAndHeader
        recipe={baseRecipe}
        isEditing
        isScrollableStatusBanner={false}
        messageTone="status"
        failedHero={null}
        onFailedHero={vi.fn()}
        readyTime="30m"
        shareError={null}
        originalButtonRef={{ current: null }}
        heroPhotoButtonRef={{ current: null }}
        fileInputRef={{ current: null }}
        userHeroFileInputRef={{ current: null }}
        onOpenOriginalPhotos={vi.fn()}
        onOpenHeroPhoto={vi.fn()}
        onOpenIssueReview={vi.fn()}
        onHeroRegenerate={vi.fn()}
        onHeroCameraClick={vi.fn()}
        onUserHeroClick={vi.fn()}
        onFileChange={vi.fn()}
        onUserHeroFileChange={vi.fn()}
        editorMetadataProps={{
          isSavingRecipe: false,
          draftName: 'Manual Soup',
          onDraftNameChange: vi.fn(),
          draftCuisineType: '',
          onDraftCuisineTypeChange: vi.fn(),
          draftTotalTime: '30',
          onDraftTotalTimeChange: vi.fn(),
          totalTimeInvalid: false,
          parsedDraftTotalTimeMinutes: 30,
          draftMealTypes: ['Supper'],
          onToggleMealType: vi.fn(),
          draftIsVegetarian: false,
          onToggleVegetarian: vi.fn(),
          draftDescription: '',
          onDraftDescriptionChange: vi.fn(),
        }}
      />
    );

    expect(screen.getByTestId('hero-action-user-photo')).toBeInTheDocument();
    expect(screen.getByTestId('hero-action-regenerate')).toBeInTheDocument();
  });

  it('enables Share on ready recipes without a hero and hides Reindex when unconfigured', () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    render(
      <RecipeDetailToolbar
        recipe={baseRecipe}
        isLoading={false}
        isEditing={false}
        isConfirmedPlanned={false}
        departureBlocked={false}
        isCurrentGoto={false}
        isSavingGoto={false}
        isSharingRecipe={false}
        isReindexing={false}
        reindexFeedback={null}
        moveError={null}
        previewTarget={null}
        showingOriginalEvidence={false}
        onOpenCooksMode={vi.fn()}
        onToggleGoto={vi.fn()}
        onShareRecipe={vi.fn()}
        onEditRecipe={vi.fn()}
        onOriginalQuantities={vi.fn()}
        onResetView={vi.fn()}
        onReindexRecipe={vi.fn()}
        onMoveToBin={vi.fn()}
        onOpenIssueReview={vi.fn()}
        onCloseDetail={vi.fn()}
      />
    );

    expect(screen.getByTestId('recipe-share-btn')).toBeEnabled();
    fireEvent.click(screen.getByTestId('action-gear-menu'));
    expect(screen.queryByTestId('action-reindex-recipe')).toBeNull();
  });

  it('renders Fill in missing details and Re-read from original with confirmation only when AI is active', async () => {
    const onAiFill = vi.fn().mockResolvedValue(undefined);
    useAiCapabilityStore.getState().setAiCapability('active', null);
    const controller = {
      isEditing: false,
      setIsEditing: vi.fn(),
      displayedServings: 4,
      readyTime: '30m',
      messageTone: 'status' as const,
      isScrollableStatusBanner: false,
      actions: {
        failedHero: null,
        setFailedHero: vi.fn(),
        heroRevision: undefined,
        isHeroRefreshQueued: false,
        isRequestingHeroRefresh: false,
        heroRegenerateError: null,
        shareError: null,
        fileInputRef: { current: null },
        userHeroFileInputRef: { current: null },
        setShowOriginals: vi.fn(),
        setShowHeroPhoto: vi.fn(),
        handleHeroRegenerateClick: vi.fn(),
        handleHeroCameraClick: vi.fn(),
        handleUserHeroClick: vi.fn(),
        handleFileChange: vi.fn(),
        handleUserHeroFileChange: vi.fn(),
        isAiFilling: false,
        aiFillFeedback: null,
        handleAiFillMissing: () => onAiFill('fill_missing'),
        handleAiRereadOriginal: () => onAiFill('reread_original'),
        rating: 4,
        handleRatingChange: vi.fn(),
        notes: '',
        notesDraft: undefined,
        notesSaved: false,
        isDiscoverable: false,
        isUpdatingDiscovery: false,
        handleToggleDiscovery: vi.fn(),
      },
      portions: {
        previewTarget: null,
        showingOriginalEvidence: false,
        readingBasisServings: 4,
        headingServings: 4,
        preview: null,
        previewError: false,
        projection: undefined,
        projectionError: false,
        displayedProjection: undefined,
        originalIngredientTexts: [],
        selectPreviewTarget: vi.fn(),
        clearPreviewSelection: vi.fn(),
        retryPreview: vi.fn(),
        retryProjection: vi.fn(),
      },
      editor: {
        isSavingRecipe: false,
        draftName: 'Manual Soup',
        setDraftName: vi.fn(),
        draftCuisineType: '',
        setDraftCuisineType: vi.fn(),
        draftTotalTime: '30',
        setDraftTotalTime: vi.fn(),
        totalTimeInvalid: false,
        parsedDraftTotalTimeMinutes: 30,
        draftMealTypes: ['Supper'],
        setDraftMealTypes: vi.fn(),
        draftIsVegetarian: false,
        setDraftIsVegetarian: vi.fn(),
        draftDescription: '',
        setDraftDescription: vi.fn(),
        resetDrafts: vi.fn(),
        draftServings: '4',
        setDraftServings: vi.fn(),
        parsedDraftServings: 4,
        servingsInvalid: false,
        ingredientDrafts: [],
        setIngredientDrafts: vi.fn(),
        preparedDrafts: { invalid: false, lines: [] },
        draftInstructions: [],
        setDraftInstructions: vi.fn(),
        editError: null,
      },
      importIssues: {
        openIssueReview: vi.fn(),
      },
    } as unknown as Parameters<typeof RecipeDetailReadingBody>[0]['controller'];

    render(
      <RecipeDetailReadingBody
        recipeId="recipe-1"
        recipe={{ ...baseRecipe, imageCount: 1, sourceType: 'photos' }}
        controller={controller}
        hasBeginPlanning={false}
        readingRef={{ current: null }}
        originalButtonRef={{ current: null }}
        heroPhotoButtonRef={{ current: null }}
        portionsHeadingRef={{ current: null }}
        servingsInputRef={{ current: null }}
      />
    );

    fireEvent.click(screen.getByTestId('recipe-ai-fill-missing-btn'));
    await waitFor(() => expect(onAiFill).toHaveBeenCalledWith('fill_missing'));

    fireEvent.click(screen.getByTestId('recipe-ai-reread-btn'));
    expect(screen.getByTestId('recipe-ai-reread-confirm')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('recipe-ai-reread-confirm'));
    await waitFor(() => expect(onAiFill).toHaveBeenCalledWith('reread_original'));
  });

  it('renders min-h-12 aria-pressed Vegetarian toggle in RecipeEditorMetadataFields', () => {
    const onToggleVegetarian = vi.fn();
    render(
      <RecipeEditorMetadataFields
        isSavingRecipe={false}
        draftName="Manual Soup"
        onDraftNameChange={vi.fn()}
        draftCuisineType=""
        onDraftCuisineTypeChange={vi.fn()}
        draftTotalTime="30"
        onDraftTotalTimeChange={vi.fn()}
        totalTimeInvalid={false}
        parsedDraftTotalTimeMinutes={30}
        draftMealTypes={['Supper']}
        onToggleMealType={vi.fn()}
        draftIsVegetarian={false}
        onToggleVegetarian={onToggleVegetarian}
        draftDescription=""
        onDraftDescriptionChange={vi.fn()}
      />
    );

    const vegBtn = screen.getByTestId('recipe-edit-vegetarian-toggle');
    expect(vegBtn).toHaveClass('min-h-12');
    expect(vegBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(vegBtn);
    expect(onToggleVegetarian).toHaveBeenCalled();
  });

  it('keeps Duplicate and manual issue notes enabled in RecipeImportIssueSheet when AI is unconfigured', async () => {
    useAiCapabilityStore.getState().setAiCapability('unconfigured', null);
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <RecipeImportIssueSheet
        issue={null}
        recipeId="recipe-1"
        onClose={vi.fn()}
        onSave={onSave}
        onResolve={vi.fn()}
      />
    );

    const dupBtn = screen.getByTestId(
      `import-issue-reason-${RecipeImportIssueReasonObject.Duplicate}`
    );
    expect(dupBtn).toBeEnabled();
    fireEvent.click(dupBtn);

    const noteDisclosure = screen.getByTestId('import-issue-note-disclosure');
    expect(noteDisclosure).toBeEnabled();
    fireEvent.click(noteDisclosure);

    fireEvent.change(screen.getByTestId('import-issue-note'), {
      target: { value: 'Duplicate of grandma soup' },
    });
    fireEvent.click(screen.getByTestId('import-issue-save'));

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        reasons: [RecipeImportIssueReasonObject.Duplicate],
        note: 'Duplicate of grandma soup',
      })
    );
  });

  it('hides RecipeAiUpgradeActions when a recipe is fully processed, indexed, and vector-embedded', () => {
    const completeRecipe: Recipe = {
      ...baseRecipe,
      mealTypes: null,
      cuisineType: null,
      servings: 2,
      heroSource: 'none',
      sourceUrl: 'https://example.test/soup',
      indexStatus: 'ready',
      embeddingStatus: 'ready',
      ingredientLines: [
        {
          id: 'ing-1',
          rawText: '2 cups broth',
          amount: 2,
          unit: { id: 'cup', display: 'cups', singular: 'cup', plural: 'cups' },
          food: { id: 'broth', name: 'broth', canonicalName: 'broth' },
          preparation: null,
          notes: null,
          optional: false,
          annotations: [],
          marginalia: null,
        } as unknown as NonNullable<Recipe['ingredientLines']>[number],
      ],
      instructionSections: [
        {
          id: 'sec-1',
          name: null,
          steps: [{ id: 'step-1', text: 'Simmer for 20 minutes.' }],
        },
      ],
    };

    render(
      <RecipeAiUpgradeActions
        recipe={completeRecipe}
        isAiFilling={false}
        aiFillFeedback={null}
        onFillMissing={vi.fn()}
        onRereadOriginal={vi.fn()}
      />
    );

    expect(screen.queryByTestId('recipe-ai-upgrade-actions')).not.toBeInTheDocument();
  });
});
