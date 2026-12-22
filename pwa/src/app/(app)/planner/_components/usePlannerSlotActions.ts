'use client';

import { useCallback, useRef, useState } from 'react';
import type { useRouter } from 'next/navigation';
import { useLocale } from '@/components/common/LocaleProvider';
import type { PlannerOverlay, RecoverySlot } from '@/lib/planner/plannerOverlay';
import {
  deferToFollowingWeek,
  type AssignmentRecipe,
  type PlannerSlot,
} from '@/lib/planner/slotAssignment';
import {
  decideOccupiedMealPlanning,
  mealIncludesRecipe,
  type AddOrReplacePrimary,
} from '@/components/recipes/addOrReplace';
import { headlineDish, emptyPlan } from '@/lib/planner/supperPlan';
import { t, tWithVars } from '@/locales';
import { useUiStore } from '@/store/uiStore';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { CloseVotingError } from '@/store/week/types';

export interface QuickFindSelection {
  id: string;
  name?: string | null;
  image?: string | null;
  mealTypes?: readonly string[] | null;
}

interface UsePlannerSlotActionsParams {
  currentWeekOffset: number;
  referenceWeekStartDate: string | undefined;
  schedule: UILocalScheduleDay[];
  pivotDayIndex: number | null;
  quickFindDayIndex: number | null;
  openReplaceRecovery: (slot: RecoverySlot, recipe: AssignmentRecipe) => void;
  openAddOrReplace?: (
    slot: PlannerSlot,
    recipe: AssignmentRecipe,
    options: { primary: AddOrReplacePrimary; alreadyInMeal: boolean }
  ) => void;
  openCookedDefer: (slot: PlannerSlot) => void;
  closeOverlay: () => void;
  closeIfCurrent: (isCurrent: (overlay: PlannerOverlay) => boolean) => void;
  router: ReturnType<typeof useRouter>;
}

export function usePlannerSlotActions({
  currentWeekOffset,
  referenceWeekStartDate,
  schedule,
  pivotDayIndex,
  quickFindDayIndex,
  openReplaceRecovery,
  openAddOrReplace,
  openCookedDefer,
  closeOverlay,
  closeIfCurrent,
  router,
}: UsePlannerSlotActionsParams) {
  const { locale } = useLocale();
  const [showSuccess, setShowSuccess] = useState(false);
  const isClosingVotingRef = useRef(false);

  const handleCloseVoting = async () => {
    if (isClosingVotingRef.current) return;
    isClosingVotingRef.current = true;
    try {
      await useWeekStore.getState().closeVoting();
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 3000);
    } catch (error: unknown) {
      let message = t(
        'planner.closeVotingFailed',
        'Couldn’t close voting. Voting is still open — try again.',
        locale
      );
      if (error instanceof CloseVotingError && error.totalCount > 0) {
        message = error.reconciled
          ? tWithVars(
              'planner.closeVotingPartial',
              '{{saved}} of {{total}} meals saved. Voting is still open — review your week before trying again.',
              { saved: error.savedCount, total: error.totalCount },
              locale
            )
          : t(
              'planner.closeVotingUnknown',
              'Couldn’t confirm which meals saved. Refresh before trying again.',
              locale
            );
      }
      useUiStore.getState().addToast({
        type: 'error',
        message,
        persistent: true,
      });
    } finally {
      isClosingVotingRef.current = false;
    }
  };

  const closeNudgeDialog = useCallback(
    () => closeIfCurrent((current) => current.kind === 'nudge'),
    [closeIfCurrent]
  );

  const closeQuickFind = () => closeIfCurrent((current) => current.kind === 'quickFind');

  const handleQuickFindSelect = async (recipe: QuickFindSelection) => {
    const selectedDayIndex = quickFindDayIndex;
    if (selectedDayIndex === null) return;
    const selectedDay = schedule[selectedDayIndex];
    const nextRecipe = {
      id: recipe.id,
      name: recipe.name ?? null,
      image: recipe.image ?? '',
    };

    const selectedPlan = selectedDay ? (selectedDay.plan ?? emptyPlan()) : null;
    const selectedRecipe =
      selectedPlan?.kind === 'meal' ? (headlineDish(selectedPlan)?.recipe ?? null) : null;

    if (selectedDay && selectedRecipe?.id && selectedDay.date) {
      const today = useWeekStore.getState().calendar?.today;
      const recoverySlot: PlannerSlot = {
        weekOffset: currentWeekOffset,
        referenceWeekStartDate: useWeekStore.getState().calendar?.referenceWeekStartDate,
        dayIndex: selectedDayIndex,
        date: selectedDay.date,
        plan: selectedPlan ?? undefined,
        occurrenceId: selectedDay.occurrenceId ? String(selectedDay.occurrenceId) : null,
        recipe: selectedRecipe,
        status: selectedDay.status,
        isPast: Boolean(today && selectedDay.date < today),
        preparation: selectedDay.preparation ?? null,
        removalToken: selectedDay.removalToken,
      };
      if (mealIncludesRecipe(selectedPlan, nextRecipe.id) && openAddOrReplace) {
        openAddOrReplace(recoverySlot, nextRecipe, { primary: 'add', alreadyInMeal: true });
        return;
      }
      const decision = decideOccupiedMealPlanning({
        slot: recoverySlot,
        recipeId: nextRecipe.id,
        mealTypes: recipe.mealTypes ?? null,
        origin: 'plannerPick',
        today,
      });
      if (decision.kind === 'alreadyInMeal' && openAddOrReplace) {
        openAddOrReplace(recoverySlot, nextRecipe, { primary: 'add', alreadyInMeal: true });
        return;
      }
      if (decision.kind === 'choose' && openAddOrReplace) {
        openAddOrReplace(recoverySlot, nextRecipe, {
          primary: decision.primary,
          alreadyInMeal: false,
        });
        return;
      }
      openReplaceRecovery(recoverySlot, nextRecipe);
      return;
    }

    try {
      await useWeekStore.getState().assignRecipe(selectedDayIndex, {
        id: nextRecipe.id,
        name: nextRecipe.name,
        image: nextRecipe.image,
      });

      closeQuickFind();
    } catch {
      await useWeekStore.getState().init(currentWeekOffset, referenceWeekStartDate);
      useUiStore.getState().addToast({
        type: 'error',
        message: t(
          'planner.addRecipeFailedRefreshed',
          'That recipe could not be added. Your plan was refreshed; please try again.',
          locale
        ),
      });
    }
  };

  const handleSearchPath = () => {
    if (pivotDayIndex === null) return;
    router.push(
      `/recipes?addToDay=${pivotDayIndex}&weekOffset=${currentWeekOffset}&referenceWeekStartDate=${useWeekStore.getState().calendar?.referenceWeekStartDate ?? ''}`
    );
  };

  const handleAddDishForDay = (dayIndex: number) => {
    router.push(
      `/recipes?addToDay=${dayIndex}&weekOffset=${currentWeekOffset}&referenceWeekStartDate=${useWeekStore.getState().calendar?.referenceWeekStartDate ?? ''}&intent=addDish`
    );
  };

  const handlePivotAddDish = () => {
    if (pivotDayIndex === null) return;
    handleAddDishForDay(pivotDayIndex);
  };

  const handleAskFamily = async () => {
    try {
      await useWeekStore.getState().openVoting();
      closeIfCurrent((current) => current.kind === 'pivot');
    } catch (error: unknown) {
      const status = (error as { responseStatusCode?: number } | null | undefined)
        ?.responseStatusCode;
      useUiStore.getState().addToast({
        type: 'error',
        message:
          status === 409
            ? t(
                'planner.votingAlreadyOpenOtherWeek',
                'Another week is already open for voting. Close it first to ask the family for this week.',
                locale
              )
            : t(
                'planner.openVotingFailed',
                'Could not open voting right now. Please try again.',
                locale
              ),
      });
    }
  };

  const handleRemoveRecipe = async () => {
    if (pivotDayIndex === null) return;
    const date = schedule[pivotDayIndex]?.date;
    if (!date) return;
    closeOverlay();
    useWeekStore.getState().removeRecipe(pivotDayIndex, date);
  };

  const executePlanLater = async (slot: PlannerSlot, cookedDisposition?: 'reset' | 'preserve') => {
    let result;
    try {
      result = await deferToFollowingWeek(
        slot,
        undefined,
        cookedDisposition ? { cookedDisposition } : undefined,
        locale
      );
    } catch (error) {
      const status = (error as { responseStatusCode?: number })?.responseStatusCode;
      useUiStore.getState().addToast({
        type: 'error',
        message:
          status === 404 || status === 409
            ? t(
                'planner.moveMealChangedRefreshed',
                'That meal changed. Your plan was refreshed; review it before trying again.',
                locale
              )
            : t(
                'planner.moveMealFailed',
                'Could not move that meal right now. Review your plan before trying again.',
                locale
              ),
      });
      await Promise.allSettled([
        useWeekStore.getState().init(slot.weekOffset, referenceWeekStartDate),
      ]);
      return;
    }

    let viewRefreshFailed = false;
    try {
      await useWeekStore.getState().init(slot.weekOffset, referenceWeekStartDate);
      if (slot.weekOffset !== 0 && slot.date === useWeekStore.getState().calendar?.today) {
        await useWeekStore.getState().syncToday();
      }
    } catch {
      viewRefreshFailed = true;
    }

    if (result.data.refreshComplete !== false) {
      if (viewRefreshFailed) {
        useUiStore.getState().addToast({
          type: 'warning',
          message: t(
            'planner.moveMealPartialRefresh',
            'Meal moved. Some updates could not refresh. Refresh your plan to check it.',
            locale
          ),
        });
      } else if (result.data.message) {
        useUiStore.getState().addToast(result.data.message);
      }
    }
  };

  const handlePlanLater = async (dayIndex: number) => {
    const day = schedule[dayIndex];
    const plan = day ? (day.plan ?? emptyPlan()) : null;
    const recipe = plan?.kind === 'meal' ? (headlineDish(plan)?.recipe ?? null) : null;
    if (!recipe?.id || !day?.date || !plan) return;

    closeOverlay();

    const slot: PlannerSlot = {
      weekOffset: currentWeekOffset,
      referenceWeekStartDate: useWeekStore.getState().calendar?.referenceWeekStartDate,
      dayIndex,
      date: day.date,
      plan,
      occurrenceId: day.occurrenceId ? String(day.occurrenceId) : null,
      recipe,
      status: day.status,
      preparation: day.preparation ?? null,
      removalToken: day.removalToken,
    };

    const hasPreparedDish =
      plan.kind === 'meal' && plan.dishes.some((dish) => dish.preparation != null);
    if (day.status === 2 || hasPreparedDish) {
      openCookedDefer(slot);
      return;
    }

    await executePlanLater(slot);
  };

  return {
    showSuccess,
    handleCloseVoting,
    closeNudgeDialog,
    closeQuickFind,
    handleQuickFindSelect,
    handleSearchPath,
    handleAddDishForDay,
    handlePivotAddDish,
    handleAskFamily,
    handleRemoveRecipe,
    executePlanLater,
    handlePlanLater,
  };
}
