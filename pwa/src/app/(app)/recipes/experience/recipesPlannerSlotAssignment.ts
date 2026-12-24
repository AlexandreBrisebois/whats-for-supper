import type React from 'react';
import type { useRouter } from 'next/navigation';
import { addHostingCandidate, newHostingMutationId } from '@/lib/api/hosting';
import type { Recipe } from '@/lib/api/recipes';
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
  mealIncludesRecipe,
  type AddOrReplacePrimary,
} from '@/components/recipes/addOrReplace';
import { resolveDayPlan } from '@/lib/planner/supperPlan';
import { t } from '@/locales';
import type { Locale } from '@/lib/i18n';
import { buildHostingPlannerReturnUrl } from './recipesSearchHelpers';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';

export interface NonCookingConfirmationState {
  key: string;
  slot: PlannerSlot;
  recipe: AssignmentRecipe;
}

export interface AddOrReplaceState {
  key: string;
  slot: PlannerSlot;
  recipe: AssignmentRecipe;
  primary: AddOrReplacePrimary;
  alreadyInMeal: boolean;
  submitting?: boolean;
  error?: string | null;
}

const toAssignmentRecipe = (recipe: Recipe): AssignmentRecipe => ({
  id: recipe.id,
  name: recipe.name ?? null,
  image: recipe.imageUrl ?? '',
});

interface ExecuteSelectForPlannerParams {
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  router: ReturnType<typeof useRouter>;
  reviewDetailTarget: (slot: PlannerSlot) => void;
  setNonCookingConfirmation: React.Dispatch<
    React.SetStateAction<NonCookingConfirmationState | null>
  >;
  setAddOrReplace: React.Dispatch<React.SetStateAction<AddOrReplaceState | null>>;
  setPendingRecovery: React.Dispatch<
    React.SetStateAction<{ slot: PlannerSlot; recipe: AssignmentRecipe } | null>
  >;
  locale?: Locale;
}

export async function executeSelectForPlanner(
  {
    planningTarget,
    router,
    reviewDetailTarget,
    setNonCookingConfirmation,
    setAddOrReplace,
    setPendingRecovery,
    locale,
  }: ExecuteSelectForPlannerParams,
  recipe: Recipe
) {
  const {
    hasPlanningTarget,
    addDishIntent,
    suppliedReference,
    chosenTarget,
    setDetailRecipeId,
    setTargetRead,
    readAutomaticCalendar,
    uncertainAssignment,
    setUncertainAssignment,
    detailTargetKey,
    isCurrentDetailContext,
    getTargetReadGeneration,
    bumpTargetReadGeneration,
    beginTargetSubmission,
    endTargetSubmission,
    automaticTarget,
    visibleTarget,
    targetReadError,
    targetChecking,
    targetReview,
    identicalTarget,
    refreshDetailTarget,
  } = planningTarget;

  const key = detailTargetKey;
  const active = () => isCurrentDetailContext(key);
  if (targetChecking)
    throw new Error(
      t(
        'recipes.checkPlanFailed',
        'Could not confirm this meal. Retry check before saving.',
        locale
      )
    );
  if (targetReadError) throw new Error(targetReadError);
  if (!visibleTarget)
    throw new Error(
      t(
        'recipes.checkPlanFailed',
        'Could not confirm this meal. Retry check before saving.',
        locale
      )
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
        t(
          'recipes.checkPlanFailed',
          'Could not confirm this meal. Retry check before saving.',
          locale
        )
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
        ? t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.', locale)
        : t('recipes.notSaved', 'This meal was not saved. Try saving again.', locale)
    );
  }
  if (targetReview || identicalTarget) {
    reviewDetailTarget(visibleTarget);
    return;
  }
  const captured = visibleTarget;
  const generation = getTargetReadGeneration();
  beginTargetSubmission();
  try {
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
          'Could not confirm this meal. Retry check before saving.',
          locale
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
        t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.', locale)
      );
    if (slotPlan.kind === 'hosting' && slotPlan.status === 'open') {
      if (!slot.isPast) {
        try {
          await addHostingCandidate(slotPlan.occasionId, recipe.id, newHostingMutationId());
        } catch {
          throw new Error(
            t('hostingHost.addCandidateFailed', 'Could not add this dish. Try again.', locale)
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
              'Could not add this dish. Review the selected day in Planner.',
              locale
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
        t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.', locale)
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
            'The save could not be confirmed. Activate again to check the selected day before another save.',
            locale
          )
        );
      }
      throw new Error(
        t('recipes.planChanged', 'Your plan changed. Review the selected day in Planner.', locale)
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
  } finally {
    endTargetSubmission();
  }
}
