import { displayHostingTitle } from '@/lib/api/hosting';
import type { usePlannerOverlay } from '@/lib/planner/plannerOverlay';
import { headlineDish, type HostingPlan } from '@/lib/planner/supperPlan';

export interface BuildPivotHostingOptionsParams {
  pivotPlan: HostingPlan;
  pivotDayDate: string | null | undefined;
  closeOverlay: () => void;
  openHostingOverview: ReturnType<typeof usePlannerOverlay>['openHostingOverview'];
  openHostingChangeDish: ReturnType<typeof usePlannerOverlay>['openHostingChangeDish'];
  openHostingFindDate: ReturnType<typeof usePlannerOverlay>['openHostingFindDate'];
  openHostingCancel: ReturnType<typeof usePlannerOverlay>['openHostingCancel'];
  onAddDish: () => void;
}

export function buildPivotHostingOptions({
  pivotPlan,
  pivotDayDate,
  closeOverlay,
  openHostingOverview,
  openHostingChangeDish,
  openHostingFindDate,
  openHostingCancel,
  onAddDish,
}: BuildPivotHostingOptionsParams) {
  const title = displayHostingTitle(pivotPlan.title);
  const head = headlineDish(pivotPlan)?.recipe;

  return {
    title,
    status: pivotPlan.status,
    headlineDishName: head?.name ?? null,
    dishCount: pivotPlan.dishes?.length,
    onManage: () => {
      openHostingOverview({ occasionId: pivotPlan.occasionId });
    },
    onAddDish:
      pivotPlan.status === 'chosen'
        ? () => {
            closeOverlay();
            onAddDish();
          }
        : undefined,
    onChangeDish:
      pivotPlan.status === 'chosen'
        ? () => {
            openHostingChangeDish({
              occasionId: pivotPlan.occasionId,
              occasionTitle: title,
              currentRecipeId: head?.id ?? null,
              returnToOverview: false,
            });
          }
        : undefined,
    onFindNewDate: pivotDayDate
      ? () => {
          openHostingFindDate({
            occasionId: pivotPlan.occasionId,
            occasionTitle: title,
            currentDate: pivotDayDate,
            returnToOverview: false,
          });
        }
      : undefined,
    onCancelHosting: () => {
      openHostingCancel({
        occasionId: pivotPlan.occasionId,
        title,
        status: pivotPlan.status,
        supperDate: pivotDayDate ? String(pivotDayDate) : null,
        headcount: pivotPlan.headcount,
        dishes: pivotPlan.dishes,
        chosenRecipe: head
          ? { id: String(head.id), name: head.name ?? '', image: head.image ?? null }
          : null,
      });
    },
  };
}
