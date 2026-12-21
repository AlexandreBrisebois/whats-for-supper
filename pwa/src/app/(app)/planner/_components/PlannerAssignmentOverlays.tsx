'use client';

import { AnimatePresence } from 'framer-motion';
import type { useRouter } from 'next/navigation';
import { SkipRecoveryDialog } from '@/components/home/SkipRecoveryDialog';
import { CookedDeferConfirmSheet } from '@/components/planner/CookedDeferConfirmSheet';
import { NonCookingDaySheet } from '@/components/planner/NonCookingDaySheet';
import { AddOrReplaceSheet } from '@/components/recipes/AddOrReplaceSheet';
import { formatMealDishLine } from '@/components/recipes/addOrReplace';
import { NonCookingReplacementConfirmation } from '@/components/recipes/NonCookingReplacementConfirmation';
import { PlanningDayChooser } from '@/components/recipes/PlanningDayChooser';
import {
  getSchedule,
  removeRecipeFromDay,
  saveNonCookingDay,
  upsertSupperDish,
} from '@/lib/api/planner';
import {
  isNonCookingTarget,
  type PlannerOverlay,
  type RecoverySlot,
} from '@/lib/planner/plannerOverlay';
import { rememberPlanningResult } from '@/lib/planner/planningResult';
import type { AssignmentRecipe, PlannerSlot } from '@/lib/planner/slotAssignment';
import { headlineDish, emptyPlan } from '@/lib/planner/supperPlan';
import type { useReplacementRecovery } from '@/lib/planner/useReplacementRecovery';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import { useWeekStore } from '@/store/weekStore';

interface PlannerAssignmentOverlaysProps {
  overlay: PlannerOverlay;
  router: ReturnType<typeof useRouter>;
  openPivot?: (dayIndex: number) => void;
  backToPivot: () => void;
  setCookedDeferSubmitting: (submitting: boolean) => void;
  openReplaceRecovery?: (slot: RecoverySlot, recipe: AssignmentRecipe) => void;
  setAddOrReplaceStatus?: (status: { submitting?: boolean; error?: string | null }) => void;
  closeOverlay: () => void;
  closeIfCurrent: (isCurrent: (overlay: PlannerOverlay) => boolean) => void;
  onExecutePlanLater: (
    slot: PlannerSlot,
    cookedDisposition?: 'reset' | 'preserve'
  ) => Promise<void>;
  onChooseDaySelect: (slot: PlannerSlot, retainedRecipe: AssignmentRecipe) => Promise<void>;
  recovery: ReturnType<typeof useReplacementRecovery>;
}

export function PlannerAssignmentOverlays({
  overlay,
  router,
  openPivot,
  backToPivot,
  setCookedDeferSubmitting,
  openReplaceRecovery,
  setAddOrReplaceStatus,
  closeOverlay,
  closeIfCurrent,
  onExecutePlanLater,
  onChooseDaySelect,
  recovery,
}: PlannerAssignmentOverlaysProps) {
  const { locale } = useLocale();
  const nonCookingTarget = overlay.kind === 'nonCooking' ? overlay.target : null;
  const pendingCookedDefer = overlay.kind === 'cookedDefer' ? overlay.slot : null;
  const cookedDeferSubmitting = overlay.kind === 'cookedDefer' && overlay.submitting;
  const pendingRecovery = overlay.kind === 'replaceRecovery' ? overlay : null;
  const chooseDayTarget = overlay.kind === 'chooseDay' ? overlay : null;
  const nonCookingReplacement = overlay.kind === 'nonCookingReplacement' ? overlay : null;
  const addOrReplace = overlay.kind === 'addOrReplace' ? overlay : null;

  return (
    <>
      {nonCookingTarget && (
        <NonCookingDaySheet
          key={`${nonCookingTarget.weekOffset}:${nonCookingTarget.date}`}
          date={nonCookingTarget.date}
          plan={nonCookingTarget.plan}
          onBack={nonCookingTarget.fromPivotDayIndex !== undefined ? backToPivot : undefined}
          onPlanRecipe={
            nonCookingTarget.existing && nonCookingTarget.dayIndex !== undefined && openPivot
              ? () => openPivot(nonCookingTarget.dayIndex!)
              : undefined
          }
          onClose={closeOverlay}
          onSave={async (plan) => {
            const target = nonCookingTarget;
            try {
              await saveNonCookingDay(target.date, plan);
            } catch (failure) {
              const refreshed = await getSchedule(
                target.weekOffset,
                target.referenceWeekStartDate
              ).catch(() => undefined);
              if (refreshed && useWeekStore.getState().weekOffset === target.weekOffset)
                useWeekStore.getState().applySnapshot(refreshed);
              throw failure;
            }
            const refreshed = await getSchedule(target.weekOffset, target.referenceWeekStartDate);
            if (refreshed && useWeekStore.getState().weekOffset === target.weekOffset)
              useWeekStore.getState().applySnapshot(refreshed);
            closeIfCurrent((current) => isNonCookingTarget(current, target));
          }}
          onClear={
            nonCookingTarget.existing
              ? async () => {
                  const target = nonCookingTarget;
                  await removeRecipeFromDay(target.date);
                  const refreshed = await getSchedule(
                    target.weekOffset,
                    target.referenceWeekStartDate
                  );
                  if (refreshed && useWeekStore.getState().weekOffset === target.weekOffset)
                    useWeekStore.getState().applySnapshot(refreshed);
                  closeIfCurrent((current) => isNonCookingTarget(current, target));
                }
              : undefined
          }
        />
      )}

      <CookedDeferConfirmSheet
        isOpen={pendingCookedDefer !== null}
        date={pendingCookedDefer?.date}
        recipeName={
          pendingCookedDefer
            ? (headlineDish(pendingCookedDefer.plan ?? emptyPlan())?.recipe?.name ?? null)
            : null
        }
        dishCount={(() => {
          if (!pendingCookedDefer) return undefined;
          const deferPlan = pendingCookedDefer.plan ?? emptyPlan();
          return deferPlan.kind === 'meal' ? deferPlan.dishes.length : undefined;
        })()}
        partlyPrepared={(() => {
          if (!pendingCookedDefer || pendingCookedDefer.status === 2) return false;
          const deferPlan = pendingCookedDefer.plan ?? emptyPlan();
          return (
            deferPlan.kind === 'meal' && deferPlan.dishes.some((dish) => dish.preparation != null)
          );
        })()}
        pending={cookedDeferSubmitting}
        onClose={closeOverlay}
        onSelect={async (disposition) => {
          if (!pendingCookedDefer || cookedDeferSubmitting) return;
          const slot = pendingCookedDefer;
          setCookedDeferSubmitting(true);
          try {
            await onExecutePlanLater(slot, disposition);
          } finally {
            setCookedDeferSubmitting(false);
            closeIfCurrent((current) => current.kind === 'cookedDefer' && current.slot === slot);
          }
        }}
      />

      {chooseDayTarget && (
        <PlanningDayChooser
          reference={chooseDayTarget.reference}
          weekOffset={chooseDayTarget.weekOffset}
          selectedRecipeId={chooseDayTarget.recipe.id}
          onClose={() => closeIfCurrent((current) => current.kind === 'chooseDay')}
          onSelect={(slot) => void onChooseDaySelect(slot, chooseDayTarget.recipe)}
        />
      )}

      {nonCookingReplacement && (
        <NonCookingReplacementConfirmation
          slot={nonCookingReplacement.slot}
          recipe={nonCookingReplacement.recipe}
          onClose={() => closeIfCurrent((current) => current.kind === 'nonCookingReplacement')}
          onSaved={async () => {
            const { slot } = nonCookingReplacement;
            await useWeekStore.getState().init(slot.weekOffset, slot.referenceWeekStartDate);
            router.push(
              `/planner?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
            );
          }}
          onReview={() => {
            const { slot } = nonCookingReplacement;
            closeIfCurrent((current) => current.kind === 'nonCookingReplacement');
            router.push(
              `/planner?dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
            );
          }}
        />
      )}

      {addOrReplace && (
        <AddOrReplaceSheet
          date={addOrReplace.slot.date}
          recipeName={addOrReplace.recipe.name ?? ''}
          recipeImage={addOrReplace.recipe.image}
          mealSummary={formatMealDishLine(addOrReplace.slot.plan)}
          mealImage={headlineDish(addOrReplace.slot.plan)?.recipe.image}
          primary={addOrReplace.primary}
          canReplace={addOrReplace.slot.plan?.kind !== 'hosting'}
          alreadyInMeal={addOrReplace.alreadyInMeal}
          submitting={addOrReplace.submitting}
          error={addOrReplace.error}
          onAdd={async () => {
            if (addOrReplace.alreadyInMeal || addOrReplace.submitting) return;
            const { slot, recipe } = addOrReplace;
            if (!slot.occurrenceId) {
              setAddOrReplaceStatus?.({
                error: t(
                  'recipes.addDishFailed',
                  'Could not add this dish. Review the selected day in Planner.',
                  locale
                ),
              });
              return;
            }
            setAddOrReplaceStatus?.({ submitting: true, error: null });
            try {
              await upsertSupperDish(slot.date, recipe.id, { occurrenceId: slot.occurrenceId });
              if (slot.referenceWeekStartDate) {
                rememberPlanningResult({
                  weekOffset: slot.weekOffset,
                  dayIndex: slot.dayIndex,
                  date: slot.date,
                  referenceWeekStartDate: slot.referenceWeekStartDate,
                  recipeId: recipe.id,
                  recipeName: recipe.name ?? '',
                });
              }
              await useWeekStore.getState().init(slot.weekOffset, slot.referenceWeekStartDate);
              closeIfCurrent((current) => current.kind === 'addOrReplace');
            } catch {
              setAddOrReplaceStatus?.({
                submitting: false,
                error: t(
                  'recipes.addDishFailed',
                  'Could not add this dish. Review the selected day in Planner.',
                  locale
                ),
              });
            }
          }}
          onReplace={() => {
            if (addOrReplace.alreadyInMeal || addOrReplace.submitting) return;
            openReplaceRecovery?.(addOrReplace.slot, addOrReplace.recipe);
          }}
          onOpenDay={() => {
            const { slot } = addOrReplace;
            closeIfCurrent((current) => current.kind === 'addOrReplace');
            router.push(
              `/planner?dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
            );
          }}
          onClose={() => closeIfCurrent((current) => current.kind === 'addOrReplace')}
        />
      )}

      <AnimatePresence>
        {pendingRecovery && (
          <SkipRecoveryDialog
            pending={recovery.pending}
            isOpen={true}
            step={2}
            canGoBack={false}
            source={pendingRecovery.slot}
            replacement={recovery.feedback}
            confirmAbandon={recovery.confirmAbandon}
            onCancelAbandon={recovery.cancelAbandon}
            onAbandon={recovery.abandon}
            onRetryReplacement={recovery.retry}
            onReviewPlan={recovery.review}
            onChooseAnotherDay={recovery.chooseAnotherDay}
            onClose={recovery.close}
            onBack={recovery.close}
            onAction={recovery.act}
          />
        )}
      </AnimatePresence>
    </>
  );
}
