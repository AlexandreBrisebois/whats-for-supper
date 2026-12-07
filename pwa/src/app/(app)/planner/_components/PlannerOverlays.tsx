'use client';

import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import type { useRouter } from 'next/navigation';
import { FamilyNudgeDialog } from '@/components/discovery/FamilyNudgeDialog';
import { PlanningPivotSheet } from '@/components/planner/PlanningPivotSheet';
import { QuickFindModal } from '@/components/planner/QuickFindModal';
import { displayHostingTitle } from '@/lib/api/hosting';
import type {
  HostingOverlayState,
  NonCookingTarget,
  PlannerOverlay,
  RecoverySlot,
} from '@/lib/planner/plannerOverlay';
import type { AssignmentRecipe, PlannerSlot } from '@/lib/planner/slotAssignment';
import { headlineDish, planToLegacyNonCooking, resolveDayPlan } from '@/lib/planner/supperPlan';
import type { useReplacementRecovery } from '@/lib/planner/useReplacementRecovery';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { PlannerAssignmentOverlays } from './PlannerAssignmentOverlays';
import { PlannerDetailSheetOverlay } from './PlannerDetailSheetOverlay';
import { PlannerHostingOverlays } from './PlannerHostingOverlays';
import type { QuickFindSelection } from './usePlannerSlotActions';

interface PlannerOverlaysProps {
  overlay: PlannerOverlay;
  currentWeekOffset: number;
  referenceWeekStartDate: string | undefined;
  schedule: UILocalScheduleDay[];
  calendarVersion: number;
  router: ReturnType<typeof useRouter>;
  openQuickFind: (dayIndex: number) => void;
  openNonCooking: (target: NonCookingTarget) => void;
  backToPivot: () => void;
  setCookedDeferSubmitting: (submitting: boolean) => void;
  openChooseDay: (recipe: AssignmentRecipe, reference: string, weekOffset: number) => void;
  openReplaceRecovery?: (slot: RecoverySlot, recipe: AssignmentRecipe) => void;
  setAddOrReplaceStatus?: (status: { submitting?: boolean; error?: string | null }) => void;
  closeOverlay: () => void;
  closeIfCurrent: (isCurrent: (overlay: PlannerOverlay) => boolean) => void;
  closeNudgeDialog: () => void;
  closeQuickFind: () => void;
  onQuickFindSelect: (recipe: QuickFindSelection) => Promise<void>;
  onSearchLibrary: () => void;
  onAddDish?: () => void;
  onRemoveRecipe: () => Promise<void>;
  onPlanLater: (dayIndex: number) => Promise<void>;
  onExecutePlanLater: (
    slot: PlannerSlot,
    cookedDisposition?: 'reset' | 'preserve'
  ) => Promise<void>;
  onChooseDaySelect: (slot: PlannerSlot, retainedRecipe: AssignmentRecipe) => Promise<void>;
  recovery: ReturnType<typeof useReplacementRecovery>;
}

export function PlannerOverlays({
  overlay,
  currentWeekOffset,
  referenceWeekStartDate,
  schedule,
  calendarVersion,
  router,
  openQuickFind,
  openNonCooking,
  backToPivot,
  setCookedDeferSubmitting,
  openChooseDay,
  openReplaceRecovery,
  setAddOrReplaceStatus,
  closeOverlay,
  closeIfCurrent,
  closeNudgeDialog,
  closeQuickFind,
  onQuickFindSelect,
  onSearchLibrary,
  onAddDish,
  onRemoveRecipe,
  onPlanLater,
  onExecutePlanLater,
  onChooseDaySelect,
  recovery,
}: PlannerOverlaysProps) {
  const [hostingOverlay, setHostingOverlay] = useState<HostingOverlayState>({ kind: 'none' });

  const pivot = overlay.kind === 'pivot' ? overlay : null;
  const quickFindDayIndex = overlay.kind === 'quickFind' ? overlay.dayIndex : null;
  const showNudgeDialog = overlay.kind === 'nudge';
  const openDetailRecipeId = overlay.kind === 'detail' ? overlay.recipeId : null;
  const detailSource = overlay.kind === 'detail' ? overlay.source : null;
  const pivotDay = pivot !== null ? schedule[pivot.dayIndex] : undefined;
  const pivotPlan = pivotDay ? (pivotDay.plan ?? resolveDayPlan(pivotDay)) : null;
  const pivotRecipe = pivotPlan?.kind === 'meal' ? (headlineDish(pivotPlan)?.recipe ?? null) : null;
  const pivotIsNonCooking = pivotPlan?.kind === 'notCooking' || pivotPlan?.kind === 'mystery';
  const pivotIsHosting = pivotPlan?.kind === 'hosting';
  const calendarToday = useWeekStore.getState().calendar?.today ?? null;
  const pivotIsPast =
    currentWeekOffset < 0 ||
    Boolean(calendarToday && pivotDay?.date && pivotDay.date < calendarToday);
  const pivotHosting =
    pivot !== null && !pivotIsPast && pivotPlan?.kind === 'hosting'
      ? {
          title: displayHostingTitle(pivotPlan.title),
          status: pivotPlan.status,
          headlineDishName: headlineDish(pivotPlan)?.recipe?.name ?? null,
          dishCount: pivotPlan.dishes?.length,
          onManage: () => {
            const occasionId = pivotPlan.occasionId;
            closeOverlay();
            setHostingOverlay({ kind: 'overview', occasionId });
          },
          onAddDish:
            pivotPlan.status === 'chosen'
              ? () => {
                  const targetDayIndex = pivot.dayIndex;
                  closeOverlay();
                  if (onAddDish) {
                    onAddDish();
                  } else {
                    const ref =
                      referenceWeekStartDate ??
                      useWeekStore.getState().calendar?.referenceWeekStartDate ??
                      '';
                    router.push(
                      `/recipes?addToDay=${targetDayIndex}&weekOffset=${currentWeekOffset}&referenceWeekStartDate=${ref}&intent=addDish`
                    );
                  }
                }
              : undefined,
          onChangeDish:
            pivotPlan.status === 'chosen'
              ? () => {
                  const occasionId = pivotPlan.occasionId;
                  const occasionTitle = displayHostingTitle(pivotPlan.title);
                  const currentRecipeId = headlineDish(pivotPlan)?.recipe?.id ?? null;
                  closeOverlay();
                  setHostingOverlay({
                    kind: 'changeDish',
                    occasionId,
                    occasionTitle,
                    currentRecipeId,
                    returnToOverview: false,
                  });
                }
              : undefined,
          onFindNewDate: pivotDay?.date
            ? () => {
                const occasionId = pivotPlan.occasionId;
                const occasionTitle = displayHostingTitle(pivotPlan.title);
                const currentDate = pivotDay.date!;
                closeOverlay();
                setHostingOverlay({
                  kind: 'findDate',
                  occasionId,
                  occasionTitle,
                  currentDate,
                  returnToOverview: false,
                });
              }
            : undefined,
          onCancelHosting: () => {
            const occasionId = pivotPlan.occasionId;
            const title = displayHostingTitle(pivotPlan.title);
            const status = pivotPlan.status;
            const head = headlineDish(pivotPlan)?.recipe;
            const supperDate = pivotDay?.date ? String(pivotDay.date) : null;
            const headcount = pivotPlan.headcount;
            const dishes = pivotPlan.dishes;
            closeOverlay();
            setHostingOverlay({
              kind: 'cancel',
              occasionId,
              title,
              status,
              supperDate,
              headcount,
              dishes,
              chosenRecipe: head
                ? { id: String(head.id), name: head.name ?? '', image: head.image ?? null }
                : null,
            });
          },
        }
      : null;
  const pivotHasPreparedDish =
    pivotPlan?.kind === 'meal' && pivotPlan.dishes.some((dish) => dish.preparation != null);
  const pivotCanHost =
    pivot !== null &&
    !pivotIsPast &&
    !pivotIsHosting &&
    !pivotDay?._isPending &&
    Boolean(pivotDay?.date) &&
    pivotDay?.status !== 2 &&
    pivotDay?.status !== 4 &&
    !pivotHasPreparedDish;

  return (
    <>
      <PlanningPivotSheet
        date={pivotDay?.date ?? undefined}
        recipeName={pivotRecipe?.name ?? null}
        dishCount={pivotPlan?.kind === 'meal' ? pivotPlan.dishes.length : undefined}
        isNonCooking={pivotIsNonCooking}
        onHosting={
          pivotCanHost
            ? () => {
                const targetDate = pivotDay?.date ?? null;
                const resolvedRef =
                  referenceWeekStartDate ??
                  useWeekStore.getState().calendar?.referenceWeekStartDate;
                const displacedSlot: PlannerSlot | null =
                  pivot !== null && pivotDay?.date && pivotPlan && pivotPlan.kind !== 'empty'
                    ? {
                        weekOffset: currentWeekOffset,
                        dayIndex: pivot.dayIndex,
                        date: pivotDay.date,
                        referenceWeekStartDate: resolvedRef,
                        plan: pivotPlan,
                        recipe: pivotRecipe,
                        status: pivotDay.status,
                        occurrenceId: pivotDay.occurrenceId ?? null,
                        removalToken: pivotDay.removalToken ?? null,
                      }
                    : null;
                closeOverlay();
                setHostingOverlay({
                  kind: 'setup',
                  supperDate: targetDate,
                  occasionId: null,
                  displacedSlot,
                });
              }
            : undefined
        }
        onNoCooking={
          pivot !== null &&
          currentWeekOffset >= 0 &&
          !pivotIsHosting &&
          (!pivotRecipe?.id || pivotDay?._isPending)
            ? () => {
                const pivotDayIndex = pivot.dayIndex;
                const day = schedule[pivotDayIndex];
                if (!day?.date) return;
                const dayPlan = day.plan ?? resolveDayPlan(day);
                openNonCooking({
                  date: day.date,
                  weekOffset: currentWeekOffset,
                  referenceWeekStartDate: useWeekStore.getState().calendar?.referenceWeekStartDate,
                  plan: planToLegacyNonCooking(dayPlan),
                  existing: dayPlan.kind === 'notCooking' || dayPlan.kind === 'mystery',
                  fromPivotDayIndex: pivotDayIndex,
                });
              }
            : undefined
        }
        isOpen={pivot !== null}
        onClose={closeOverlay}
        dayIndex={pivot?.dayIndex ?? 0}
        onQuickFind={() => {
          if (pivot === null) return;
          openQuickFind(pivot.dayIndex);
        }}
        onSearchLibrary={onSearchLibrary}
        onAddDish={
          pivot !== null && !pivotIsNonCooking && !pivotIsHosting && Boolean(pivotRecipe?.id)
            ? onAddDish
            : undefined
        }
        onRemoveRecipe={onRemoveRecipe}
        onPlanLater={
          pivot !== null && !pivotIsNonCooking && !pivotIsHosting
            ? () => void onPlanLater(pivot.dayIndex)
            : undefined
        }
        hasRecipe={!!(pivot !== null && (pivotRecipe?.id || pivotIsNonCooking))}
        hosting={pivotHosting}
      />

      <PlannerHostingOverlays
        hostingOverlay={hostingOverlay}
        setHostingOverlay={setHostingOverlay}
        currentWeekOffset={currentWeekOffset}
        referenceWeekStartDate={referenceWeekStartDate}
        router={router}
      />

      <PlannerAssignmentOverlays
        overlay={overlay}
        router={router}
        backToPivot={backToPivot}
        setCookedDeferSubmitting={setCookedDeferSubmitting}
        openReplaceRecovery={openReplaceRecovery}
        setAddOrReplaceStatus={setAddOrReplaceStatus}
        closeOverlay={closeOverlay}
        closeIfCurrent={closeIfCurrent}
        onExecutePlanLater={onExecutePlanLater}
        onChooseDaySelect={onChooseDaySelect}
        recovery={recovery}
      />

      <FamilyNudgeDialog open={showNudgeDialog} onClose={closeNudgeDialog} />

      <AnimatePresence>
        {quickFindDayIndex !== null && (
          <QuickFindModal
            referenceWeekStartDate={useWeekStore.getState().calendar?.referenceWeekStartDate}
            onClose={closeQuickFind}
            onSelect={onQuickFindSelect}
            weekOffset={currentWeekOffset}
            dayIndex={quickFindDayIndex}
          />
        )}
      </AnimatePresence>

      <PlannerDetailSheetOverlay
        openDetailRecipeId={openDetailRecipeId}
        detailSource={detailSource}
        schedule={schedule}
        calendarVersion={calendarVersion}
        referenceWeekStartDate={referenceWeekStartDate}
        closeIfCurrent={closeIfCurrent}
        openChooseDay={openChooseDay}
        router={router}
      />
    </>
  );
}
