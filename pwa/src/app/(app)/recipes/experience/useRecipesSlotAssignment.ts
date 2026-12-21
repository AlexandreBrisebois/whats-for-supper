'use client';

import { useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import type { Recipe } from '@/lib/api/recipes';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { usePlannerStore } from '@/store/plannerStore';
import { runAfterOverlayHistoryClean } from '@/lib/navigation/overlayHistory';
import { useLocale } from '@/components/common/LocaleProvider';
import { buildDetailSheetPlanningProps } from './recipesDetailPlanningProps';
import { executeSelectForPlanner } from './recipesPlannerSlotAssignment';
import { useRecipesDayChooserSelection } from './useRecipesDayChooserSelection';
import { useRecipesHostingSlotAssignment } from './useRecipesHostingSlotAssignment';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';
import { useRecipesReplacementRecoveryFlow } from './useRecipesReplacementRecoveryFlow';

interface UseRecipesSlotAssignmentParams {
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  reviewDuplicateParam: string | null;
}

export function useRecipesSlotAssignment({
  planningTarget,
  reviewDuplicateParam,
}: UseRecipesSlotAssignmentParams) {
  const { locale } = useLocale();
  const rawRouter = useRouter();
  const router = useMemo(
    () => ({
      ...rawRouter,
      push: (...args: Parameters<typeof rawRouter.push>) => {
        runAfterOverlayHistoryClean(() => {
          rawRouter.push(...args);
        });
      },
      replace: (...args: Parameters<typeof rawRouter.replace>) => {
        runAfterOverlayHistoryClean(() => {
          rawRouter.replace(...args);
        });
      },
    }),
    [rawRouter]
  );
  const {
    isHostingAddDish,
    openRecipeId,
    sourceGroceryReturn,
    grocerySourceEntry,
    setSourcePlanningEntry,
    detailRecipeId,
    setDetailRecipeId,
    originalSourceReview,
    restoreDetailReturnFocus,
    setChosenDetailTarget,
    setTargetRead,
    setTargetReadAttempt,
    setShowDayChooser,
    detailTargetKey,
    isCurrentDetailContext,
    getTargetReadGeneration,
    assignmentNeedsCheck,
    visibleTarget,
    targetReadError,
    targetChecking,
    planningDayLabel,
    targetCompleted,
    targetVoting,
    identicalTarget,
    confirmedPlannedTarget,
    targetReferenceForChooser,
  } = planningTarget;

  const {
    pendingRecovery,
    setPendingRecovery,
    recoveryDayChooser,
    setRecoveryDayChooser,
    recovery,
  } = useRecipesReplacementRecoveryFlow({
    router,
    targetReferenceForChooser,
    setDetailRecipeId,
  });

  const {
    nonCookingConfirmation,
    setNonCookingConfirmation,
    addOrReplace,
    setAddOrReplace,
    handleConfirmAddDish,
    handleConfirmReplaceMeal,
    handleDayChooserSelect,
  } = useRecipesDayChooserSelection({
    planningTarget,
    router,
    setPendingRecovery,
  });

  const handleDetailSheetClose = useCallback(() => {
    setDetailRecipeId(null);
    setSourcePlanningEntry(null);
    setShowDayChooser(null);
    setNonCookingConfirmation(null);
    setAddOrReplace(null);
    if (grocerySourceEntry && detailRecipeId === openRecipeId && sourceGroceryReturn) {
      usePlannerStore.getState().setActiveTab('grocery');
      router.replace(sourceGroceryReturn);
      return;
    }
    restoreDetailReturnFocus();
  }, [
    setDetailRecipeId,
    setSourcePlanningEntry,
    setShowDayChooser,
    setNonCookingConfirmation,
    setAddOrReplace,
    grocerySourceEntry,
    detailRecipeId,
    openRecipeId,
    sourceGroceryReturn,
    router,
    restoreDetailReturnFocus,
  ]);

  const reviewDetailTarget = useCallback(
    (slot: PlannerSlot) => {
      router.push(
        `/planner?dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
      );
    },
    [router]
  );

  const handleSelectForPlanner = (recipe: Recipe) =>
    executeSelectForPlanner(
      {
        planningTarget,
        router,
        reviewDetailTarget,
        setNonCookingConfirmation,
        setAddOrReplace,
        setPendingRecovery,
        locale,
      },
      recipe
    );

  const baseDetailSheetPlanningProps = buildDetailSheetPlanningProps({
    detailRecipeId,
    openRecipeId,
    reviewDuplicateParam,
    originalSourceReview,
    planningDayLabel,
    visibleTarget,
    assignmentNeedsCheck,
    targetReadError,
    confirmedPlannedTarget,
    detailTargetKey,
    targetChecking,
    targetCompleted,
    targetVoting,
    identicalTarget,
    targetReferenceForChooser,
    grocerySourceEntry,
    isCurrentDetailContext,
    getTargetReadGeneration,
    setTargetRead,
    setTargetReadAttempt,
    setShowDayChooser,
    setSourcePlanningEntry,
    setChosenDetailTarget,
    reviewDetailTarget,
    locale,
  });

  const { hostingCancelUrl, hostingBackUrl, handleSelectForHosting, detailSheetPlanningProps } =
    useRecipesHostingSlotAssignment({
      planningTarget,
      router,
      baseDetailSheetPlanningProps,
    });

  return {
    router,
    nonCookingConfirmation,
    setNonCookingConfirmation,
    addOrReplace,
    setAddOrReplace,
    handleConfirmAddDish,
    handleConfirmReplaceMeal,
    handleDayChooserSelect,
    pendingRecovery,
    recoveryDayChooser,
    setRecoveryDayChooser,
    recovery,
    handleDetailSheetClose,
    reviewDetailTarget,
    handleSelectForPlanner: isHostingAddDish ? handleSelectForHosting : handleSelectForPlanner,
    hostingCancelUrl,
    hostingBackUrl,
    detailSheetPlanningProps,
  };
}
