'use client';

import type { useRouter } from 'next/navigation';
import { useLocale } from '@/components/common/LocaleProvider';
import { buildHostingPlannerReturnUrl } from '@/app/(app)/recipes/experience/recipesSearchHelpers';
import { addHostingCandidate, newHostingMutationId } from '@/lib/api/hosting';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { formatShortSupperPlanDate } from '@/lib/planner/nonCooking';
import type { DetailSource, PlannerOverlay, RecoverySlot } from '@/lib/planner/plannerOverlay';
import { rememberPlanningResult } from '@/lib/planner/planningResult';
import {
  assignRecipeToEmptySlot,
  type AssignmentRecipe,
  type PlannerSlot,
} from '@/lib/planner/slotAssignment';
import { getRecipe } from '@/lib/api/recipes';
import {
  decideOccupiedMealPlanning,
  mealIncludesRecipe,
  type AddOrReplacePrimary,
} from '@/components/recipes/addOrReplace';
import { headlineDish, resolveDayPlan, emptyPlan } from '@/lib/planner/supperPlan';
import { useReplacementRecovery } from '@/lib/planner/useReplacementRecovery';
import { t, tWithVars } from '@/locales';
import { useUiStore } from '@/store/uiStore';
import { useWeekStore } from '@/store/weekStore';

interface UsePlannerReplacementActionsParams {
  pendingRecovery: { slot: RecoverySlot; recipe: AssignmentRecipe } | null;
  referenceWeekStartDate: string | undefined;
  clearConsumedReviewTarget: () => void;
  openDetail: (recipeId: string, source: DetailSource | null) => void;
  openChooseDay: (recipe: AssignmentRecipe, reference: string, weekOffset: number) => void;
  openNonCookingReplacement: (slot: PlannerSlot, recipe: AssignmentRecipe) => void;
  openReplaceRecovery: (slot: RecoverySlot, recipe: AssignmentRecipe) => void;
  openAddOrReplace?: (
    slot: PlannerSlot,
    recipe: AssignmentRecipe,
    options: { primary: AddOrReplacePrimary; alreadyInMeal: boolean }
  ) => void;
  closeIfCurrent: (isCurrent: (overlay: PlannerOverlay) => boolean) => void;
  router: ReturnType<typeof useRouter>;
}

export function usePlannerReplacementActions({
  pendingRecovery,
  referenceWeekStartDate,
  clearConsumedReviewTarget,
  openDetail,
  openChooseDay,
  openNonCookingReplacement,
  openReplaceRecovery,
  openAddOrReplace,
  closeIfCurrent,
  router,
}: UsePlannerReplacementActionsParams) {
  const { locale } = useLocale();
  const recovery = useReplacementRecovery({
    slot: pendingRecovery?.slot,
    recipe: pendingRecovery?.recipe,
    onClosed: (saved, reason) => {
      if (!saved && reason === 'dismiss' && pendingRecovery)
        openDetail(pendingRecovery.recipe.id, null);
      else closeIfCurrent((current) => current.kind === 'replaceRecovery');
    },
    onSaved: async () => {
      if (!pendingRecovery) return;
      const { slot } = pendingRecovery;
      await useWeekStore.getState().init(slot.weekOffset, slot.referenceWeekStartDate);
      router.push(
        `/planner?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
      );
    },
    onReview: () => {
      if (!pendingRecovery) return;
      const { slot } = pendingRecovery;
      clearConsumedReviewTarget();
      router.push(
        `/planner?dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
      );
    },
    onChooseAnotherDay: () => {
      if (!pendingRecovery) return;
      const reference =
        pendingRecovery.slot.referenceWeekStartDate ??
        useWeekStore.getState().calendar?.referenceWeekStartDate ??
        referenceWeekStartDate;
      if (!reference) return;
      openChooseDay(pendingRecovery.recipe, reference, pendingRecovery.slot.weekOffset);
    },
    observed: (day) => {
      const slot = pendingRecovery?.slot;
      if (!slot) return;
      useWeekStore.getState().applySlotUpdate({
        date: slot.date,
        plan: resolveDayPlan(day),
        status: day.status ?? 0,
        occurrenceId: day.occurrenceId ? String(day.occurrenceId) : null,
      });
    },
  });

  const handleChooseDaySelect = async (slot: PlannerSlot, retainedRecipe: AssignmentRecipe) => {
    const slotPlan = slot.plan ?? emptyPlan();
    if (slotPlan.kind === 'hosting' && slotPlan.status === 'open') {
      if (!slot.isPast) {
        try {
          await addHostingCandidate(slotPlan.occasionId, retainedRecipe.id, newHostingMutationId());
          await syncHostingWeek([slot.date], slotPlan.occasionId);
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
      closeIfCurrent((current) => current.kind === 'chooseDay');
      router.push(
        buildHostingPlannerReturnUrl({
          occasionId: slotPlan.occasionId,
          returnTo: 'overview',
          weekOffset: String(slot.weekOffset),
          referenceWeekStartDate:
            slot.referenceWeekStartDate ??
            useWeekStore.getState().calendar?.referenceWeekStartDate ??
            referenceWeekStartDate,
        })
      );
      return;
    }
    const isChosenHosting =
      slotPlan.kind === 'hosting' &&
      slotPlan.status === 'chosen' &&
      (slotPlan.dishes?.length ?? 0) > 0;
    const slotRecipe =
      slotPlan.kind === 'meal' || isChosenHosting ? (headlineDish(slotPlan)?.recipe ?? null) : null;
    if (slot.status === 2 || slot.status === 4) {
      useUiStore.getState().addToast({
        type: 'error',
        message:
          slot.status === 2
            ? slot.preparation?.preparedOn
              ? tWithVars(
                  'recipes.alreadyCookedOn',
                  'Prepared on {{date}}',
                  {
                    date: formatShortSupperPlanDate(slot.preparation.preparedOn.toString(), locale),
                  },
                  locale
                )
              : tWithVars(
                  'recipes.preparedForDate',
                  'Prepared for {{date}}',
                  {
                    date: formatShortSupperPlanDate(slot.date, locale),
                  },
                  locale
                )
            : tWithVars(
                'recipes.votingOpenOn',
                'Your household is still voting on {{date}}.',
                {
                  date: formatShortSupperPlanDate(slot.date, locale),
                },
                locale
              ),
      });
      closeIfCurrent((current) => current.kind === 'chooseDay');
      return;
    }
    if (slotPlan.kind === 'notCooking' || slotPlan.kind === 'mystery') {
      openNonCookingReplacement(slot, retainedRecipe);
      return;
    }
    if (mealIncludesRecipe(slotPlan, retainedRecipe.id)) {
      if (openAddOrReplace) {
        openAddOrReplace({ ...slot, plan: slotPlan }, retainedRecipe, {
          primary: 'add',
          alreadyInMeal: true,
        });
        return;
      }
      closeIfCurrent((current) => current.kind === 'chooseDay');
      router.push(
        `/planner?dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
      );
      return;
    }
    if (slotRecipe) {
      const recoverySlot: PlannerSlot = {
        weekOffset: slot.weekOffset,
        referenceWeekStartDate: slot.referenceWeekStartDate,
        dayIndex: slot.dayIndex,
        date: slot.date,
        plan: slotPlan,
        occurrenceId: slot.occurrenceId ?? null,
        recipe: slotRecipe,
        status: slot.status,
        isPast: slot.isPast,
        preparation: slot.preparation,
        removalToken: slot.removalToken,
      };
      const mealTypes = (await getRecipe(retainedRecipe.id).catch(() => null))?.mealTypes ?? null;
      const decision = decideOccupiedMealPlanning({
        slot: recoverySlot,
        recipeId: retainedRecipe.id,
        mealTypes,
        origin: 'dayChoice',
        today: useWeekStore.getState().calendar?.today,
      });
      if (decision.kind === 'choose' && openAddOrReplace) {
        openAddOrReplace(recoverySlot, retainedRecipe, {
          primary: decision.primary,
          alreadyInMeal: false,
        });
        return;
      }
      if (slotPlan.kind === 'hosting') {
        closeIfCurrent((current) => current.kind === 'chooseDay');
        router.push(
          `/planner?dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
        );
        return;
      }
      openReplaceRecovery(recoverySlot, retainedRecipe);
      return;
    }
    if (
      (slot.status !== 0 && slot.status !== 1 && slot.status !== undefined) ||
      slot.removalToken
    ) {
      useUiStore.getState().addToast({
        type: 'error',
        message: t(
          'recipes.planChanged',
          'Your plan changed. Review the selected day in Planner.',
          locale
        ),
      });
      closeIfCurrent((current) => current.kind === 'chooseDay');
      return;
    }
    try {
      await assignRecipeToEmptySlot(
        slot.weekOffset,
        slot.dayIndex,
        retainedRecipe,
        slot.referenceWeekStartDate
      );
      if (slot.referenceWeekStartDate) {
        rememberPlanningResult({
          weekOffset: slot.weekOffset,
          dayIndex: slot.dayIndex,
          date: slot.date,
          referenceWeekStartDate: slot.referenceWeekStartDate,
          recipeId: retainedRecipe.id,
          recipeName: retainedRecipe.name ?? '',
        });
      }
      await useWeekStore.getState().init(slot.weekOffset, slot.referenceWeekStartDate);
      closeIfCurrent((current) => current.kind === 'chooseDay');
      router.push(
        `/planner?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
      );
    } catch {
      await useWeekStore
        .getState()
        .init(slot.weekOffset, slot.referenceWeekStartDate)
        .catch(() => {});
      useUiStore.getState().addToast({
        type: 'error',
        message: t(
          'recipes.planChanged',
          'Your plan changed. Review the selected day in Planner.',
          locale
        ),
      });
      closeIfCurrent((current) => current.kind === 'chooseDay');
    }
  };

  return {
    recovery,
    handleChooseDaySelect,
  };
}
