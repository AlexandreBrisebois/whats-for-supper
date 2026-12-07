import type { Dispatch, SetStateAction } from 'react';
import type { useRouter } from 'next/navigation';
import { buildHostingPlannerReturnUrl } from '@/app/(app)/recipes/experience/recipesSearchHelpers';
import { displayHostingTitle } from '@/lib/api/hosting';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import { useWeekStore } from '@/store/weekStore';
import type { RecoveryAction, RecoveryFlowState } from './types';

type HostingPlan = Extract<SupperPlan, { kind: 'hosting' }>;

export type HostingRecoveryAction = Extract<
  RecoveryAction,
  | 'hosting_add_dish'
  | 'hosting_manage'
  | 'hosting_cook_else'
  | 'hosting_find_date'
  | 'hosting_cancel'
>;

export function isHostingRecoveryAction(action: RecoveryAction): action is HostingRecoveryAction {
  return (
    action === 'hosting_add_dish' ||
    action === 'hosting_manage' ||
    action === 'hosting_cook_else' ||
    action === 'hosting_find_date' ||
    action === 'hosting_cancel'
  );
}

export function buildHostingStep1State(
  plan: HostingPlan,
  context: CalendarContext,
  capturedRecipe: ScheduleRecipeDto | null
): Extract<RecoveryFlowState, { kind: 'hosting_step1' }> {
  return {
    kind: 'hosting_step1',
    occasionId: plan.occasionId,
    status: plan.status,
    title: displayHostingTitle(plan.title),
    currentDate: context.today,
    currentRecipeId: capturedRecipe?.id ?? null,
    headlineDishName: capturedRecipe?.name ?? null,
    headcount: plan.headcount,
    dishes: plan.dishes ?? [],
    chosenRecipe: capturedRecipe?.id
      ? {
          id: String(capturedRecipe.id),
          name: capturedRecipe.name ?? '',
          image: capturedRecipe.image ?? null,
        }
      : null,
  };
}

interface HandleHostingRecoveryActionParams {
  action: HostingRecoveryAction;
  recoveryFlow: RecoveryFlowState;
  actionContext: CalendarContext | null;
  router: ReturnType<typeof useRouter>;
  setRecoveryFlow: Dispatch<SetStateAction<RecoveryFlowState>>;
}

export function handleHostingRecoveryAction({
  action,
  recoveryFlow,
  actionContext,
  router,
  setRecoveryFlow,
}: HandleHostingRecoveryActionParams): void {
  if (action === 'hosting_add_dish') {
    if (recoveryFlow.kind === 'hosting_step1') {
      const context = actionContext ?? useWeekStore.getState().calendar;
      setRecoveryFlow({ kind: 'closed' });
      if (context) {
        router.push(
          `/recipes?addToDay=${calendarDayIndex(context)}&weekOffset=0&referenceWeekStartDate=${context.referenceWeekStartDate}&intent=addDish`
        );
      }
    }
    return;
  }
  if (action === 'hosting_manage') {
    if (recoveryFlow.kind === 'hosting_step1') {
      const refMonday =
        actionContext?.referenceWeekStartDate ??
        useWeekStore.getState().calendar?.referenceWeekStartDate;
      const occasionId = recoveryFlow.occasionId;
      setRecoveryFlow({ kind: 'closed' });
      router.push(
        buildHostingPlannerReturnUrl({
          occasionId,
          returnTo: 'overview',
          weekOffset: '0',
          referenceWeekStartDate: refMonday,
        })
      );
    }
    return;
  }
  if (action === 'hosting_cook_else') {
    if (recoveryFlow.kind === 'hosting_step1') {
      setRecoveryFlow({
        kind: 'hosting_change_dish',
        occasionId: recoveryFlow.occasionId,
        title: recoveryFlow.title,
        currentRecipeId: recoveryFlow.currentRecipeId,
      });
    }
    return;
  }
  if (action === 'hosting_find_date') {
    if (recoveryFlow.kind === 'hosting_step1') {
      const refMonday =
        actionContext?.referenceWeekStartDate ??
        useWeekStore.getState().calendar?.referenceWeekStartDate ??
        recoveryFlow.currentDate;
      setRecoveryFlow({
        kind: 'hosting_find_date',
        occasionId: recoveryFlow.occasionId,
        title: recoveryFlow.title,
        currentDate: recoveryFlow.currentDate,
        referenceWeekStartDate: refMonday,
      });
    }
    return;
  }
  if (action === 'hosting_cancel') {
    if (recoveryFlow.kind === 'hosting_step1') {
      setRecoveryFlow({
        kind: 'hosting_cancel',
        occasionId: recoveryFlow.occasionId,
        status: recoveryFlow.status,
        title: recoveryFlow.title,
        currentDate: recoveryFlow.currentDate,
        headcount: recoveryFlow.headcount,
        dishes: recoveryFlow.dishes,
        chosenRecipe: recoveryFlow.chosenRecipe,
      });
    }
  }
}

export function selectHostingOverlayStates(recoveryFlow: RecoveryFlowState) {
  const hostingContext =
    recoveryFlow.kind === 'hosting_step1'
      ? {
          occasionId: recoveryFlow.occasionId,
          status: recoveryFlow.status,
          title: recoveryFlow.title,
          headlineDishName: recoveryFlow.headlineDishName,
          dishCount: recoveryFlow.dishes.length,
        }
      : null;

  const hostingChangeDishState =
    recoveryFlow.kind === 'hosting_change_dish'
      ? {
          occasionId: recoveryFlow.occasionId,
          occasionTitle: recoveryFlow.title,
          currentRecipeId: recoveryFlow.currentRecipeId,
        }
      : null;

  const hostingFindDateState =
    recoveryFlow.kind === 'hosting_find_date'
      ? {
          occasionId: recoveryFlow.occasionId,
          occasionTitle: recoveryFlow.title,
          currentDate: recoveryFlow.currentDate,
          referenceWeekStartDate: recoveryFlow.referenceWeekStartDate,
        }
      : null;

  const hostingCancelState =
    recoveryFlow.kind === 'hosting_cancel'
      ? {
          occasionId: recoveryFlow.occasionId,
          status: recoveryFlow.status,
          title: recoveryFlow.title,
          currentDate: recoveryFlow.currentDate,
          headcount: recoveryFlow.headcount,
          dishes: recoveryFlow.dishes,
          chosenRecipe: recoveryFlow.chosenRecipe,
        }
      : null;

  return {
    hostingContext,
    hostingChangeDishState,
    hostingFindDateState,
    hostingCancelState,
  };
}
