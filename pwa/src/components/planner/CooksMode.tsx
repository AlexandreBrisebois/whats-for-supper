'use client';

import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { SolarLoader } from '@/components/ui/SolarLoader';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { t } from '@/locales';
import { usePlannerStore } from '@/store/plannerStore';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { useAssignedSupperDishes } from './cooks-mode/useAssignedSupperDishes';
import { CooksModeAllStepsView } from './cooks-mode/CooksModeAllStepsView';
import {
  CooksModeContextBanners,
  CooksModeProgressHeader,
} from './cooks-mode/CooksModeContextBanners';
import { CooksModeFooterControls } from './cooks-mode/CooksModeFooterControls';
import { CooksModeHeroHeader } from './cooks-mode/CooksModeHeroHeader';
import {
  CooksModeAmountsPill,
  CooksModeIngredientsPrep,
  CooksModeNoStepsCard,
} from './cooks-mode/CooksModeIngredientsPrep';
import { CooksModeCelebrationOverlay, CooksModeOverlays } from './cooks-mode/CooksModeOverlays';
import {
  CooksModeStepByStepView,
  FocusedEditStepButton,
} from './cooks-mode/CooksModeStepByStepView';
import type { CooksModeProps, CooksModeRecipeSummary } from './cooks-mode/types';
import { useCooksModeCompletionAndIssues } from './cooks-mode/useCooksModeCompletionAndIssues';
import { useCooksModeInstructionEdit } from './cooks-mode/useCooksModeInstructionEdit';
import { useCooksModeNavigation } from './cooks-mode/useCooksModeNavigation';
import { useCooksModeProjection } from './cooks-mode/useCooksModeProjection';
import { useScreenWakeLock } from './cooks-mode/useScreenWakeLock';

export type { CooksModeProps } from './cooks-mode/types';

export function CooksMode({
  recipe: initialRecipe,
  initialRecipe: preloadedRecipe,
  initialProjection,
  dishes: propDishes,
  onClose,
  onCooked,
  ingredientContext,
}: CooksModeProps) {
  const stackedLayout = useMediaQuery('(max-width: 767px)');
  const instructionScrollRef = useRef<HTMLDivElement>(null);
  const originalActionRef = useRef<HTMLButtonElement>(null);

  const [activeRecipe, setActiveRecipe] = useState<CooksModeRecipeSummary>(initialRecipe);
  const [prevInitialRecipeId, setPrevInitialRecipeId] = useState(initialRecipe.id);
  const [gatheredByRecipe, setGatheredByRecipe] = useState<Record<string, Record<string, boolean>>>(
    {}
  );
  const gathered = gatheredByRecipe[activeRecipe.id] ?? {};
  const [isEditing, setIsEditing] = useState(false);
  const [showDishesSheet, setShowDishesSheet] = useState(false);
  const [showOriginalAmounts, setShowOriginalAmounts] = useState(false);

  if (initialRecipe.id !== prevInitialRecipeId) {
    setPrevInitialRecipeId(initialRecipe.id);
    setActiveRecipe(initialRecipe);
    setIsEditing(false);
    setShowOriginalAmounts(false);
  }

  useScreenWakeLock();
  useOverlayBackDismiss({ onDismiss: onClose });

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const supperDishes: SupperDish[] = useAssignedSupperDishes(ingredientContext, propDishes);

  const { cookProgress } = usePlannerStore();
  const progressKey = ingredientContext
    ? JSON.stringify([
        activeRecipe.id,
        ingredientContext.supperDate,
        ingredientContext.context,
        ingredientContext.context === 'assigned' ? ingredientContext.occurrenceId : null,
      ])
    : activeRecipe.id;

  const isInitialDish = activeRecipe.id === initialRecipe.id;
  const projectionState = useCooksModeProjection(instructionScrollRef, {
    recipeId: activeRecipe.id,
    ingredientContext,
    initialRecipe: isInitialDish ? preloadedRecipe : null,
    initialProjection: isInitialDish ? initialProjection : undefined,
    gathered,
    rawStepProgress: cookProgress[progressKey] ?? 0,
    isEditing,
    showOriginalAmounts,
  });

  const editor = useCooksModeInstructionEdit({
    recipeId: activeRecipe.id,
    ingredientContext,
    contextKey: projectionState.contextKey,
    contentKey: projectionState.contentKey,
    recipeDetails: projectionState.recipeDetails,
    projection: projectionState.projection,
    steps: projectionState.steps,
    isEditing,
    setIsEditing,
    setRecipeDetails: projectionState.setRecipeDetails,
    setParsedSteps: projectionState.setParsedSteps,
    setProjectionRead: projectionState.setProjectionRead,
    setQuantityNotice: projectionState.setQuantityNotice,
    generationControls: projectionState.generationControls,
  });

  const completion = useCooksModeCompletionAndIssues({
    recipeId: activeRecipe.id,
    recipeName: activeRecipe.name,
    ingredientContext,
    supperDishes,
    contextKey: projectionState.contextKey,
    contentKey: projectionState.contentKey,
    recipeDetails: projectionState.recipeDetails,
    projection: projectionState.projection,
    quantitiesAvailable: projectionState.quantitiesAvailable,
    setRecipeDetails: projectionState.setRecipeDetails,
    setProjectionRead: projectionState.setProjectionRead,
    setQuantityNotice: projectionState.setQuantityNotice,
    setReimportAcknowledgement: projectionState.setReimportAcknowledgement,
    generationControls: projectionState.generationControls,
    onClose,
    onCooked,
  });

  const handleSelectDish = (dish: SupperDish) => {
    if (!dish.recipe.id) return;
    setIsEditing(false);
    setShowOriginalAmounts(false);
    completion.setPostDishState(null);
    setActiveRecipe({
      id: dish.recipe.id,
      name: dish.recipe.name ?? null,
      image: dish.recipe.image ?? '',
    });
  };

  const navigation = useCooksModeNavigation(instructionScrollRef, {
    progressKey,
    steps: projectionState.steps,
    currentStep: projectionState.currentStep,
    isLoading: projectionState.isLoading,
    isEditing,
    isCompleting: completion.isCompleting,
    showOriginals: completion.showOriginals,
  });

  const originalPending =
    editor.editPending ||
    completion.reportPending ||
    completion.isCompleting ||
    navigation.currentViewSaveState === 'saving';

  const displayedServings =
    projectionState.showOriginalAmounts && projectionState.projection?.baseServings != null
      ? projectionState.projection.baseServings
      : (projectionState.projection?.targetServings ?? null);
  const prepAmountsPill = projectionState.canToggleOriginalAmounts ? (
    <CooksModeAmountsPill
      showOriginalAmounts={projectionState.showOriginalAmounts}
      disabled={isEditing}
      onToggle={setShowOriginalAmounts}
    />
  ) : null;
  const stepAmountsPill =
    !navigation.isPrepStep && projectionState.canToggleStepOriginalAmounts ? (
      <CooksModeAmountsPill
        showOriginalAmounts={projectionState.showOriginalAmounts}
        disabled={isEditing}
        onToggle={setShowOriginalAmounts}
      />
    ) : null;

  const currentStepData = projectionState.steps[navigation.activeRecipeStepIndex];
  const canEditSteps = projectionState.recipeDetails?.contentSchemaVersion === 2;
  const focusedEdit = canEditSteps &&
    navigation.hasInstructions &&
    !isEditing &&
    !navigation.isPrepStep &&
    !navigation.singlePageEnabled && (
      <FocusedEditStepButton
        onStartEdit={() => editor.startEdit(navigation.activeRecipeStepIndex)}
      />
    );

  if (projectionState.isLoading) {
    return (
      <div
        data-testid="cooks-mode-loading"
        className="fixed inset-0 z-[110] bg-cream flex items-center justify-center"
      >
        <SolarLoader label={t('cook.gettingReady', 'Getting your kitchen ready...')} />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      data-testid="cooks-mode-overlay"
      inert={completion.showOriginals || undefined}
      aria-hidden={completion.showOriginals || undefined}
      className="fixed inset-0 z-[100] bg-cream flex flex-col md:flex-row overflow-hidden pt-[env(safe-area-inset-top)]"
    >
      <CooksModeCelebrationOverlay showCelebration={completion.showCelebration} />

      <CooksModeHeroHeader
        initialRecipe={activeRecipe}
        recipeDetails={projectionState.recipeDetails}
        cookingViewMode={navigation.cookingViewMode}
        isEditing={isEditing}
        isCompleting={completion.isCompleting}
        hasInstructions={navigation.hasInstructions}
        isPrepStep={navigation.isPrepStep}
        stackedLayout={stackedLayout}
        focusedEdit={focusedEdit}
        amountsPill={stepAmountsPill}
        originalPending={originalPending}
        originalActionRef={originalActionRef}
        showDetailId={completion.showDetailId}
        supperDishCount={supperDishes.length}
        onOpenDishes={() => setShowDishesSheet(true)}
        onChooseCookingView={navigation.chooseCookingView}
        onOpenOriginals={() => completion.setShowOriginals(true)}
        onOpenReport={(reason) => completion.setReportContext(reason)}
        onClose={onClose}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <CooksModeProgressHeader
          hasInstructions={navigation.hasInstructions}
          isPrepStep={navigation.isPrepStep}
          currentStep={projectionState.currentStep}
          stepsCount={projectionState.steps.length}
          singlePageCooking={navigation.singlePageCooking}
          stackedLayout={stackedLayout}
          focusedEdit={focusedEdit}
        />

        <div
          ref={instructionScrollRef}
          onScroll={navigation.trackReadingPosition}
          data-testid="cooks-mode-instructions"
          className="min-h-0 flex-1 overflow-y-auto bg-white"
        >
          <CooksModeContextBanners
            ingredientContext={ingredientContext}
            projection={projectionState.projection}
            projectionError={projectionState.projectionError}
            scaled={projectionState.scaled}
            projectedSteps={projectionState.projectedSteps}
            quantitiesAvailable={projectionState.quantitiesAvailable}
            quantityRefreshError={projectionState.quantityRefreshError}
            quantityRefreshing={projectionState.quantityRefreshing}
            preparationReview={completion.preparationReview}
            reviewingPreparation={completion.reviewingPreparation}
            completionError={completion.completionError}
            isEditing={isEditing}
            hasInstructions={navigation.hasInstructions}
            isPrepStep={navigation.isPrepStep}
            showOriginalAmounts={projectionState.showOriginalAmounts}
            onRetryProjection={projectionState.retryProjection}
            onReviewPreparation={() => void completion.reviewPreparation()}
            onRefreshQuantities={() =>
              void projectionState.refreshQuantities(completion.clearQuantitiesPreparationReview)
            }
          />

          <div
            className={`min-h-full flex flex-col items-start justify-start ${
              navigation.isPrepStep
                ? 'px-5 pt-4 pb-20 md:px-12 md:pt-8 lg:px-20'
                : navigation.singlePageCooking || isEditing
                  ? 'px-4 pt-5 pb-8 md:px-10 md:pt-8 lg:px-16'
                  : 'px-8 pt-12 pb-24 md:px-16 md:pt-16 lg:px-24 lg:pt-16'
            } text-left`}
          >
            <motion.div
              key={navigation.singlePageEnabled ? 'single-page' : projectionState.currentStep}
              initial={false}
              className="w-full max-w-4xl"
            >
              {!navigation.hasInstructions ? (
                <CooksModeNoStepsCard
                  contentError={projectionState.contentError}
                  canReimport={projectionState.recipeDetails?.canReimport}
                  onRetry={projectionState.retryLoadContent}
                  onReportSteps={() => completion.setReportContext('steps')}
                  onOpenDetails={() => completion.setShowDetailId(activeRecipe.id)}
                />
              ) : navigation.isPrepStep ? (
                <CooksModeIngredientsPrep
                  ingredients={projectionState.ingredients}
                  fallbackIngredients={projectionState.fallbackIngredients}
                  gathered={gathered}
                  hasIngredientContext={Boolean(ingredientContext)}
                  displayedServings={displayedServings}
                  showOriginalAmounts={projectionState.showOriginalAmounts}
                  amountsPill={prepAmountsPill}
                  projectionLoading={Boolean(
                    ingredientContext &&
                    !projectionState.projection &&
                    !projectionState.projectionError
                  )}
                  projectionError={projectionState.projectionError}
                  onRetryProjection={projectionState.retryProjection}
                  onOpenDetails={() => completion.setShowDetailId(activeRecipe.id)}
                  onToggleIngredient={(ing) =>
                    setGatheredByRecipe((prev) => ({
                      ...prev,
                      [activeRecipe.id]: {
                        ...(prev[activeRecipe.id] ?? {}),
                        [ing]: !prev[activeRecipe.id]?.[ing],
                      },
                    }))
                  }
                />
              ) : navigation.singlePageEnabled ? (
                <CooksModeAllStepsView
                  steps={projectionState.steps}
                  projectedSteps={projectionState.projectedSteps}
                  isEditing={isEditing}
                  editingStepIndex={editor.editingStepIndex}
                  editingValue={editor.editingValue}
                  editPending={editor.editPending}
                  editError={editor.editError}
                  onStartEdit={canEditSteps ? editor.startEdit : undefined}
                  onChangeEditingValue={editor.setEditingValue}
                  onSaveEdit={() => void editor.handleSaveEdit()}
                  onCancelEdit={editor.handleCancelEdit}
                />
              ) : currentStepData ? (
                <CooksModeStepByStepView
                  currentStepData={currentStepData}
                  isEditing={isEditing}
                  editingValue={editor.editingValue}
                  editPending={editor.editPending}
                  editError={editor.editError}
                  onChangeEditingValue={editor.setEditingValue}
                  onSaveEdit={() => void editor.handleSaveEdit()}
                  onCancelEdit={editor.handleCancelEdit}
                />
              ) : null}
            </motion.div>
          </div>
        </div>

        <CooksModeFooterControls
          currentViewSaveState={navigation.currentViewSaveState}
          selectedMemberName={navigation.selectedFamilyMember?.name}
          reimportAcknowledgement={projectionState.reimportAcknowledgement}
          hasInstructions={navigation.hasInstructions}
          singlePageEnabled={navigation.singlePageEnabled}
          singlePageCooking={navigation.singlePageCooking}
          isEditing={isEditing}
          currentStep={projectionState.currentStep}
          isPrepStep={navigation.isPrepStep}
          isResumingSteps={navigation.isResumingSteps}
          isCompletionAction={navigation.isCompletionAction}
          isCompleting={completion.isCompleting}
          checkingPreparation={completion.checkingPreparation}
          preparationReview={completion.preparationReview}
          ingredientContext={ingredientContext}
          projection={projectionState.projection}
          projectionError={projectionState.projectionError}
          onRetryViewSave={navigation.retrySaveCookingView}
          onPrevOrIngredients={
            navigation.singlePageCooking ? navigation.openIngredients : navigation.prevStep
          }
          onNextOrComplete={
            !navigation.hasInstructions || (!navigation.isPrepStep && navigation.singlePageEnabled)
              ? () => void completion.finishCooking()
              : () => navigation.nextStep(() => void completion.finishCooking())
          }
        />
      </div>

      <CooksModeOverlays
        ingredientContext={ingredientContext}
        recipeDetails={projectionState.recipeDetails}
        activeRecipeId={activeRecipe.id}
        supperDishes={supperDishes}
        showDishesSheet={showDishesSheet}
        postDishState={completion.postDishState}
        showDetailId={completion.showDetailId}
        editAnnouncement={editor.editAnnouncement}
        reportContext={completion.reportContext}
        showOriginals={completion.showOriginals}
        originalActionRef={originalActionRef}
        onSelectDish={handleSelectDish}
        onCloseDishesSheet={() => setShowDishesSheet(false)}
        onLeaveForNow={() => {
          completion.setPostDishState(null);
          onCooked?.();
          onClose();
        }}
        onCloseDetail={() => completion.setShowDetailId(null)}
        onCloseReport={() => completion.setReportContext(null)}
        onSaveImportIssue={completion.handleSaveImportIssue}
        onResolveImportIssue={completion.handleResolveImportIssue}
        onCloseOriginals={() => completion.setShowOriginals(false)}
      />
    </motion.div>
  );
}
