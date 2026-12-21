'use client';

import { addHostingCandidate, newHostingMutationId } from '@/lib/api/hosting';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { emptyPlan } from '@/lib/planner/supperPlan';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { useUiStore } from '@/store/uiStore';
import { RecipesModalsSurface } from './RecipesModalsSurface';
import { buildHostingPlannerReturnUrl } from './recipesSearchHelpers';
import type { useRecipesBrowseCollection } from './useRecipesBrowseCollection';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';
import type { useRecipesSearchController } from './useRecipesSearchController';
import type { useRecipesSlotAssignment } from './useRecipesSlotAssignment';

interface RecipesModalsHostProps {
  browse: ReturnType<typeof useRecipesBrowseCollection>;
  search: ReturnType<typeof useRecipesSearchController>;
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  slotAssignment: ReturnType<typeof useRecipesSlotAssignment>;
  isTrashOpen: boolean;
  onCloseTrash: () => void;
}

export function RecipesModalsHost({
  browse,
  search,
  planningTarget,
  slotAssignment,
  isTrashOpen,
  onCloseTrash,
}: RecipesModalsHostProps) {
  const { locale } = useLocale();
  const handleCloseRecoveryDayChooser = () => {
    if (!slotAssignment.recoveryDayChooser) return;
    const recipeId = slotAssignment.recoveryDayChooser.recipe.id;
    slotAssignment.setRecoveryDayChooser(null);
    planningTarget.setDetailRecipeId(recipeId);
  };

  const handleSelectRecoveryDay = async (slot: PlannerSlot, recipeId: string) => {
    const slotPlan = slot.plan ?? emptyPlan();
    if (slotPlan.kind === 'hosting' && slotPlan.status === 'open') {
      if (!slot.isPast && recipeId) {
        try {
          await addHostingCandidate(slotPlan.occasionId, recipeId, newHostingMutationId());
        } catch {
          useUiStore.getState().addToast({
            type: 'error',
            message: t(
              'hostingHost.addCandidateFailed',
              'Could not add this dish. Try again.',
              locale
            ),
          });
          return;
        }
      }
      slotAssignment.setRecoveryDayChooser(null);
      slotAssignment.router.push(
        buildHostingPlannerReturnUrl({
          occasionId: slotPlan.occasionId,
          returnTo: 'overview',
          weekOffset: String(slot.weekOffset),
          referenceWeekStartDate: slot.referenceWeekStartDate ?? planningTarget.suppliedReference,
        })
      );
      return;
    }
    planningTarget.setChosenDetailTarget({
      entry: planningTarget.entryContextKey,
      slot,
    });
    planningTarget.setDetailRecipeId(recipeId);
    slotAssignment.setRecoveryDayChooser(null);
  };

  return (
    <RecipesModalsSurface
      isFiltersOpen={search.isFiltersOpen}
      activeFilters={search.activeFilters}
      isDiscoverableOnly={search.isDiscoverableOnly}
      gotoOnly={search.gotoOnly}
      activePreferences={search.activePreferences}
      filterMetadata={search.filterMetadata}
      onApplyFilters={search.applyFilters}
      onCloseFilters={search.handleCloseFilters}
      isTrashOpen={isTrashOpen}
      onCloseTrash={onCloseTrash}
      recoveryDayChooser={slotAssignment.recoveryDayChooser}
      onCloseRecoveryDayChooser={handleCloseRecoveryDayChooser}
      onSelectRecoveryDay={handleSelectRecoveryDay}
      showDayChooserKey={planningTarget.showDayChooser}
      detailTargetKey={planningTarget.detailTargetKey}
      targetReferenceForChooser={planningTarget.targetReferenceForChooser}
      dayChooserWeekOffset={
        planningTarget.visibleTarget?.weekOffset ??
        (planningTarget.validTarget ? planningTarget.targetWeek : 0)
      }
      onCloseDayChooser={() => planningTarget.setShowDayChooser(null)}
      onSelectDayChooser={(slot) => {
        const knownRecipe =
          browse.visibleRecipes.find((r) => r.id === planningTarget.detailRecipeId) ?? null;
        void slotAssignment.handleDayChooserSelect(slot, knownRecipe);
      }}
      nonCookingConfirmation={slotAssignment.nonCookingConfirmation}
      onCloseNonCookingConfirmation={() => slotAssignment.setNonCookingConfirmation(null)}
      onSavedNonCookingReplacement={async (slot) => {
        slotAssignment.router.push(
          `/planner?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate}`
        );
      }}
      onReviewNonCookingSlot={(slot) => slotAssignment.reviewDetailTarget(slot)}
      addOrReplace={slotAssignment.addOrReplace}
      onCloseAddOrReplace={() => slotAssignment.setAddOrReplace(null)}
      onConfirmAddDish={() => void slotAssignment.handleConfirmAddDish()}
      onConfirmReplaceMeal={slotAssignment.handleConfirmReplaceMeal}
      onOpenAddOrReplaceDay={(slot) => slotAssignment.reviewDetailTarget(slot)}
      onReopenDayChooser={() => planningTarget.setShowDayChooser(planningTarget.detailTargetKey)}
      detailRecipeId={planningTarget.detailRecipeId}
      detailSheetPlanningProps={slotAssignment.detailSheetPlanningProps}
      onCloseDetailSheet={slotAssignment.handleDetailSheetClose}
      onRecipeDeleted={search.handleRecipeDeleted}
      onUseForDay={slotAssignment.handleSelectForPlanner}
      pendingRecovery={slotAssignment.pendingRecovery}
      recovery={slotAssignment.recovery}
    />
  );
}
