'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { useSearchParams, type useRouter } from 'next/navigation';
import { FamilyNudgeDialog } from '@/components/discovery/FamilyNudgeDialog';
import { HostingCancelConfirmDialog } from '@/components/hosting/HostingCancelConfirmDialog';
import { HostingChangeDishSheet } from '@/components/hosting/HostingChangeDishSheet';
import { HostingFindDateSheet } from '@/components/hosting/HostingFindDateSheet';
import { HostingGuestInviteDialog } from '@/components/hosting/HostingGuestInviteDialog';
import { HostingOverviewSheet } from '@/components/hosting/HostingOverviewSheet';
import { HostingSetupSheet } from '@/components/hosting/HostingSetupSheet';
import { SkipRecoveryDialog } from '@/components/home/SkipRecoveryDialog';
import { CookedDeferConfirmSheet } from '@/components/planner/CookedDeferConfirmSheet';
import { NonCookingDaySheet } from '@/components/planner/NonCookingDaySheet';
import { PlanningPivotSheet } from '@/components/planner/PlanningPivotSheet';
import { QuickFindModal } from '@/components/planner/QuickFindModal';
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
  subscribeHostingFindDateRequest,
  subscribeHostingOverviewRequest,
  type HostingOverlayState,
  type NonCookingTarget,
  type PlannerOverlay,
  type RecoverySlot,
} from '@/lib/planner/plannerOverlay';
import { displayHostingTitle, type HostingOverviewDto } from '@/lib/api/hosting';
import { civilDate } from '@/lib/deployment-calendar';
import { rememberPlanningResult } from '@/lib/planner/planningResult';
import { t } from '@/locales';
import type { AssignmentRecipe, PlannerSlot } from '@/lib/planner/slotAssignment';
import { headlineDish, planToLegacyNonCooking, resolveDayPlan } from '@/lib/planner/supperPlan';
import type { useReplacementRecovery } from '@/lib/planner/useReplacementRecovery';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { PlannerDetailSheetOverlay } from './PlannerDetailSheetOverlay';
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
  const searchParams = useSearchParams();
  const [hostingOverlay, setHostingOverlay] = useState<HostingOverlayState>({ kind: 'none' });
  const [inviteContext, setInviteContext] = useState<{
    occasionId: string;
    occasionTitle: string;
    supperDate: unknown;
  } | null>(null);
  const consumedHostingReturnRef = useRef<string | null>(null);

  const returnHostingOccasion = searchParams?.get('hostingOccasion') ?? null;
  const returnHostingSheet = searchParams?.get('hostingSheet') ?? null;

  useEffect(() => {
    if (
      !returnHostingOccasion ||
      (returnHostingSheet !== 'setup' && returnHostingSheet !== 'overview')
    ) {
      return;
    }
    const key = `${returnHostingOccasion}:${returnHostingSheet}`;
    if (consumedHostingReturnRef.current === key) return;
    consumedHostingReturnRef.current = key;
    setHostingOverlay(
      returnHostingSheet === 'setup'
        ? { kind: 'setup', occasionId: returnHostingOccasion, supperDate: null }
        : { kind: 'overview', occasionId: returnHostingOccasion }
    );
    const cleaned = new URLSearchParams(searchParams?.toString() ?? '');
    cleaned.delete('hostingOccasion');
    cleaned.delete('hostingSheet');
    const query = cleaned.toString();
    router.replace(query ? `/planner?${query}` : '/planner');
  }, [returnHostingOccasion, returnHostingSheet, searchParams, router]);

  useEffect(() => {
    return subscribeHostingOverviewRequest((occasionId) => {
      setHostingOverlay({ kind: 'overview', occasionId });
    });
  }, []);

  useEffect(() => {
    return subscribeHostingFindDateRequest((request) => {
      setHostingOverlay({
        kind: 'findDate',
        occasionId: request.occasionId,
        occasionTitle: request.occasionTitle,
        currentDate: request.currentDate,
        initialTargetDate: request.targetDate ?? null,
        returnToOverview: false,
      });
    });
  }, []);

  const pivot = overlay.kind === 'pivot' ? overlay : null;
  const quickFindDayIndex = overlay.kind === 'quickFind' ? overlay.dayIndex : null;
  const nonCookingTarget = overlay.kind === 'nonCooking' ? overlay.target : null;
  const pendingCookedDefer = overlay.kind === 'cookedDefer' ? overlay.slot : null;
  const cookedDeferSubmitting = overlay.kind === 'cookedDefer' && overlay.submitting;
  const showNudgeDialog = overlay.kind === 'nudge';
  const openDetailRecipeId = overlay.kind === 'detail' ? overlay.recipeId : null;
  const detailSource = overlay.kind === 'detail' ? overlay.source : null;
  const pendingRecovery = overlay.kind === 'replaceRecovery' ? overlay : null;
  const chooseDayTarget = overlay.kind === 'chooseDay' ? overlay : null;
  const nonCookingReplacement = overlay.kind === 'nonCookingReplacement' ? overlay : null;
  const addOrReplace = overlay.kind === 'addOrReplace' ? overlay : null;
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
      {nonCookingTarget && (
        <NonCookingDaySheet
          key={`${nonCookingTarget.weekOffset}:${nonCookingTarget.date}`}
          date={nonCookingTarget.date}
          plan={nonCookingTarget.plan}
          onBack={nonCookingTarget.fromPivotDayIndex !== undefined ? backToPivot : undefined}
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

      {hostingOverlay.kind === 'setup' && (
        <HostingSetupSheet
          isOpen
          occasionId={hostingOverlay.occasionId}
          supperDate={hostingOverlay.supperDate}
          displacedSlot={hostingOverlay.displacedSlot ?? null}
          weekOffset={currentWeekOffset}
          referenceWeekStartDate={
            referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate
          }
          onClose={() => setHostingOverlay({ kind: 'none' })}
          onSaved={(saved) =>
            setHostingOverlay({
              kind: 'overview',
              occasionId: String(saved.id),
              initialOverview: saved,
            })
          }
        />
      )}

      {hostingOverlay.kind === 'overview' && (
        <>
          <HostingOverviewSheet
            isOpen
            occasionId={hostingOverlay.occasionId}
            initialOverview={hostingOverlay.initialOverview}
            weekOffset={currentWeekOffset}
            referenceWeekStartDate={
              referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate
            }
            onClose={() => setHostingOverlay({ kind: 'none' })}
            onEdit={(overview) =>
              setHostingOverlay({
                kind: 'setup',
                occasionId: String(overview.id),
                supperDate: overview.supperDate ? String(overview.supperDate) : null,
              })
            }
            onChangeDish={(overview) =>
              setHostingOverlay({
                kind: 'changeDish',
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                currentRecipeId: overview.chosenRecipeId ? String(overview.chosenRecipeId) : null,
                returnToOverview: true,
              })
            }
            onFindNewDate={(overview) =>
              setHostingOverlay({
                kind: 'findDate',
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                currentDate: civilDate(overview.supperDate) ?? '',
                returnToOverview: true,
              })
            }
            onCancelled={() => setHostingOverlay({ kind: 'none' })}
            onInvite={(participant, overview) => {
              setInviteContext({
                occasionId: String(overview.id),
                occasionTitle: displayHostingTitle(overview.title),
                supperDate: overview.supperDate,
              });
              setHostingOverlay((current) =>
                current.kind === 'overview'
                  ? { ...current, inviteParticipant: participant }
                  : current
              );
            }}
          />
          <HostingGuestInviteDialog
            isOpen={Boolean(hostingOverlay.inviteParticipant)}
            occasionId={inviteContext?.occasionId ?? hostingOverlay.occasionId}
            occasionTitle={inviteContext?.occasionTitle ?? displayHostingTitle(null)}
            supperDate={inviteContext?.supperDate ?? ''}
            participant={hostingOverlay.inviteParticipant ?? null}
            onClose={() =>
              setHostingOverlay((current) =>
                current.kind === 'overview' ? { ...current, inviteParticipant: null } : current
              )
            }
          />
        </>
      )}

      {hostingOverlay.kind === 'cancel' && (
        <HostingCancelConfirmDialog
          isOpen
          dishes={hostingOverlay.dishes}
          overview={
            hostingOverlay.overview ?? {
              id: hostingOverlay.occasionId,
              title: hostingOverlay.title,
              status: hostingOverlay.status ?? 'open',
              supperDate: (hostingOverlay.supperDate ??
                undefined) as unknown as HostingOverviewDto['supperDate'],
              chosenRecipeId: hostingOverlay.chosenRecipe?.id ?? null,
              shortlist: hostingOverlay.chosenRecipe
                ? [
                    {
                      recipeId: hostingOverlay.chosenRecipe.id,
                      title: hostingOverlay.chosenRecipe.name,
                      heroUrl: hostingOverlay.chosenRecipe.image ?? null,
                      ingredientLines: [],
                      voteCount: 0,
                    },
                  ]
                : [],
              tally: [],
              myVotes: {},
              participants: [],
              headcount: hostingOverlay.headcount ?? 1,
              portions: hostingOverlay.headcount ?? 1,
              version: 1,
              canShare: false,
            }
          }
          onClose={() => setHostingOverlay({ kind: 'none' })}
          onCancelled={() => setHostingOverlay({ kind: 'none' })}
        />
      )}

      {hostingOverlay.kind === 'findDate' && (
        <HostingFindDateSheet
          isOpen
          occasionId={hostingOverlay.occasionId}
          occasionTitle={hostingOverlay.occasionTitle}
          currentDate={hostingOverlay.currentDate}
          weekOffset={currentWeekOffset}
          referenceWeekStartDate={
            referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate
          }
          initialTargetDate={hostingOverlay.initialTargetDate ?? null}
          onClose={() =>
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? { kind: 'overview', occasionId: hostingOverlay.occasionId }
                : { kind: 'none' }
            )
          }
          onMoved={async (result) => {
            await useWeekStore
              .getState()
              .init?.(
                currentWeekOffset,
                referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate
              );
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? {
                    kind: 'overview',
                    occasionId: String(result.overview.id ?? hostingOverlay.occasionId),
                    initialOverview: result.overview,
                  }
                : { kind: 'none' }
            );
          }}
        />
      )}

      {hostingOverlay.kind === 'changeDish' && (
        <HostingChangeDishSheet
          occasionId={hostingOverlay.occasionId}
          occasionTitle={hostingOverlay.occasionTitle}
          currentRecipeId={hostingOverlay.currentRecipeId}
          onClose={() =>
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? { kind: 'overview', occasionId: hostingOverlay.occasionId }
                : { kind: 'none' }
            )
          }
          onChanged={(updated) => {
            setHostingOverlay(
              hostingOverlay.returnToOverview
                ? {
                    kind: 'overview',
                    occasionId: String(updated.id ?? hostingOverlay.occasionId),
                    initialOverview: updated,
                  }
                : { kind: 'none' }
            );
          }}
        />
      )}

      <CookedDeferConfirmSheet
        isOpen={pendingCookedDefer !== null}
        date={pendingCookedDefer?.date}
        recipeName={
          pendingCookedDefer
            ? (headlineDish(pendingCookedDefer.plan ?? resolveDayPlan(pendingCookedDefer))?.recipe
                ?.name ?? null)
            : null
        }
        dishCount={(() => {
          if (!pendingCookedDefer) return undefined;
          const deferPlan = pendingCookedDefer.plan ?? resolveDayPlan(pendingCookedDefer);
          return deferPlan.kind === 'meal' ? deferPlan.dishes.length : undefined;
        })()}
        partlyPrepared={(() => {
          if (!pendingCookedDefer || pendingCookedDefer.status === 2) return false;
          const deferPlan = pendingCookedDefer.plan ?? resolveDayPlan(pendingCookedDefer);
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
                  'Could not add this dish. Review the selected day in Planner.'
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
                  'Could not add this dish. Review the selected day in Planner.'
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
