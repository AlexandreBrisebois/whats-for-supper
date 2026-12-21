import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Guid } from '@microsoft/kiota-abstractions';
import { useLocale } from '@/components/common/LocaleProvider';
import { prepareSupper } from '@/lib/api/supper-servings';
import { CalendarUnavailableError } from '@/lib/deployment-calendar';
import { getIngredientProjection } from '@/lib/api/recipes';
import type { IngredientContext, Recipe } from '@/lib/api/recipes';
import type { IngredientProjection, PrepareSupperRequest } from '@/lib/api/generated/models';
import { planDishes, type SupperDish } from '@/lib/planner/supperPlan';
import { t } from '@/locales';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';
import type {
  PostDishState,
  PreparationReviewState,
  ProjectionReadState,
  QuantityGenerationControls,
  QuantityNoticeState,
} from './types';
import { useCooksModeImportIssues } from './useCooksModeImportIssues';

class PreparationReviewError extends Error {}

export interface UseCooksModeCompletionAndIssuesOptions {
  recipeId: string;
  progressKey: string;
  recipeName?: string | null;
  ingredientContext?: IngredientContext;
  supperDishes?: SupperDish[];
  contextKey: string | null;
  contentKey: string;
  recipeDetails: Recipe | null;
  projection?: IngredientProjection;
  quantitiesAvailable: boolean;
  setRecipeDetails: Dispatch<SetStateAction<Recipe | null>>;
  setProjectionRead: Dispatch<SetStateAction<ProjectionReadState | null>>;
  setQuantityNotice: Dispatch<SetStateAction<QuantityNoticeState | null>>;
  setReimportAcknowledgement: Dispatch<SetStateAction<boolean>>;
  generationControls: QuantityGenerationControls;
  onClose: () => void;
  onCooked?: () => void;
}

function isDishRemovedInStore(recipeId: string, context: IngredientContext): boolean {
  if (context.context !== 'assigned') return false;
  const state = useWeekStore.getState?.();
  if (!state) return false;
  const candidates = [...(state.schedule ?? []), ...(state.pinnedCurrentWeek?.days ?? [])];
  const day = candidates.find((d) => d.date === context.supperDate);
  if (!day || day.occurrenceId !== context.occurrenceId) return false;
  const dishes = planDishes(day.plan);
  if (!dishes) return false;
  return !dishes.some((d) => d.recipe.id === recipeId);
}

function getUnpreparedSiblings(
  recipeId: string,
  context: IngredientContext | undefined,
  fallbackDishes: SupperDish[]
): SupperDish[] {
  if (context?.context !== 'assigned') return [];
  const state = useWeekStore.getState?.();
  const candidates = [...(state?.schedule ?? []), ...(state?.pinnedCurrentWeek?.days ?? [])];
  const day = candidates.find(
    (d) => d.date === context.supperDate && d.occurrenceId === context.occurrenceId
  );
  const dishes = planDishes(day?.plan) ?? fallbackDishes;
  return dishes.filter((d) => d.recipe.id !== recipeId && !d.preparation);
}

export function useCooksModeCompletionAndIssues({
  recipeId,
  progressKey,
  recipeName,
  ingredientContext,
  supperDishes = [],
  contextKey,
  contentKey,
  recipeDetails,
  projection,
  quantitiesAvailable,
  setRecipeDetails,
  setProjectionRead,
  setQuantityNotice,
  setReimportAcknowledgement,
  generationControls,
  onClose,
  onCooked,
}: UseCooksModeCompletionAndIssuesOptions) {
  const { locale } = useLocale();
  const [showCelebration, setShowCelebration] = useState(false);
  const [postDishState, setPostDishState] = useState<PostDishState>(null);
  const [isCompleting, setIsCompleting] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const completionInFlight = useRef(false);
  const uncertainPreparation = useRef<PrepareSupperRequest | null>(null);
  const [checkingPreparation, setCheckingPreparation] = useState(false);
  const [preparationReview, setPreparationReview] = useState<PreparationReviewState>(null);
  const [reviewingPreparation, setReviewingPreparation] = useState(false);

  const preparationReviewRef = useRef(preparationReview);
  useLayoutEffect(() => {
    preparationReviewRef.current = preparationReview;
  }, [preparationReview]);

  const importIssues = useCooksModeImportIssues({
    recipeId,
    contentKey,
    recipeDetails,
    setRecipeDetails,
    setQuantityNotice,
    setReimportAcknowledgement,
    generationControls,
  });

  const celebrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [prevRecipeId, setPrevRecipeId] = useState(recipeId);
  if (recipeId !== prevRecipeId) {
    setPrevRecipeId(recipeId);
    setShowCelebration(false);
    setIsCompleting(false);
    setCompletionError(null);
    setCheckingPreparation(false);
    setPreparationReview(null);
    setPostDishState(null);
  }

  useEffect(() => {
    completionInFlight.current = false;
    uncertainPreparation.current = null;
    return () => {
      if (celebrationTimerRef.current !== null) {
        clearTimeout(celebrationTimerRef.current);
        celebrationTimerRef.current = null;
      }
    };
  }, [recipeId]);

  const clearQuantitiesPreparationReview = () => {
    if (preparationReviewRef.current === 'quantities') {
      uncertainPreparation.current = null;
      setCheckingPreparation(false);
      setPreparationReview(null);
      setCompletionError(null);
    }
  };

  const reviewPreparation = async () => {
    if (!contextKey || ingredientContext?.context !== 'assigned' || reviewingPreparation) return;
    setReviewingPreparation(true);
    setCompletionError(null);
    const generation = generationControls.nextGeneration();
    try {
      const current = await getIngredientProjection(recipeId, ingredientContext);
      if (generation !== generationControls.currentGeneration()) return;
      if (current.preparation || current.dishPreparation) {
        setProjectionRead({ key: contextKey, data: current });
        uncertainPreparation.current = null;
        setCheckingPreparation(false);
        setPreparationReview(null);
        useWeekStore.getState().confirmPreparation({
          occurrenceId: current.occurrenceId,
          recipeId: current.recipeId,
          supperDate: current.supperDate,
          dishPreparation:
            current.dishPreparation ??
            (current.preparation
              ? {
                  preparedOn: current.preparation.preparedOn,
                  preparedAtUtc: current.preparation.preparedAtUtc,
                }
              : undefined),
          alreadyPrepared: true,
          preparation: current.preparation ?? null,
        });
        return;
      }
      if (!current.preparationPlanToken || !current.preparationServingVersion)
        throw new Error('Preparation needs confirmation.');
      if (current.version !== generationControls.getAppliedProjection()?.version) {
        setPreparationReview('quantities');
        setQuantityNotice({ key: contextKey, available: true, error: false });
      } else {
        setProjectionRead({ key: contextKey, data: current });
        uncertainPreparation.current = null;
        setCheckingPreparation(false);
        setPreparationReview(null);
        setQuantityNotice({ key: contextKey, available: false, error: false });
      }
    } catch {
      if (generation === generationControls.currentGeneration())
        setCompletionError(
          t(
            'cook.preparationReviewFailed',
            'Could not review this supper. Your cooking work is kept.',
            locale
          )
        );
    } finally {
      setReviewingPreparation(false);
    }
  };

  const finishCooking = async () => {
    if (
      completionInFlight.current ||
      projection?.preparation ||
      projection?.dishPreparation ||
      preparationReview
    )
      return;
    completionInFlight.current = true;
    setIsCompleting(true);
    setCompletionError(null);
    const displayName =
      recipeDetails?.name || recipeName || t('cook.untitledRecipe', 'Untitled Recipe', locale);
    try {
      if (ingredientContext?.context === 'assigned') {
        const handleRemovedElsewhere = async () => {
          await useWeekStore.getState().markCooked(recipeId);
          uncertainPreparation.current = null;
          setCheckingPreparation(false);
          setPreparationReview(null);
          completionInFlight.current = false;
          setIsCompleting(false);
          setPostDishState({
            kind: 'removed',
            dishName: displayName,
            supperDate: ingredientContext.supperDate,
          });
        };

        if (isDishRemovedInStore(recipeId, ingredientContext)) {
          await handleRemovedElsewhere();
          return;
        }

        const displayed = generationControls.getAppliedProjection();
        if (
          !uncertainPreparation.current &&
          (!displayed?.preparationPlanToken ||
            !displayed.preparationServingVersion ||
            quantitiesAvailable)
        )
          throw new PreparationReviewError(
            t(
              'cook.reviewPreparation',
              'Review the current supper and quantities before preparing it.',
              locale
            )
          );
        const request: PrepareSupperRequest = uncertainPreparation.current ?? {
          expectedOccurrenceId: ingredientContext.occurrenceId as Guid,
          recipeId: recipeId as Guid,
          expectedPlanToken: displayed!.preparationPlanToken,
          expectedServingVersion: displayed!.preparationServingVersion,
        };
        const confirmCaptured = async () => {
          const current = await getIngredientProjection(recipeId, ingredientContext);
          const confirmedDish = current.dishPreparation;
          const confirmedSupper =
            current.preparation?.planToken === request.expectedPlanToken &&
            current.preparation?.servingVersion === request.expectedServingVersion
              ? current.preparation
              : null;
          if (!confirmedDish && !confirmedSupper) {
            setPreparationReview('required');
            throw new PreparationReviewError(
              t(
                'cook.preparationUnconfirmed',
                'Preparation could not be confirmed. Review this supper before trying again.',
                locale
              )
            );
          }
          return {
            occurrenceId: request.expectedOccurrenceId,
            recipeId: request.recipeId,
            supperDate: current.supperDate,
            dishPreparation:
              confirmedDish ??
              (confirmedSupper
                ? {
                    preparedOn: confirmedSupper.preparedOn,
                    preparedAtUtc: confirmedSupper.preparedAtUtc,
                  }
                : undefined),
            alreadyPrepared: false,
            preparation: confirmedSupper,
          };
        };
        let outcome;
        if (uncertainPreparation.current) outcome = await confirmCaptured();
        else {
          try {
            outcome = await prepareSupper(ingredientContext.supperDate, request);
          } catch (error) {
            const status = (error as { responseStatusCode?: number })?.responseStatusCode;
            if (status === 409) {
              if (isDishRemovedInStore(recipeId, ingredientContext)) {
                await handleRemovedElsewhere();
                return;
              }
              setPreparationReview('required');
              throw error;
            }
            if (status === 400 || status === 412) {
              setPreparationReview('required');
              throw error;
            }
            uncertainPreparation.current = request;
            setCheckingPreparation(true);
            outcome = await confirmCaptured();
          }
        }
        uncertainPreparation.current = null;
        setCheckingPreparation(false);
        useWeekStore.getState().confirmPreparation(outcome);

        const remainingUnprepared = getUnpreparedSiblings(
          recipeId,
          ingredientContext,
          supperDishes
        );
        if (outcome.alreadyPrepared) {
          completionInFlight.current = false;
          setIsCompleting(false);
          setPostDishState({
            kind: 'already-prepared',
            dishName: displayName,
            supperDate: ingredientContext.supperDate,
          });
          return;
        }
        if (!outcome.preparation && remainingUnprepared.length > 0) {
          usePlannerStore.getState().resetCookGathered(progressKey);
          usePlannerStore.getState().resetCookProgress(progressKey);
          completionInFlight.current = false;
          setIsCompleting(false);
          setPostDishState({
            kind: 'completed',
            dishName: displayName,
            supperDate: ingredientContext.supperDate,
          });
          return;
        }
      } else await useWeekStore.getState().markCooked(recipeId);
      usePlannerStore.getState().resetCookGathered(progressKey);
      usePlannerStore.getState().resetCookProgress(progressKey);
      setShowCelebration(true);
      if (celebrationTimerRef.current !== null) {
        clearTimeout(celebrationTimerRef.current);
      }
      celebrationTimerRef.current = setTimeout(() => {
        celebrationTimerRef.current = null;
        onCooked?.();
        onClose();
      }, 600);
    } catch (error) {
      completionInFlight.current = false;
      setIsCompleting(false);
      setCompletionError(
        error instanceof CalendarUnavailableError || error instanceof PreparationReviewError
          ? error.message
          : t(
              'cook.completionFailed',
              'Could not save cooking completion. Please try again.',
              locale
            )
      );
    }
  };

  return {
    showCelebration,
    postDishState,
    setPostDishState,
    isCompleting,
    completionError,
    checkingPreparation,
    preparationReview,
    reviewingPreparation,
    reviewPreparation,
    finishCooking,
    clearQuantitiesPreparationReview,
    ...importIssues,
  };
}
