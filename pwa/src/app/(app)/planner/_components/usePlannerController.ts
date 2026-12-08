'use client';

import { useCallback, type ComponentProps } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { usePlannerDrag } from '@/components/planner/usePlannerDrag';
import { useSupperServingsEditor } from '@/components/planner/useSupperServingsEditor';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { calendarAnchorIsFresh, readCalendar } from '@/lib/deployment-calendar';
import { usePlannerOverlay, type HostingFindDateRequest } from '@/lib/planner/plannerOverlay';
import { portionsReturnPath } from '@/lib/planner/portionsNavigation';
import { planToLegacyNonCooking, resolveDayPlan } from '@/lib/planner/supperPlan';
import { usePlanningConfirmation } from '@/lib/planner/usePlanningConfirmation';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';
import type { PlannerConfirmationBanner, PlannerHeader } from './PlannerHeader';
import type { PlannerOverlaysProps } from './PlannerOverlays';
import type { PlannerWeekPanel } from './PlannerWeekPanel';
import { usePlannerCalendarAndQuery } from './usePlannerCalendarAndQuery';
import { usePlannerReplacementActions } from './usePlannerReplacementActions';
import { usePlannerSlotActions } from './usePlannerSlotActions';

export function usePlannerController() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isWide = useMediaQuery('(min-width: 1024px)');
  const { currentWeekOffset, activeTab, setWeekOffset, setActiveTab } = usePlannerStore();

  const schedule = useWeekStore((s) => s.schedule);
  const weekCalendarReference = useWeekStore((s) => s.calendar?.referenceWeekStartDate);
  const isLoading = useWeekStore((s) => s.isLoading);
  const status = useWeekStore((s) => s.status);
  const weekStartDate = useWeekStore((s) => s.weekStartDate);
  const votingRoundId = useWeekStore((s) => s.votingRoundId);
  const groceryItems = useWeekStore((s) => s.groceryItems);
  const groceryExtras = useWeekStore((s) => s.groceryExtras);

  const calendar = useWeekStore((s) => s.calendar);
  const calendarAnchor = useWeekStore((s) => s.calendarAnchor);
  const snapshotToday = calendarAnchorIsFresh(calendarAnchor)
    ? (readCalendar(calendar)?.today ?? null)
    : null;

  const planDate = searchParams.get('planDate');
  const referenceWeekStartDate = searchParams.get('referenceWeekStartDate') ?? undefined;
  const portionReturn = portionsReturnPath(searchParams.get('returnTo'));

  const overlayController = usePlannerOverlay();
  const {
    overlay,
    openPivot,
    openNonCooking,
    openNudge,
    openDetail,
    openReplaceRecovery,
    openChooseDay,
    openNonCookingReplacement,
    openAddOrReplace,
    openCookedDefer,
    openHostingOverview,
    openHostingFindDate,
    close: closeOverlay,
    closeIfCurrent,
  } = overlayController;

  const handleOpenDayPivot = useCallback(
    (dayIndex: number) => {
      const day = schedule[dayIndex];
      const dayPlan = day ? (day.plan ?? resolveDayPlan(day)) : null;
      if (
        day?.date &&
        currentWeekOffset >= 0 &&
        (dayPlan?.kind === 'notCooking' || dayPlan?.kind === 'mystery')
      ) {
        openNonCooking({
          date: day.date,
          weekOffset: currentWeekOffset,
          referenceWeekStartDate: useWeekStore.getState().calendar?.referenceWeekStartDate,
          plan: planToLegacyNonCooking(dayPlan),
          existing: true,
          dayIndex,
        });
        return;
      }
      openPivot(dayIndex);
    },
    [schedule, currentWeekOffset, openNonCooking, openPivot]
  );

  const handleOpenHostingOverview = useCallback(
    (occasionId: string) => {
      openHostingOverview({ occasionId });
    },
    [openHostingOverview]
  );

  const handleOpenHostingFindDate = useCallback(
    (request: HostingFindDateRequest) => {
      openHostingFindDate({
        occasionId: request.occasionId,
        occasionTitle: request.occasionTitle,
        currentDate: request.currentDate,
        initialTargetDate: request.targetDate ?? null,
        returnToOverview: false,
      });
    },
    [openHostingFindDate]
  );

  const {
    editing: portionsEditing,
    strip: portionsStrip,
    rows: portionsRows,
    requestDeparture: requestPortionsDeparture,
    open: openPortions,
  } = useSupperServingsEditor(
    currentWeekOffset,
    referenceWeekStartDate,
    schedule,
    portionReturn ? () => router.replace(portionReturn) : undefined,
    snapshotToday
  );

  const {
    authoritativeToday,
    calendarVersion,
    isVotingOpen,
    isConvergedWeek,
    hasPendingSuggestions,
    canOpenVoting,
    prevOffset,
    reviewDay,
    reviewFading,
    clearConsumedReviewTarget,
    navigateToWeekOffset,
    handlePrevWeek,
    handleNextWeek,
  } = usePlannerCalendarAndQuery({
    currentWeekOffset,
    setWeekOffset,
    setActiveTab,
    schedule,
    weekCalendarReference,
    isLoading,
    status,
    weekStartDate,
    votingRoundId,
    planDate,
    referenceWeekStartDate,
    searchParams,
    router,
    openPivot: handleOpenDayPivot,
    openDetail,
    openPortions,
    requestPortionsDeparture,
  });

  const { preview: dragPreview, start: startDrag } = usePlannerDrag(
    currentWeekOffset,
    activeTab,
    handleOpenHostingFindDate
  );

  const {
    visibleConfirmation,
    pendingResult,
    successDay,
    successFading,
    retry: retryConfirmation,
    dismiss: dismissConfirmation,
    reviewDay: reviewConfirmationDay,
  } = usePlanningConfirmation({
    searchParams,
    currentWeekOffset,
    referenceWeekStartDate,
    router,
  });

  const pivotDayIndex = overlay.kind === 'pivot' ? overlay.dayIndex : null;
  const quickFindDayIndex = overlay.kind === 'quickFind' ? overlay.dayIndex : null;
  const pendingRecovery = overlay.kind === 'replaceRecovery' ? overlay : null;

  const slotActions = usePlannerSlotActions({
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
  });

  const { recovery, handleChooseDaySelect } = usePlannerReplacementActions({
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
  });

  const headerProps: ComponentProps<typeof PlannerHeader> = {
    isWide,
    activeTab,
    setActiveTab,
    requestPortionsDeparture,
    currentWeekOffset,
    schedule,
    isVotingOpen,
    isConvergedWeek,
    onPrevWeek: handlePrevWeek,
    onNextWeek: handleNextWeek,
    onNavigateToWeekOffset: navigateToWeekOffset,
  };

  const confirmationProps: ComponentProps<typeof PlannerConfirmationBanner> = {
    isWide,
    visibleConfirmation,
    onRetry: retryConfirmation,
    onDismiss: dismissConfirmation,
    onReviewDay: reviewConfirmationDay,
  };

  const weekPanelProps: ComponentProps<typeof PlannerWeekPanel> = {
    isWide,
    isLoading,
    activeTab,
    setActiveTab,
    currentWeekOffset,
    prevOffset,
    schedule,
    groceryItems,
    groceryExtras,
    portionsEditing,
    portionsStrip,
    portionsRows,
    isVotingOpen,
    canOpenVoting,
    isConvergedWeek,
    hasPendingSuggestions,
    onAskFamily: slotActions.handleAskFamily,
    onNudgeFamily: openNudge,
    onCloseVoting: slotActions.handleCloseVoting,
    hasPendingResult: Boolean(pendingResult),
    successDay,
    successFading,
    reviewDay,
    reviewFading,
    onOpenPivot: handleOpenDayPivot,
    onOpenHostingOverview: handleOpenHostingOverview,
    onOpenHostingFindDate: handleOpenHostingFindDate,
    onAddDish: slotActions.handleAddDishForDay,
    onOpenDetail: openDetail,
    dragPreview,
    startDrag,
    authoritativeToday,
    showSuccess: slotActions.showSuccess,
  };

  const overlayProps: PlannerOverlaysProps = {
    overlayController,
    slotActions,
    currentWeekOffset,
    referenceWeekStartDate,
    schedule,
    calendarVersion,
    router,
    onChooseDaySelect: handleChooseDaySelect,
    recovery,
  };

  return { headerProps, confirmationProps, weekPanelProps, overlayProps };
}
