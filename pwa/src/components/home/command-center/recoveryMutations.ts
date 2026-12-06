import type { MutableRefObject } from 'react';
import type { useRouter } from 'next/navigation';
import type { DateOnly } from '@microsoft/kiota-abstractions';
import { apiClient } from '@/lib/api/api-client';
import { saveNonCookingDay } from '@/lib/api/planner';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import {
  moveTomorrow,
  deferToFollowingWeek,
  formatTomorrowMoveConfirmation,
  type PlannerSlot,
} from '@/lib/planner/slotAssignment';
import { emptyPlan, headlineDish, mealPlan, type NotCookingPlan } from '@/lib/planner/supperPlan';
import { selectTodayState, useWeekStore, type WeekState } from '@/store/weekStore';
import { useUiStore } from '@/store/uiStore';
import { t } from '@/locales';
import { ROUTES } from '@/lib/constants/routes';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import { getMondayBasedDayIndex, type RecoveryFlowState } from './types';

export async function runPlannedSearchNavigation(params: {
  actionContext: CalendarContext;
  actionRecipe: ScheduleRecipeDto;
  currentRecipe: ScheduleRecipeDto | null;
  router: ReturnType<typeof useRouter>;
  sync: WeekState['syncToday'];
  onStaleTarget: () => void;
  onSuccess: () => void;
}): Promise<void> {
  const { actionContext, actionRecipe, currentRecipe, router, sync, onStaleTarget, onSuccess } =
    params;
  const fresh = await useWeekStore.getState().ensureCalendar();
  const displayed = headlineDish(selectTodayState(useWeekStore.getState()).plan)?.recipe ?? null;
  if (
    fresh.today !== actionContext.today ||
    fresh.referenceWeekStartDate !== actionContext.referenceWeekStartDate ||
    displayed?.id !== actionRecipe.id ||
    currentRecipe?.id !== actionRecipe.id
  ) {
    onStaleTarget();
    try {
      await sync();
    } catch {
      /* The stale target is still closed; the next Home read can retry. */
    }
    useUiStore.getState().addToast({
      type: 'error',
      message: t(
        'home.planChangedRetry',
        'Tonight’s plan changed. Choose again from the current card.'
      ),
    });
    return;
  }
  const searchParams = new URLSearchParams({
    focus: 'search',
    addToDay: String(calendarDayIndex(actionContext)),
    weekOffset: '0',
    referenceWeekStartDate: actionContext.referenceWeekStartDate,
  });
  onSuccess();
  router.push(`/recipes?${searchParams}`);
}

export async function executeRecoveryDisposition(params: {
  action: 'tomorrow' | 'next_week' | 'drop';
  context: CalendarContext;
  todayDate: DateOnly;
  actionRecipe: ScheduleRecipeDto | null;
  recoveryFlow: RecoveryFlowState;
  tomorrowSourceRef: MutableRefObject<PlannerSlot | null>;
  sync: WeekState['syncToday'];
  router: ReturnType<typeof useRouter>;
  setRecoveryFlow: (next: RecoveryFlowState) => void;
}): Promise<void> {
  const {
    action,
    context,
    todayDate,
    actionRecipe,
    recoveryFlow,
    tomorrowSourceRef,
    sync,
    router,
    setRecoveryFlow,
  } = params;
  const todayStr = context.today;
  const activeNonCooking =
    recoveryFlow.kind === 'step2' && recoveryFlow.intent === 'non_cooking'
      ? recoveryFlow.plan
      : undefined;
  const activeNonCookingPayload = activeNonCooking?.notCooking;

  const applyConfirmedNonCooking = (plan: NotCookingPlan) => {
    useWeekStore.getState().applySlotUpdate({
      date: todayStr,
      plan,
      status: 3,
    });
  };

  const refreshCurrentWeekAndSync = async (confirmedPlan?: NotCookingPlan) => {
    if (
      !useWeekStore.getState().weekStartDate ||
      useWeekStore.getState().weekStartDate === context.currentWeekStartDate
    )
      await useWeekStore.getState().init(0, context.referenceWeekStartDate);
    if (confirmedPlan) {
      useWeekStore.getState().applySlotUpdate({
        date: todayStr,
        plan: confirmedPlan,
        status: 3,
      });
    }
    sync();
  };

  if (action === 'tomorrow') {
    if (!actionRecipe?.id) {
      setRecoveryFlow({ kind: 'closed' });
      return;
    }
    tomorrowSourceRef.current ??= {
      weekOffset: 0,
      dayIndex: getMondayBasedDayIndex(todayStr),
      date: todayStr,
      plan: mealPlan(actionRecipe),
      recipe: actionRecipe,
      referenceWeekStartDate: context.referenceWeekStartDate,
    };
    const moveResult = await moveTomorrow(tomorrowSourceRef.current, activeNonCookingPayload);
    if (activeNonCooking) applyConfirmedNonCooking(activeNonCooking);
    if (moveResult.refreshComplete !== false) {
      const confirmation = formatTomorrowMoveConfirmation(
        actionRecipe.name ?? '',
        todayStr,
        moveResult.destinationDate
      );
      if (confirmation) {
        useUiStore.getState().addToast({ type: 'success', message: confirmation });
      }
    }
    setRecoveryFlow({ kind: 'closed' });
    await refreshCurrentWeekAndSync(activeNonCooking);
    router.push(
      `${ROUTES.PLANNER}?weekOffset=0&referenceWeekStartDate=${context.referenceWeekStartDate}`
    );
  } else if (action === 'next_week') {
    if (!actionRecipe?.id) {
      setRecoveryFlow({ kind: 'closed' });
      return;
    }
    tomorrowSourceRef.current ??= {
      weekOffset: 0,
      dayIndex: calendarDayIndex(context),
      date: todayStr,
      referenceWeekStartDate: context.referenceWeekStartDate,
      plan: mealPlan(actionRecipe),
      recipe: actionRecipe,
    };
    const deferResult = await deferToFollowingWeek(
      tomorrowSourceRef.current,
      activeNonCookingPayload
    );
    if (activeNonCooking) applyConfirmedNonCooking(activeNonCooking);
    if (deferResult?.data?.message && deferResult.data.refreshComplete !== false) {
      useUiStore.getState().addToast(deferResult.data.message);
    }
    setRecoveryFlow({ kind: 'closed' });
    await refreshCurrentWeekAndSync(activeNonCooking);
  } else if (action === 'drop') {
    if (activeNonCooking && activeNonCookingPayload) {
      await saveNonCookingDay(todayStr, activeNonCookingPayload, { replaceRecipe: true });
      applyConfirmedNonCooking(activeNonCooking);
    } else {
      await apiClient.api.schedule.day.byDate(todayDate).remove.delete();
      // Reset today's slot so the user can re-plan after dropping
      useWeekStore.getState().applySlotUpdate({ date: todayStr, plan: emptyPlan(), status: 0 });
    }
    setRecoveryFlow({ kind: 'closed' });
    await refreshCurrentWeekAndSync(activeNonCooking);
    router.push(
      `${ROUTES.PLANNER}?weekOffset=0&referenceWeekStartDate=${context.referenceWeekStartDate}`
    );
  }
}
