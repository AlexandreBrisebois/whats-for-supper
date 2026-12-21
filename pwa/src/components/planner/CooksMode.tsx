'use client';

import { useEffect, useRef, useState } from 'react';
import { getImageUrl } from '@/lib/imageUtils';
import { Flag, UtensilsCrossed, X } from 'lucide-react';
import { motion } from 'framer-motion';
import { useLocale } from '@/components/common/LocaleProvider';
import { SolarLoader } from '@/components/ui/SolarLoader';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import { t, tWithVars } from '@/locales';
import { buildCookProgressKey } from '@/lib/cooking/ingredientChecklist';
import { usePlannerStore } from '@/store/plannerStore';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { useAssignedSupperDishes } from './cooks-mode/useAssignedSupperDishes';
import { CooksModeAllStepsView } from './cooks-mode/CooksModeAllStepsView';
import {
  CooksModeContextBanners,
  CooksModeProgressHeader,
} from './cooks-mode/CooksModeContextBanners';
import { CooksModeFooterControls } from './cooks-mode/CooksModeFooterControls';
import { CookingViewToggle, CooksModeHeroHeader } from './cooks-mode/CooksModeHeroHeader';
import {
  CooksModeAmountsPill,
  CooksModeIngredientsPrep,
  CooksModeNoStepsCard,
} from './cooks-mode/CooksModeIngredientsPrep';
import { CooksModeIngredientsSheet } from './cooks-mode/CooksModeIngredientsSheet';
import { CooksModeCelebrationOverlay, CooksModeOverlays } from './cooks-mode/CooksModeOverlays';
import { resolveStepSectionHeadings } from './cooks-mode/CookSectionHeading';
import {
  CooksModeStepByStepView,
  FocusedEditStepButton,
} from './cooks-mode/CooksModeStepByStepView';
import type { CooksModeProps, CooksModeRecipeSummary } from './cooks-mode/types';
import { useCooksModeCompletionAndIssues } from './cooks-mode/useCooksModeCompletionAndIssues';
import { useCooksModeInstructionEdit } from './cooks-mode/useCooksModeInstructionEdit';
import { useCooksModeNavigation } from './cooks-mode/useCooksModeNavigation';
import { useCooksModeProjection } from './cooks-mode/useCooksModeProjection';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';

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
  const { locale } = useLocale();
  const stackedLayout = useMediaQuery('(max-width: 767px)');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const instructionScrollRef = useRef<HTMLDivElement>(null);
  const originalActionRef = useRef<HTMLButtonElement>(null);
  const photoOpenRef = useRef<HTMLButtonElement>(null);
  const ingredientsTriggerRef = useRef<HTMLButtonElement>(null);

  const [activeRecipe, setActiveRecipe] = useState<CooksModeRecipeSummary>(initialRecipe);
  const [prevInitialRecipeId, setPrevInitialRecipeId] = useState(initialRecipe.id);
  const [isEditing, setIsEditing] = useState(false);
  const [showDishesSheet, setShowDishesSheet] = useState(false);
  const [showHeroPhoto, setShowHeroPhoto] = useState(false);
  const [showIngredientsSheet, setShowIngredientsSheet] = useState(false);
  const [showOriginalAmounts, setShowOriginalAmounts] = useState(false);

  if (initialRecipe.id !== prevInitialRecipeId) {
    setPrevInitialRecipeId(initialRecipe.id);
    setActiveRecipe(initialRecipe);
    setIsEditing(false);
    setShowIngredientsSheet(false);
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

  const { cookProgress, cookGathered, toggleCookGathered } = usePlannerStore();
  const progressKey = buildCookProgressKey(activeRecipe.id, ingredientContext);
  const gathered = cookGathered[progressKey] ?? {};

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
    progressKey,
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
    setShowIngredientsSheet(false);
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
    stackedLayout,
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

  const stepSectionHeadings = resolveStepSectionHeadings(projectionState.steps);
  const currentStepData = projectionState.steps[navigation.activeRecipeStepIndex];
  const currentStepSectionHeading =
    stepSectionHeadings[navigation.activeRecipeStepIndex]?.heading ?? null;
  const canEditSteps =
    projectionState.recipeDetails?.contentSchemaVersion === 2 ||
    projectionState.recipeDetails?.contentSchemaVersion === 3;
  const focusedEdit = canEditSteps &&
    navigation.hasInstructions &&
    !isEditing &&
    !navigation.isPrepStep &&
    !navigation.singlePageEnabled && (
      <FocusedEditStepButton
        onStartEdit={() => editor.startEdit(navigation.activeRecipeStepIndex)}
      />
    );

  const ingredientsPaneProps = {
    ingredients: projectionState.ingredients,
    fallbackIngredients: projectionState.fallbackIngredients,
    steps: projectionState.steps,
    gathered,
    hasIngredientContext: Boolean(ingredientContext),
    displayedServings,
    showOriginalAmounts: projectionState.showOriginalAmounts,
    amountsPill: prepAmountsPill,
    projectionLoading: Boolean(
      ingredientContext && !projectionState.projection && !projectionState.projectionError
    ),
    projectionError: projectionState.projectionError,
    onRetryProjection: projectionState.retryProjection,
    onOpenDetails: () => completion.setShowDetailId(activeRecipe.id),
    onToggleIngredient: (ing: string) => toggleCookGathered(progressKey, ing),
  };

  if (projectionState.isLoading) {
    return (
      <div
        data-testid="cooks-mode-loading"
        className="fixed inset-0 z-[110] bg-cream flex items-center justify-center"
      >
        <SolarLoader label={t('cook.gettingReady', 'Getting your kitchen ready...', locale)} />
      </div>
    );
  }

  const sheetOpen = stackedLayout && showIngredientsSheet && !isEditing;

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.15, ease: 'easeOut' }}
      data-testid="cooks-mode-overlay"
      inert={completion.showOriginals || showHeroPhoto || sheetOpen || undefined}
      aria-hidden={completion.showOriginals || showHeroPhoto || sheetOpen || undefined}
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
        ingredientsPane={
          !stackedLayout ? (
            <CooksModeIngredientsPrep
              {...ingredientsPaneProps}
              spreadColumn
              onReportIngredients={
                !isEditing && projectionState.recipeDetails?.canReimport
                  ? () => completion.setReportContext('ingredients')
                  : undefined
              }
            />
          ) : undefined
        }
        originalPending={originalPending}
        originalActionRef={originalActionRef}
        photoOpenRef={photoOpenRef}
        showDetailId={completion.showDetailId}
        supperDishCount={supperDishes.length}
        onOpenDishes={() => setShowDishesSheet(true)}
        onChooseCookingView={navigation.chooseCookingView}
        onOpenOriginals={() => completion.setShowOriginals(true)}
        onOpenPhoto={() => setShowHeroPhoto(true)}
        onOpenReport={(reason) => completion.setReportContext(reason)}
        onClose={onClose}
      />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
        {!stackedLayout && (
          <div
            data-testid="cooks-mode-header-controls"
            className="flex min-h-16 shrink-0 items-center justify-between gap-3 border-b border-chrome-line bg-white px-6 py-2"
          >
            <CookingViewToggle
              cookingViewMode={navigation.cookingViewMode}
              isEditing={isEditing}
              isCompleting={completion.isCompleting}
              onChooseCookingView={navigation.chooseCookingView}
            />
            <div data-testid="cooks-mode-top-actions" className="flex items-center gap-2">
              {supperDishes.length > 1 && (
                <button
                  type="button"
                  data-testid="cooks-mode-dishes-btn"
                  disabled={isEditing || completion.isCompleting}
                  onClick={() => setShowDishesSheet(true)}
                  className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center gap-2 rounded-full border border-chrome-line bg-white px-3 py-2 text-sm font-semibold text-ink-body shadow-sm hover:bg-cream active:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <UtensilsCrossed size={16} aria-hidden="true" className="shrink-0" />
                  <span>
                    {tWithVars(
                      'cook.dishesCount',
                      'Dishes · {{count}}',
                      {
                        count: supperDishes.length,
                      },
                      locale
                    )}
                  </span>
                </button>
              )}
              {navigation.hasInstructions &&
                !isEditing &&
                projectionState.recipeDetails?.canReimport && (
                  <button
                    type="button"
                    data-testid="cooks-mode-report-steps"
                    aria-label={t('cook.reportStepsIssue', 'Report issue with steps', locale)}
                    onClick={() => completion.setReportContext('steps')}
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-white text-hearth-ink shadow-sm transition hover:bg-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <Flag size={20} aria-hidden="true" />
                  </button>
                )}
              {!completion.showDetailId && (
                <button
                  type="button"
                  data-testid="close-cooks-mode"
                  aria-label={t('cook.closeCooksMode', "Close cook's mode", locale)}
                  title={t('cook.closeCooksMode', "Close cook's mode", locale)}
                  onClick={onClose}
                  className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body shadow-sm transition hover:bg-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <X size={20} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}
        <CooksModeProgressHeader
          hasInstructions={navigation.hasInstructions}
          isPrepStep={navigation.isPrepStep}
          currentStep={navigation.effectiveStep}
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
            hasScaledStepSpans={projectionState.hasScaledStepSpans}
            quantitiesAvailable={projectionState.quantitiesAvailable}
            quantityRefreshError={projectionState.quantityRefreshError}
            quantityRefreshing={projectionState.quantityRefreshing}
            preparationReview={completion.preparationReview}
            reviewingPreparation={completion.reviewingPreparation}
            completionError={completion.completionError}
            isEditing={isEditing}
            hasInstructions={navigation.hasInstructions}
            isPrepStep={navigation.isPrepStep}
            stackedLayout={stackedLayout}
            ingredientsSheetOpen={sheetOpen}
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
                ? 'px-4 pt-4 pb-16 sm:px-5 md:px-12 md:pt-8 lg:px-20'
                : navigation.singlePageCooking || isEditing
                  ? 'px-4 pt-5 pb-8 md:px-10 md:pt-8 lg:px-16'
                  : 'px-5 pt-10 pb-20 sm:px-8 sm:pt-12 sm:pb-24 md:px-16 md:pt-16 lg:px-24 lg:pt-16'
            } text-left`}
          >
            <motion.div
              key={navigation.singlePageEnabled ? 'single-page' : projectionState.currentStep}
              initial={false}
              className="min-w-0 w-full max-w-4xl"
            >
              {!navigation.hasInstructions ? (
                <CooksModeNoStepsCard
                  contentError={projectionState.contentError}
                  canReimport={projectionState.recipeDetails?.canReimport}
                  recipeDetails={projectionState.recipeDetails}
                  onRetry={projectionState.retryLoadContent}
                  onReportSteps={() => completion.setReportContext('steps')}
                  onOpenDetails={() => completion.setShowDetailId(activeRecipe.id)}
                  onOpenOriginals={() => completion.setShowOriginals(true)}
                />
              ) : navigation.isPrepStep ? (
                <CooksModeIngredientsPrep {...ingredientsPaneProps} />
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
                  sectionHeading={currentStepSectionHeading}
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
          stackedLayout={stackedLayout}
          isEditing={isEditing}
          currentStep={navigation.effectiveStep}
          isPrepStep={navigation.isPrepStep}
          isCompletionAction={navigation.isCompletionAction}
          isCompleting={completion.isCompleting}
          checkingPreparation={completion.checkingPreparation}
          preparationReview={completion.preparationReview}
          ingredientContext={ingredientContext}
          projection={projectionState.projection}
          projectionError={projectionState.projectionError}
          ingredientsTriggerRef={ingredientsTriggerRef}
          onOpenIngredientsSheet={() => setShowIngredientsSheet(true)}
          onRetryViewSave={navigation.retrySaveCookingView}
          onPrevOrIngredients={navigation.prevStep}
          onNextOrComplete={
            !navigation.hasInstructions || (!navigation.isPrepStep && navigation.singlePageEnabled)
              ? () => void completion.finishCooking()
              : () => navigation.nextStep(() => void completion.finishCooking())
          }
        />
      </div>

      {sheetOpen && (
        <CooksModeIngredientsSheet
          triggerRef={ingredientsTriggerRef}
          onClose={() => setShowIngredientsSheet(false)}
          {...ingredientsPaneProps}
        />
      )}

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
        showHeroPhoto={showHeroPhoto}
        heroPhotoSrc={activeRecipe.image ? getImageUrl(activeRecipe.image) : null}
        heroPhotoAlt={activeRecipe.name || t('planner.recipeFallbackAlt', 'Recipe', locale)}
        photoOpenRef={photoOpenRef}
        onCloseHeroPhoto={() => setShowHeroPhoto(false)}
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
