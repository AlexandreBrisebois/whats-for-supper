import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import type { AddOrReplacePrimary } from '@/components/recipes/addOrReplace';
import type { AssignmentRecipe } from '@/lib/planner/slotAssignment';
import type { ReplacementSession } from '@/lib/planner/replacementSession';
import type { NotCookingPlan, SupperDish, SupperPlan } from '@/lib/planner/supperPlan';

export interface HomeCommandCenterProps {
  todaysRecipe: ScheduleRecipeDto | null;
  todayStatus?: 0 | 2 | 3;
}

export type RecoveryAction =
  | 'order_in'
  | 'eating_out'
  | 'pick_else'
  | 'search'
  | 'tomorrow'
  | 'next_week'
  | 'drop'
  | 'hosting_add_dish'
  | 'hosting_manage'
  | 'hosting_cook_else'
  | 'hosting_find_date'
  | 'hosting_cancel';

export interface TonightAddOrReplaceState {
  date: string;
  occurrenceId: string | null;
  plan: SupperPlan;
  recipe: AssignmentRecipe;
  primary: AddOrReplacePrimary;
  alreadyInMeal: boolean;
  submitting?: boolean;
  error?: string | null;
}

export type RecoveryFlowState =
  | { kind: 'closed' }
  | { kind: 'step1' }
  | {
      kind: 'hosting_step1';
      occasionId: string;
      status: 'open' | 'chosen';
      title: string;
      currentDate: string;
      currentRecipeId: string | null;
      headlineDishName: string | null;
      headcount: number;
      dishes: SupperDish[];
      chosenRecipe: { id: string; name: string; image: string | null } | null;
    }
  | {
      kind: 'hosting_change_dish';
      occasionId: string;
      title: string;
      currentRecipeId: string | null;
    }
  | {
      kind: 'hosting_find_date';
      occasionId: string;
      title: string;
      currentDate: string;
      referenceWeekStartDate: string;
    }
  | {
      kind: 'hosting_cancel';
      occasionId: string;
      status: 'open' | 'chosen';
      title: string;
      currentDate: string;
      headcount: number;
      dishes: SupperDish[];
      chosenRecipe: { id: string; name: string; image: string | null } | null;
    }
  | { kind: 'quick_find'; intent: 'pick_else' | null }
  | { kind: 'add_or_replace'; state: TonightAddOrReplaceState }
  | {
      kind: 'step2';
      intent: 'non_cooking';
      plan: NotCookingPlan;
      pendingRecipe: ScheduleRecipeDto;
    }
  | { kind: 'step2'; intent: 'pick_else'; pendingRecipe: AssignmentRecipe };

export interface QuickFindSelection {
  id?: string | null;
  name?: string | null;
  image?: string | null;
  mealTypes?: readonly string[] | null;
}

export interface TakeOutSaveError {
  date?: string;
  recipe: ScheduleRecipeDto | null;
  planKind?: SupperPlan['kind'] | null;
}

export interface DayChooserState {
  recipe: AssignmentRecipe;
  reference: string;
}

export function getMondayBasedDayIndex(dateString: string): number {
  return (new Date(`${dateString}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function needsAbandonConfirm(session: ReplacementSession | null): boolean {
  return Boolean(
    session &&
    !session.saved &&
    (session.disposed || session.dispositionUnknown || session.saveUnknown)
  );
}
