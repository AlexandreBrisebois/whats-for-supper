'use client';

import { useCallback, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  addHostingCandidate,
  displayHostingTitle,
  getApiErrorStatus,
  getHostingOverview,
  newHostingMutationId,
} from '@/lib/api/hosting';
import { getRecipe, type Recipe } from '@/lib/api/recipes';
import {
  calendarAnchorIsFresh,
  CalendarUnavailableError,
  type loadCalendarSnapshot,
} from '@/lib/deployment-calendar';
import { rememberPlanningResult } from '@/lib/planner/planningResult';
import {
  assignRecipeToEmptySlot,
  getPlannerSlot,
  type AssignmentRecipe,
  type PlannerSlot,
} from '@/lib/planner/slotAssignment';
import { upsertSupperDish } from '@/lib/api/planner';
import {
  addOrReplacePrimary,
  decideOccupiedMealPlanning,
  mealAcceptsAddedDish,
  mealIncludesRecipe,
  type AddOrReplacePrimary,
} from '@/components/recipes/addOrReplace';
import { resolveDayPlan } from '@/lib/planner/supperPlan';
import { usePlannerStore } from '@/store/plannerStore';
import { useUiStore } from '@/store/uiStore';
import { t, tWithVars } from '@/locales';
import { buildDetailSheetPlanningProps } from './recipesDetailPlanningProps';
import { buildHostingPlannerReturnUrl } from './recipesSearchHelpers';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';
import { useRecipesReplacementRecoveryFlow } from './useRecipesReplacementRecoveryFlow';

const toAssignmentRecipe = (recipe: Recipe): AssignmentRecipe => ({
  id: recipe.id,
  name: recipe.name ?? null,
  image: recipe.imageUrl ?? '',
});

interface UseRecipesSlotAssignmentParams {
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  reviewDuplicateParam: string | null;
}

export function useRecipesSlotAssignment({
  planningTarget,
  reviewDuplicateParam,
}: UseRecipesSlotAssignmentParams) {
  const router = useRouter();
  const {
    hasPlanningTarget,
    addDishIntent,
    hostingOccasion,
    isHostingAddDish,
    hostingReturnTo,
    hostingOverview,
    setHostingOverview,
    hostingLoadState,
    setHostingLoadState,
    weekOffset,
    suppliedReference,
    chosenTarget,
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
    readAutomaticCalendar,
    setShowDayChooser,
    uncertainAssignment,
    setUncertainAssignment,
    detailTargetKey,
    isCurrentDetailContext,
    getTargetReadGeneration,
    bumpTargetReadGeneration,
    assignmentNeedsCheck,
    automaticTarget,
    visibleTarget,
    targetReadError,
    targetChecking,
    planningDayLabel,
    targetCompleted,
    targetVoting,
    targetReview,
    identicalTarget,
    confirmedPlannedTarget,
    targetReferenceForChooser,
    refreshDetailTarget,
  } = planningTarget;

  const [nonCookingConfirmation, setNonCookingConfirmation] = useState<{
    key: string;
    slot: PlannerSlot;
    recipe: AssignmentRecipe;
  } | null>(null);

  const [addOrReplace, setAddOrReplace] = useState<{
    key: string;
    slot: PlannerSlot;
    recipe: AssignmentRecipe;
    primary: AddOrReplacePrimary;
    alreadyInMeal: boolean;
    submitting?: boolean;
    error?: string | null;
  } | null>(null);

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

  const handleSelectForPlanner = async (recipe: Recipe) => {
    const key = detailTargetKey;
    const active = () => isCurrentDetailContext(key);
    if (targetChecking)
      throw new Error(
        t('recipes.checkPlanFailed', 'Could not confirm this meal. Retry check before saving.')
      );
    if (targetReadError) throw new Error(targetReadError);
    if (!visibleTarget)
      throw new Error(
        t('recipes.checkPlanFailed', 'Could not confirm this meal. Retry check before saving.')
      );
    const previous = uncertainAssignment?.key === key ? uncertainAssignment : null;
    if (previous) {
      const checked = await getPlannerSlot(
        previous.slot.weekOffset,
        previous.slot.dayIndex,
        previous.slot.referenceWeekStartDate
      );
      if (!active()) return;
      if (!checked)
        throw new Error(
          t('recipes.checkPlanFailed', 'Could not confirm this meal. Retry check before saving.')
        );
      const checkedPlan = resolveDayPlan(checked);
      if (mealIncludesRecipe(checkedPlan, previous.recipe.id)) {
        rememberPlanningResult({
          ...checked,
          referenceWeekStartDate: checked.referenceWeekStartDate!,
          recipeId: previous.recipe.id,
          recipeName: previous.recipe.name ?? '',
        });
        setUncertainAssignment(null);
        router.push(
          `/planner?success=1&dayIndex=${checked.dayIndex}&weekOffset=${checked.weekOffset}&referenceWeekStartDate=${checked.referenceWeekStartDate}`
        );
        return;
      }
      setUncertainAssignment(null);
      if (
        automaticTarget &&
        checkedPlan.kind === 'empty' &&
        checked.status === 0 &&
        !checked.removalToken
      )
        refreshDetailTarget();
      else setTargetRead({ key, slot: checked });
      throw new Error(
        checkedPlan.kind !== 'empty' || checked.status !== 0
          ? t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.')
          : t('recipes.notSaved', 'This meal was not saved. Try saving again.')
      );
    }
    if (targetReview || identicalTarget) {
      reviewDetailTarget(visibleTarget);
      return;
    }
    const captured = visibleTarget;
    const generation = getTargetReadGeneration();
    let fresh: Awaited<ReturnType<typeof loadCalendarSnapshot>> | undefined;
    if (automaticTarget) {
      try {
        fresh = await readAutomaticCalendar();
      } catch (error) {
        if (active() && getTargetReadGeneration() === generation)
          setTargetRead({
            key,
            slot: captured,
            error: error instanceof Error ? error.message : new CalendarUnavailableError().message,
          });
        return;
      }
      if (!active() || getTargetReadGeneration() !== generation) return;
      if (!calendarAnchorIsFresh(fresh.anchor) || captured.date < fresh.calendar.today) {
        refreshDetailTarget();
        return;
      }
    }
    let slot: PlannerSlot | null;
    try {
      slot = await getPlannerSlot(
        captured.weekOffset,
        captured.dayIndex,
        captured.referenceWeekStartDate
      );
    } catch (error) {
      if (active() && getTargetReadGeneration() === generation)
        setTargetRead({
          key,
          slot: captured,
          error: error instanceof Error ? error.message : new CalendarUnavailableError().message,
        });
      return;
    }
    if (!active() || getTargetReadGeneration() !== generation) return;
    if (fresh && !calendarAnchorIsFresh(fresh.anchor)) {
      refreshDetailTarget();
      return;
    }
    if (!slot || slot.referenceWeekStartDate !== captured.referenceWeekStartDate) {
      setTargetRead({
        key,
        slot: captured,
        error: t(
          'recipes.checkPlanFailed',
          'Could not confirm this meal. Retry check before saving.'
        ),
      });
      return;
    }
    const slotPlan = resolveDayPlan(slot);
    if (slot.status === 2 || slot.status === 4) {
      setTargetRead({ key, slot });
      return;
    }
    const assignmentRecipe = toAssignmentRecipe(recipe);
    if (mealIncludesRecipe(slotPlan, recipe.id)) {
      setTargetRead({ key, slot });
      setAddOrReplace({
        key,
        slot: { ...slot, plan: slotPlan },
        recipe: assignmentRecipe,
        primary: addOrReplacePrimary(recipe.mealTypes),
        alreadyInMeal: true,
      });
      return;
    }
    if (slotPlan.kind === 'notCooking' || slotPlan.kind === 'mystery') {
      setNonCookingConfirmation({ key, slot, recipe: assignmentRecipe });
      return;
    }
    if (slot.status !== 0 && slot.status !== 1 && slot.status !== undefined)
      throw new Error(
        t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.')
      );
    if (slotPlan.kind === 'hosting' && slotPlan.status === 'open') {
      if (!slot.isPast) {
        try {
          await addHostingCandidate(slotPlan.occasionId, recipe.id, newHostingMutationId());
        } catch {
          throw new Error(
            t('hostingHost.addCandidateFailed', 'Could not add this dish. Try again.')
          );
        }
        if (!active()) return;
      }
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
    const isChosenHostingMeal =
      slotPlan.kind === 'hosting' &&
      slotPlan.status === 'chosen' &&
      (slotPlan.dishes?.length ?? 0) > 0;
    if (slotPlan.kind === 'meal' || isChosenHostingMeal) {
      if (addDishIntent && !chosenTarget && slot.occurrenceId && !slot.isPast) {
        try {
          await upsertSupperDish(slot.date, recipe.id, {
            occurrenceId: slot.occurrenceId,
          });
        } catch {
          throw new Error(
            t(
              'recipes.addDishFailed',
              'Could not add this dish. Review the selected day in Planner.'
            )
          );
        }
        if (!active()) return;
        if (slot.referenceWeekStartDate) {
          rememberPlanningResult({
            ...slot,
            referenceWeekStartDate: slot.referenceWeekStartDate,
            recipeId: recipe.id,
            recipeName: recipe.name ?? '',
          });
        }
        setDetailRecipeId(null);
        router.push(
          `/planner?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
        );
        return;
      }
      const origin = hasPlanningTarget && !chosenTarget ? 'plannerPick' : 'dayChoice';
      const decision = decideOccupiedMealPlanning({
        slot: { ...slot, plan: slotPlan },
        recipeId: recipe.id,
        mealTypes: recipe.mealTypes,
        origin,
      });
      if (decision.kind === 'alreadyInMeal') {
        setTargetRead({ key, slot });
        setAddOrReplace({
          key,
          slot: { ...slot, plan: slotPlan },
          recipe: assignmentRecipe,
          primary: addOrReplacePrimary(recipe.mealTypes),
          alreadyInMeal: true,
        });
        return;
      }
      if (decision.kind === 'choose') {
        setAddOrReplace({
          key,
          slot: { ...slot, plan: slotPlan },
          recipe: assignmentRecipe,
          primary: decision.primary,
          alreadyInMeal: false,
        });
        return;
      }
      setDetailRecipeId(null);
      setPendingRecovery({ slot, recipe: assignmentRecipe });
      return;
    }
    if (slot.removalToken)
      throw new Error(
        t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.')
      );
    try {
      await assignRecipeToEmptySlot(
        slot.weekOffset,
        slot.dayIndex,
        assignmentRecipe,
        slot.referenceWeekStartDate
      );
    } catch (error) {
      if (!active()) return;
      const status = (error as { responseStatusCode?: number })?.responseStatusCode;
      if (![400, 401, 403, 409].includes(status ?? 0)) {
        bumpTargetReadGeneration();
        setTargetRead({ key, slot });
        setUncertainAssignment({ key, slot, recipe: assignmentRecipe });
        throw new Error(
          t(
            'recipes.checkPlanRequired',
            'The save could not be confirmed. Activate again to check the selected day before another save.'
          )
        );
      }
      throw new Error(
        t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.')
      );
    }
    if (!active()) return;
    rememberPlanningResult({
      ...slot,
      referenceWeekStartDate: slot.referenceWeekStartDate!,
      recipeId: recipe.id,
      recipeName: recipe.name ?? '',
    });
    router.push(
      `/planner?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
    );
  };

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
  });

  const hostingCancelUrl = buildHostingPlannerReturnUrl({
    occasionId: hostingOccasion,
    returnTo: hostingReturnTo,
    weekOffset,
    referenceWeekStartDate: suppliedReference,
  });

  const hostingBackUrl = useMemo(() => {
    if (hostingLoadState === 'notFound') {
      return buildHostingPlannerReturnUrl({
        weekOffset,
        referenceWeekStartDate: suppliedReference,
      });
    }
    if (hostingOverview?.status === 'cancelled') {
      return buildHostingPlannerReturnUrl({
        weekOffset,
        referenceWeekStartDate: suppliedReference,
      });
    }
    if (hostingOverview?.status === 'chosen') {
      return buildHostingPlannerReturnUrl({
        occasionId: hostingOccasion,
        returnTo: 'overview',
        weekOffset,
        referenceWeekStartDate: suppliedReference,
      });
    }
    return hostingCancelUrl;
  }, [
    hostingLoadState,
    hostingOverview?.status,
    hostingOccasion,
    weekOffset,
    suppliedReference,
    hostingCancelUrl,
  ]);

  const handleSelectForHosting = useCallback(
    async (recipe: Recipe) => {
      if (!hostingOccasion) return;
      try {
        await addHostingCandidate(hostingOccasion, recipe.id, newHostingMutationId());
        setDetailRecipeId(null);
        router.push(hostingCancelUrl);
      } catch (error) {
        const status = getApiErrorStatus(error);
        if (status === 409) {
          try {
            const latest = await getHostingOverview(hostingOccasion);
            setHostingOverview(latest);
          } catch {
            // Keep previously loaded overview title if refresh fails.
          }
          setHostingLoadState('locked');
          return;
        }
        if (status === 404) {
          setHostingLoadState('notFound');
          return;
        }
        throw new Error(t('hostingHost.addCandidateFailed', 'Could not add this dish. Try again.'));
      }
    },
    [
      hostingOccasion,
      hostingCancelUrl,
      router,
      setDetailRecipeId,
      setHostingLoadState,
      setHostingOverview,
    ]
  );

  const detailSheetPlanningProps = isHostingAddDish
    ? {
        ...baseDetailSheetPlanningProps,
        plannerDayLabel: null,
        ingredientContext: undefined,
        planningNeedsCheck: false,
        plannedDayLabel: undefined,
        onOpenPlannedDay: undefined,
        planningEnabled: true,
        planningLoading: hostingLoadState === 'loading',
        planningMessageTone:
          hostingLoadState === 'locked' || hostingLoadState === 'notFound'
            ? ('alert' as const)
            : ('status' as const),
        planningMessage:
          hostingLoadState === 'locked'
            ? tWithVars('hostingHost.dishesLocked', 'Menu ideas for {{title}} are locked.', {
                title: displayHostingTitle(hostingOverview?.title),
              })
            : hostingLoadState === 'notFound'
              ? t('hostingHost.occasionNotFound', 'This hosting occasion could not be found.')
              : undefined,
        planningActionLabel:
          hostingLoadState === 'locked'
            ? t('hostingHost.backToHosting', 'Back to hosting')
            : hostingLoadState === 'notFound'
              ? t('hostingHost.backToPlanner', 'Back to Planner')
              : hostingOverview
                ? tWithVars('hostingHost.addDishAction', 'Add to {{title}}', {
                    title: displayHostingTitle(hostingOverview.title),
                  })
                : t('hostingHost.addDish', 'Add a menu idea'),
        onChangeDay: undefined,
        onRetryTarget:
          hostingLoadState === 'locked' || hostingLoadState === 'notFound'
            ? () => {
                setDetailRecipeId(null);
                router.push(hostingBackUrl);
              }
            : undefined,
        secondaryPlanningActionLabel: undefined,
        secondaryPlanningTestId: undefined,
        onSecondaryPlanningAction: undefined,
      }
    : baseDetailSheetPlanningProps;

  const handleConfirmAddDish = useCallback(async () => {
    const current = addOrReplace;
    if (!current || current.alreadyInMeal || current.submitting) return;
    if (!current.slot.occurrenceId) {
      setAddOrReplace({
        ...current,
        error: t(
          'recipes.addDishFailed',
          'Could not add this dish. Review the selected day in Planner.'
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
          'Could not add this dish. Review the selected day in Planner.'
        ),
      });
    }
  }, [addOrReplace, router, setDetailRecipeId]);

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
      const slotPlan = slot.plan ?? resolveDayPlan(slot);
      if (slotPlan.kind === 'hosting' && slotPlan.status === 'open') {
        if (!slot.isPast && detailRecipeId && !originalSourceReview) {
          try {
            await addHostingCandidate(slotPlan.occasionId, detailRecipeId, newHostingMutationId());
          } catch {
            useUiStore.getState().addToast({
              type: 'error',
              message: t('hostingHost.addCandidateFailed', 'Could not add this dish. Try again.'),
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
