'use client';

import type React from 'react';
import { useCallback, useState } from 'react';
import type { useRouter } from 'next/navigation';
import { addHostingCandidate, newHostingMutationId } from '@/lib/api/hosting';
import { getRecipe } from '@/lib/api/recipes';
import { rememberPlanningResult } from '@/lib/planner/planningResult';
import type { AssignmentRecipe, PlannerSlot } from '@/lib/planner/slotAssignment';
import { upsertSupperDish } from '@/lib/api/planner';
import {
  addOrReplacePrimary,
  mealAcceptsAddedDish,
  mealIncludesRecipe,
} from '@/components/recipes/addOrReplace';
import { emptyPlan } from '@/lib/planner/supperPlan';
import { useUiStore } from '@/store/uiStore';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { buildHostingPlannerReturnUrl } from './recipesSearchHelpers';
import type {
  AddOrReplaceState,
  NonCookingConfirmationState,
} from './recipesPlannerSlotAssignment';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';

interface UseRecipesDayChooserSelectionParams {
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  router: ReturnType<typeof useRouter>;
  setPendingRecovery: React.Dispatch<
    React.SetStateAction<{ slot: PlannerSlot; recipe: AssignmentRecipe } | null>
  >;
}

export function useRecipesDayChooserSelection({
  planningTarget,
  router,
  setPendingRecovery,
}: UseRecipesDayChooserSelectionParams) {
  const { locale } = useLocale();
  const {
    suppliedReference,
    detailRecipeId,
    setDetailRecipeId,
    originalSourceReview,
    setChosenDetailTarget,
    setShowDayChooser,
    detailTargetKey,
    isCurrentDetailContext,
  } = planningTarget;

  const [nonCookingConfirmation, setNonCookingConfirmation] =
    useState<NonCookingConfirmationState | null>(null);

  const [addOrReplace, setAddOrReplace] = useState<AddOrReplaceState | null>(null);

  const handleConfirmAddDish = useCallback(async () => {
    const current = addOrReplace;
    if (!current || current.alreadyInMeal || current.submitting) return;
    if (!current.slot.occurrenceId) {
      setAddOrReplace({
        ...current,
        error: t(
          'recipes.addDishFailed',
          'Could not add this dish. Review the selected day in Planner.',
          locale
        ),
      });
      return;
    }
    setAddOrReplace({ ...current, submitting: true, error: null });
    try {
      await upsertSupperDish(current.slot.date, current.recipe.id, {
        occurrenceId: current.slot.occurrenceId,
      });
      if (current.slot.referenceWeekStartDate) {
        rememberPlanningResult({
          ...current.slot,
          referenceWeekStartDate: current.slot.referenceWeekStartDate,
          recipeId: current.recipe.id,
          recipeName: current.recipe.name ?? '',
        });
      }
      setAddOrReplace(null);
      setDetailRecipeId(null);
      router.push(
        `/planner?success=1&dayIndex=${current.slot.dayIndex}&weekOffset=${current.slot.weekOffset}&referenceWeekStartDate=${current.slot.referenceWeekStartDate}`
      );
    } catch {
      setAddOrReplace({
        ...current,
        submitting: false,
        error: t(
          'recipes.addDishFailed',
          'Could not add this dish. Review the selected day in Planner.',
          locale
        ),
      });
    }
  }, [addOrReplace, locale, router, setDetailRecipeId]);

  const handleConfirmReplaceMeal = useCallback(() => {
    const current = addOrReplace;
    if (!current || current.alreadyInMeal || current.submitting) return;
    setAddOrReplace(null);
    setDetailRecipeId(null);
    setPendingRecovery({ slot: current.slot, recipe: current.recipe });
  }, [addOrReplace, setDetailRecipeId, setPendingRecovery]);

  const handleDayChooserSelect = useCallback(
    async (
      slot: PlannerSlot,
      knownRecipe?: {
        id?: string | null;
        name?: string | null;
        imageUrl?: string | null;
        mealTypes?: string[] | null;
      } | null
    ) => {
      const slotPlan = slot.plan ?? emptyPlan();
      if (slotPlan.kind === 'hosting' && slotPlan.status === 'open') {
        if (!slot.isPast && detailRecipeId && !originalSourceReview) {
          try {
            await addHostingCandidate(slotPlan.occasionId, detailRecipeId, newHostingMutationId());
          } catch {
            useUiStore.getState().addToast({
              type: 'error',
              message: t(
                'hostingHost.addCandidateFailed',
                'Could not add this dish. Try again.',
                locale
              ),
            });
            return;
          }
        }
        setShowDayChooser(null);
        setDetailRecipeId(null);
        router.push(
          buildHostingPlannerReturnUrl({
            occasionId: slotPlan.occasionId,
            returnTo: 'overview',
            weekOffset: String(slot.weekOffset),
            referenceWeekStartDate: slot.referenceWeekStartDate ?? suppliedReference,
          })
        );
        return;
      }

      setChosenDetailTarget({
        entry: planningTarget.entryContextKey,
        slot,
      });
      setShowDayChooser(null);

      if (!detailRecipeId || originalSourceReview) return;
      if (slot.status === 2 || slot.status === 4 || slot.isPast) return;

      const isNonCooking = slotPlan.kind === 'notCooking' || slotPlan.kind === 'mystery';
      const isChosenHosting =
        slotPlan.kind === 'hosting' &&
        slotPlan.status === 'chosen' &&
        (slotPlan.dishes?.length ?? 0) > 0;
      const isOccupiedMeal = slotPlan.kind === 'meal' || isChosenHosting;
      if (!isNonCooking && !isOccupiedMeal) return;

      const prevKey = detailTargetKey;
      const key = planningTarget.detailTargetKeyFor(slot);
      let resolved: {
        id: string;
        name?: string | null;
        imageUrl?: string | null;
        mealTypes?: string[] | null;
      } | null =
        knownRecipe?.id === detailRecipeId
          ? {
              id: detailRecipeId,
              name: knownRecipe.name,
              imageUrl: knownRecipe.imageUrl,
              mealTypes: knownRecipe.mealTypes,
            }
          : null;
      if (!resolved) {
        try {
          resolved = await getRecipe(detailRecipeId);
        } catch {
          return;
        }
      }
      if ((!isCurrentDetailContext(key) && !isCurrentDetailContext(prevKey)) || !resolved) return;

      const assignmentRecipe: AssignmentRecipe = {
        id: resolved.id,
        name: resolved.name ?? null,
        image: resolved.imageUrl ?? '',
      };
      if (isNonCooking) {
        setNonCookingConfirmation({ key, slot, recipe: assignmentRecipe });
        return;
      }

      const effectivePrimary =
        slotPlan.kind === 'hosting' ? 'add' : addOrReplacePrimary(resolved.mealTypes);

      if (mealIncludesRecipe(slotPlan, detailRecipeId)) {
        setAddOrReplace({
          key,
          slot: { ...slot, plan: slotPlan },
          recipe: assignmentRecipe,
          primary: effectivePrimary,
          alreadyInMeal: true,
        });
        return;
      }

      if (mealAcceptsAddedDish({ ...slot, plan: slotPlan })) {
        setAddOrReplace({
          key,
          slot: { ...slot, plan: slotPlan },
          recipe: assignmentRecipe,
          primary: effectivePrimary,
          alreadyInMeal: false,
        });
      }
    },
    [
      detailRecipeId,
      detailTargetKey,
      isCurrentDetailContext,
      locale,
      originalSourceReview,
      planningTarget,
      router,
      setChosenDetailTarget,
      setDetailRecipeId,
      setShowDayChooser,
      suppliedReference,
    ]
  );

  return {
    nonCookingConfirmation,
    setNonCookingConfirmation,
    addOrReplace,
    setAddOrReplace,
    handleConfirmAddDish,
    handleConfirmReplaceMeal,
    handleDayChooserSelect,
  };
}
