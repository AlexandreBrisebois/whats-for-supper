import { useMemo, useReducer } from 'react';
import type { HostingOverviewDto, HostingParticipantDto } from '@/lib/api/hosting';
import type { NonCookingPlanDto } from '@/lib/api/generated/models';
import type { AddOrReplacePrimary } from '@/components/recipes/addOrReplace';
import type { AssignmentRecipe, PlannerSlot } from './slotAssignment';
import type { SupperDish } from './supperPlan';

export interface HostingFindDateRequest {
  occasionId: string;
  occasionTitle: string;
  currentDate: string;
  targetDate?: string | null;
}

export type NonCookingTarget = {
  date: string;
  weekOffset: number;
  referenceWeekStartDate?: string;
  plan?: NonCookingPlanDto | null;
  existing: boolean;
  dayIndex?: number;
  fromPivotDayIndex?: number;
};

export type DetailSource = {
  date: string;
  dayIndex: number;
  occurrenceId?: string;
  context: 'proposed' | 'assigned';
  reference: string;
  weekOffset: number;
};

export type RecoverySlot = {
  referenceWeekStartDate?: string;
  weekOffset: number;
  dayIndex: number;
  date: string;
  recipe: any;
  removalToken?: string | null;
};

/** The one Planner overlay that is open, if any. Opening another replaces it. */
export type PlannerOverlay =
  | { kind: 'none' }
  | { kind: 'pivot'; dayIndex: number }
  | { kind: 'quickFind'; dayIndex: number }
  | { kind: 'nonCooking'; target: NonCookingTarget }
  | { kind: 'cookedDefer'; slot: PlannerSlot; submitting: boolean }
  | { kind: 'nudge' }
  | { kind: 'detail'; recipeId: string; source: DetailSource | null }
  | { kind: 'replaceRecovery'; slot: RecoverySlot; recipe: AssignmentRecipe }
  | { kind: 'chooseDay'; recipe: AssignmentRecipe; reference: string; weekOffset: number }
  | { kind: 'nonCookingReplacement'; slot: PlannerSlot; recipe: AssignmentRecipe }
  | {
      kind: 'addOrReplace';
      slot: PlannerSlot;
      recipe: AssignmentRecipe;
      primary: AddOrReplacePrimary;
      alreadyInMeal: boolean;
      submitting?: boolean;
      error?: string | null;
    }
  | {
      kind: 'hostingSetup';
      supperDate: string | null;
      occasionId: string | null;
      displacedSlot?: PlannerSlot | null;
    }
  | {
      kind: 'hostingOverview';
      occasionId: string;
      initialOverview?: HostingOverviewDto | null;
      inviteParticipant?: HostingParticipantDto | null;
    }
  | {
      kind: 'hostingChangeDish';
      occasionId: string;
      occasionTitle: string;
      currentRecipeId?: string | null;
      returnToOverview?: boolean;
    }
  | {
      kind: 'hostingFindDate';
      occasionId: string;
      occasionTitle: string;
      currentDate: string;
      initialTargetDate?: string | null;
      returnToOverview?: boolean;
    }
  | {
      kind: 'hostingCancel';
      occasionId: string;
      overview?: HostingOverviewDto | null;
      title?: string;
      status?: 'open' | 'chosen';
      supperDate?: string | null;
      headcount?: number;
      dishes?: SupperDish[];
      chosenRecipe?: { id: string; name: string; image?: string | null } | null;
    };

export type PlannerOverlayAction =
  | { type: 'openPivot'; dayIndex: number }
  | { type: 'openQuickFind'; dayIndex: number }
  | { type: 'openNonCooking'; target: NonCookingTarget }
  | { type: 'backToPivot' }
  | { type: 'openCookedDefer'; slot: PlannerSlot }
  | { type: 'setCookedDeferSubmitting'; submitting: boolean }
  | { type: 'openNudge' }
  | { type: 'openDetail'; recipeId: string; source: DetailSource | null }
  | { type: 'openReplaceRecovery'; slot: RecoverySlot; recipe: AssignmentRecipe }
  | { type: 'openChooseDay'; recipe: AssignmentRecipe; reference: string; weekOffset: number }
  | { type: 'openNonCookingReplacement'; slot: PlannerSlot; recipe: AssignmentRecipe }
  | {
      type: 'openAddOrReplace';
      slot: PlannerSlot;
      recipe: AssignmentRecipe;
      primary: AddOrReplacePrimary;
      alreadyInMeal: boolean;
    }
  | { type: 'setAddOrReplaceStatus'; submitting?: boolean; error?: string | null }
  | {
      type: 'openHostingSetup';
      supperDate: string | null;
      occasionId: string | null;
      displacedSlot?: PlannerSlot | null;
    }
  | {
      type: 'openHostingOverview';
      occasionId: string;
      initialOverview?: HostingOverviewDto | null;
      inviteParticipant?: HostingParticipantDto | null;
    }
  | { type: 'setHostingInviteParticipant'; inviteParticipant: HostingParticipantDto | null }
  | {
      type: 'openHostingChangeDish';
      occasionId: string;
      occasionTitle: string;
      currentRecipeId?: string | null;
      returnToOverview?: boolean;
    }
  | {
      type: 'openHostingFindDate';
      occasionId: string;
      occasionTitle: string;
      currentDate: string;
      initialTargetDate?: string | null;
      returnToOverview?: boolean;
    }
  | {
      type: 'openHostingCancel';
      occasionId: string;
      overview?: HostingOverviewDto | null;
      title?: string;
      status?: 'open' | 'chosen';
      supperDate?: string | null;
      headcount?: number;
      dishes?: SupperDish[];
      chosenRecipe?: { id: string; name: string; image?: string | null } | null;
    }
  | { type: 'close' }
  | { type: 'closeIfCurrent'; isCurrent: (overlay: PlannerOverlay) => boolean };

export const closedOverlay: PlannerOverlay = { kind: 'none' };

/** True while the open overlay is the non-cooking sheet for this target's date and week. */
export const isNonCookingTarget = (overlay: PlannerOverlay, target: NonCookingTarget) =>
  overlay.kind === 'nonCooking' &&
  overlay.target.date === target.date &&
  overlay.target.weekOffset === target.weekOffset;

export function plannerOverlayReducer(
  state: PlannerOverlay,
  action: PlannerOverlayAction
): PlannerOverlay {
  switch (action.type) {
    case 'openPivot':
      return { kind: 'pivot', dayIndex: action.dayIndex };
    case 'openQuickFind':
      return { kind: 'quickFind', dayIndex: action.dayIndex };
    case 'openNonCooking':
      return { kind: 'nonCooking', target: action.target };
    case 'backToPivot':
      return state.kind === 'nonCooking' && state.target.fromPivotDayIndex !== undefined
        ? { kind: 'pivot', dayIndex: state.target.fromPivotDayIndex }
        : state;
    case 'openCookedDefer':
      return { kind: 'cookedDefer', slot: action.slot, submitting: false };
    case 'setCookedDeferSubmitting':
      return state.kind === 'cookedDefer' ? { ...state, submitting: action.submitting } : state;
    case 'openNudge':
      return { kind: 'nudge' };
    case 'openDetail':
      return { kind: 'detail', recipeId: action.recipeId, source: action.source };
    case 'openReplaceRecovery':
      return { kind: 'replaceRecovery', slot: action.slot, recipe: action.recipe };
    case 'openChooseDay':
      return {
        kind: 'chooseDay',
        recipe: action.recipe,
        reference: action.reference,
        weekOffset: action.weekOffset,
      };
    case 'openNonCookingReplacement':
      return { kind: 'nonCookingReplacement', slot: action.slot, recipe: action.recipe };
    case 'openAddOrReplace':
      return {
        kind: 'addOrReplace',
        slot: action.slot,
        recipe: action.recipe,
        primary: action.primary,
        alreadyInMeal: action.alreadyInMeal,
        submitting: false,
        error: null,
      };
    case 'setAddOrReplaceStatus':
      return state.kind === 'addOrReplace'
        ? {
            ...state,
            ...(action.submitting !== undefined ? { submitting: action.submitting } : {}),
            ...(action.error !== undefined ? { error: action.error } : {}),
          }
        : state;
    case 'openHostingSetup':
      return {
        kind: 'hostingSetup',
        supperDate: action.supperDate,
        occasionId: action.occasionId,
        displacedSlot: action.displacedSlot,
      };
    case 'openHostingOverview':
      return {
        kind: 'hostingOverview',
        occasionId: action.occasionId,
        initialOverview: action.initialOverview,
        inviteParticipant: action.inviteParticipant,
      };
    case 'setHostingInviteParticipant':
      return state.kind === 'hostingOverview'
        ? { ...state, inviteParticipant: action.inviteParticipant }
        : state;
    case 'openHostingChangeDish':
      return {
        kind: 'hostingChangeDish',
        occasionId: action.occasionId,
        occasionTitle: action.occasionTitle,
        currentRecipeId: action.currentRecipeId,
        returnToOverview: action.returnToOverview,
      };
    case 'openHostingFindDate':
      return {
        kind: 'hostingFindDate',
        occasionId: action.occasionId,
        occasionTitle: action.occasionTitle,
        currentDate: action.currentDate,
        initialTargetDate: action.initialTargetDate,
        returnToOverview: action.returnToOverview,
      };
    case 'openHostingCancel':
      return {
        kind: 'hostingCancel',
        occasionId: action.occasionId,
        overview: action.overview,
        title: action.title,
        status: action.status,
        supperDate: action.supperDate,
        headcount: action.headcount,
        dishes: action.dishes,
        chosenRecipe: action.chosenRecipe,
      };
    case 'close':
      if (state.kind === 'cookedDefer' && state.submitting) return state;
      return state.kind === 'none' ? state : closedOverlay;
    case 'closeIfCurrent':
      // Runs against the latest reducer state, never a captured closure value.
      return state.kind !== 'none' && action.isCurrent(state) ? closedOverlay : state;
  }
}

export function usePlannerOverlay() {
  const [overlay, dispatch] = useReducer(plannerOverlayReducer, closedOverlay);
  const actions = useMemo(
    () => ({
      openPivot: (dayIndex: number) => dispatch({ type: 'openPivot', dayIndex }),
      openQuickFind: (dayIndex: number) => dispatch({ type: 'openQuickFind', dayIndex }),
      openNonCooking: (target: NonCookingTarget) => dispatch({ type: 'openNonCooking', target }),
      backToPivot: () => dispatch({ type: 'backToPivot' }),
      openCookedDefer: (slot: PlannerSlot) => dispatch({ type: 'openCookedDefer', slot }),
      setCookedDeferSubmitting: (submitting: boolean) =>
        dispatch({ type: 'setCookedDeferSubmitting', submitting }),
      openNudge: () => dispatch({ type: 'openNudge' }),
      openDetail: (recipeId: string, source: DetailSource | null) =>
        dispatch({ type: 'openDetail', recipeId, source }),
      openReplaceRecovery: (slot: RecoverySlot, recipe: AssignmentRecipe) =>
        dispatch({ type: 'openReplaceRecovery', slot, recipe }),
      openChooseDay: (recipe: AssignmentRecipe, reference: string, weekOffset: number) =>
        dispatch({ type: 'openChooseDay', recipe, reference, weekOffset }),
      openNonCookingReplacement: (slot: PlannerSlot, recipe: AssignmentRecipe) =>
        dispatch({ type: 'openNonCookingReplacement', slot, recipe }),
      openAddOrReplace: (
        slot: PlannerSlot,
        recipe: AssignmentRecipe,
        options: { primary: AddOrReplacePrimary; alreadyInMeal: boolean }
      ) =>
        dispatch({
          type: 'openAddOrReplace',
          slot,
          recipe,
          primary: options.primary,
          alreadyInMeal: options.alreadyInMeal,
        }),
      setAddOrReplaceStatus: (status: { submitting?: boolean; error?: string | null }) =>
        dispatch({ type: 'setAddOrReplaceStatus', ...status }),
      openHostingSetup: (params: Omit<Extract<PlannerOverlay, { kind: 'hostingSetup' }>, 'kind'>) =>
        dispatch({ type: 'openHostingSetup', ...params }),
      openHostingOverview: (
        params: Omit<Extract<PlannerOverlay, { kind: 'hostingOverview' }>, 'kind'>
      ) => dispatch({ type: 'openHostingOverview', ...params }),
      setHostingInviteParticipant: (inviteParticipant: HostingParticipantDto | null) =>
        dispatch({ type: 'setHostingInviteParticipant', inviteParticipant }),
      openHostingChangeDish: (
        params: Omit<Extract<PlannerOverlay, { kind: 'hostingChangeDish' }>, 'kind'>
      ) => dispatch({ type: 'openHostingChangeDish', ...params }),
      openHostingFindDate: (
        params: Omit<Extract<PlannerOverlay, { kind: 'hostingFindDate' }>, 'kind'>
      ) => dispatch({ type: 'openHostingFindDate', ...params }),
      openHostingCancel: (
        params: Omit<Extract<PlannerOverlay, { kind: 'hostingCancel' }>, 'kind'>
      ) => dispatch({ type: 'openHostingCancel', ...params }),
      close: () => dispatch({ type: 'close' }),
      closeIfCurrent: (isCurrent: (overlay: PlannerOverlay) => boolean) =>
        dispatch({ type: 'closeIfCurrent', isCurrent }),
    }),
    []
  );
  return { overlay, ...actions };
}
