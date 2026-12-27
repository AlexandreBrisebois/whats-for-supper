'use client';

import type { RefObject } from 'react';
import type { IngredientContext, Recipe } from '@/lib/api/recipes';
import type { useRecipeDetailController } from './useRecipeDetailController';
import { RecipeDetailHeroAndHeader } from './RecipeDetailHeroAndHeader';
import { RecipeAiUpgradeActions } from './RecipeAiUpgradeActions';
import { RecipePortionsAndIngredientsSection } from './RecipePortionsAndIngredientsSection';
import { RecipeInstructionsSection } from './RecipeInstructionsSection';
import { RecipeNotesAndParticipationSection } from './RecipeNotesAndParticipationSection';

type RecipeDetailControllerState = ReturnType<typeof useRecipeDetailController>;

interface RecipeDetailReadingBodyProps {
  recipeId: string;
  recipe: Recipe;
  controller: RecipeDetailControllerState;
  ingredientContext?: IngredientContext;
  planningMessage?: string;
  sourceDayLabel?: string;
  hasBeginPlanning: boolean;
  readingRef: RefObject<HTMLDivElement | null>;
  originalButtonRef: RefObject<HTMLButtonElement | null>;
  heroPhotoButtonRef: RefObject<HTMLButtonElement | null>;
  portionsHeadingRef: RefObject<HTMLHeadingElement | null>;
  servingsInputRef: RefObject<HTMLInputElement | null>;
}

export function RecipeDetailReadingBody({
  recipeId,
  recipe,
  controller,
  ingredientContext,
  planningMessage,
  sourceDayLabel,
  hasBeginPlanning,
  readingRef,
  originalButtonRef,
  heroPhotoButtonRef,
  portionsHeadingRef,
  servingsInputRef,
}: RecipeDetailReadingBodyProps) {
  const {
    isEditing,
    setIsEditing,
    displayedServings,
    readyTime,
    messageTone,
    isScrollableStatusBanner,
    actions,
    portions,
    editor,
    importIssues,
  } = controller;

  return (
    <div
      ref={readingRef}
      data-testid="recipe-detail-reading"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-[20px] pb-[32px] pt-[20px] md:px-8"
    >
      <RecipeDetailHeroAndHeader
        recipe={recipe}
        isEditing={isEditing}
        isScrollableStatusBanner={isScrollableStatusBanner}
        planningMessage={planningMessage}
        messageTone={messageTone}
        failedHero={actions.failedHero}
        onFailedHero={actions.setFailedHero}
        heroRevision={actions.heroRevision}
        isHeroRefreshQueued={actions.isHeroRefreshQueued}
        isRequestingHeroRefresh={actions.isRequestingHeroRefresh}
        isUploadingUserHero={actions.isUploadingUserHero}
        heroRegenerateError={actions.heroRegenerateError}
        readyTime={readyTime}
        shareError={actions.shareError}
        originalButtonRef={originalButtonRef}
        heroPhotoButtonRef={heroPhotoButtonRef}
        fileInputRef={actions.fileInputRef}
        userHeroFileInputRef={actions.userHeroFileInputRef}
        onOpenOriginalPhotos={() => actions.setShowOriginals(true)}
        onOpenHeroPhoto={() => actions.setShowHeroPhoto(true)}
        onOpenIssueReview={importIssues.openIssueReview}
        onHeroRegenerate={() => void actions.handleHeroRegenerateClick()}
        onHeroCameraClick={actions.handleHeroCameraClick}
        onUserHeroClick={actions.handleUserHeroClick}
        onFileChange={actions.handleFileChange}
        onUserHeroFileChange={actions.handleUserHeroFileChange}
        editorMetadataProps={{
          isSavingRecipe: editor.isSavingRecipe,
          draftName: editor.draftName,
          onDraftNameChange: editor.setDraftName,
          draftCuisineType: editor.draftCuisineType,
          onDraftCuisineTypeChange: editor.setDraftCuisineType,
          draftTotalTime: editor.draftTotalTime,
          onDraftTotalTimeChange: editor.setDraftTotalTime,
          totalTimeInvalid: editor.totalTimeInvalid,
          parsedDraftTotalTimeMinutes: editor.parsedDraftTotalTimeMinutes,
          draftMealTypes: editor.draftMealTypes,
          onToggleMealType: (mealType) =>
            editor.setDraftMealTypes((current) =>
              current.includes(mealType)
                ? current.filter((value) => value !== mealType)
                : [...current, mealType]
            ),
          draftIsVegetarian: editor.draftIsVegetarian,
          draftFocuses: editor.draftFocuses,
          onToggleFocus: editor.toggleFocus,
          onToggleVegetarian: editor.toggleVegetarian,
          draftDescription: editor.draftDescription,
          onDraftDescriptionChange: editor.setDraftDescription,
        }}
      />

      {!isEditing && (
        <RecipeAiUpgradeActions
          recipe={recipe}
          isAiFilling={actions.isAiFilling}
          aiFillFeedback={actions.aiFillFeedback}
          onFillMissing={actions.handleAiFillMissing}
          onRereadOriginal={actions.handleAiRereadOriginal}
        />
      )}

      <div className="mb-5 grid grid-cols-1 gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <RecipePortionsAndIngredientsSection
          recipe={recipe}
          isEditing={
            isEditing && (recipe.contentSchemaVersion === 2 || recipe.contentSchemaVersion === 3)
          }
          portionsHeadingRef={portionsHeadingRef}
          displayedServings={displayedServings}
          previewTarget={portions.previewTarget}
          showingOriginalEvidence={portions.showingOriginalEvidence}
          readingBasisServings={portions.readingBasisServings}
          headingServings={portions.headingServings}
          preview={portions.preview}
          previewError={portions.previewError}
          ingredientContext={ingredientContext}
          projection={portions.projection}
          projectionError={portions.projectionError}
          displayedProjection={portions.displayedProjection}
          originalIngredientTexts={portions.originalIngredientTexts}
          sourceDayLabel={sourceDayLabel}
          hasBeginPlanning={hasBeginPlanning}
          onSelectPreviewTarget={portions.selectPreviewTarget}
          onSetOriginalYield={
            recipe.contentSchemaVersion === 2 || recipe.contentSchemaVersion === 3
              ? () => {
                  portions.clearPreviewSelection();
                  editor.resetDrafts(recipe);
                  setIsEditing(true);
                  requestAnimationFrame(() => servingsInputRef.current?.focus());
                }
              : undefined
          }
          onRetryPreview={portions.retryPreview}
          onRetryProjection={portions.retryProjection}
          editorIngredientsProps={{
            servingsInputRef,
            isSavingRecipe: editor.isSavingRecipe,
            draftServings: editor.draftServings,
            onDraftServingsChange: editor.setDraftServings,
            parsedDraftServings: editor.parsedDraftServings,
            servingsInvalid: editor.servingsInvalid,
            ingredientDrafts: editor.ingredientDrafts,
            setIngredientDrafts: editor.setIngredientDrafts,
            preparedDraftsInvalid: editor.preparedDrafts.invalid,
          }}
        />

        <RecipeInstructionsSection
          recipe={recipe}
          isEditing={
            isEditing && (recipe.contentSchemaVersion === 2 || recipe.contentSchemaVersion === 3)
          }
          isSavingRecipe={editor.isSavingRecipe}
          draftInstructions={editor.draftInstructions}
          setDraftInstructions={editor.setDraftInstructions}
          displayedProjection={portions.displayedProjection}
        />
      </div>

      <RecipeNotesAndParticipationSection
        recipeId={recipeId}
        isEditing={isEditing}
        rating={actions.rating}
        onRatingChange={(next) => void actions.handleRatingChange(next)}
        notes={actions.notes}
        notesStatus={actions.notesDraft?.status}
        notesSaved={actions.notesSaved}
        isDiscoverable={actions.isDiscoverable}
        inCooldown={recipe.inCooldown ?? false}
        lastCookedDate={recipe.lastCookedDate ?? null}
        isUpdatingDiscovery={actions.isUpdatingDiscovery}
        onToggleDiscovery={actions.handleToggleDiscovery}
        editError={editor.editError}
      />
    </div>
  );
}
