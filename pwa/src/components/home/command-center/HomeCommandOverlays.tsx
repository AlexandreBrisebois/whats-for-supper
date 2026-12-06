'use client';

import dynamic from 'next/dynamic';
import { AnimatePresence } from 'framer-motion';
import { HostingCancelConfirmDialog } from '@/components/hosting/HostingCancelConfirmDialog';
import { HostingChangeDishSheet } from '@/components/hosting/HostingChangeDishSheet';
import type { HostingOverviewDto } from '@/lib/api/hosting';
import type {
  ReplacementFeedback,
  SkipRecoveryBackupIntent,
} from '@/components/home/SkipRecoveryDialog';
import type { IngredientContext } from '@/lib/api/recipes';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import { formatMealDishLine } from '@/components/recipes/addOrReplace';
import { headlineDish, type SupperDish } from '@/lib/planner/supperPlan';
import type {
  DayChooserState,
  QuickFindSelection,
  RecoveryAction,
  TonightAddOrReplaceState,
} from './types';

const AddOrReplaceSheet = dynamic(
  () => import('@/components/recipes/AddOrReplaceSheet').then((mod) => mod.AddOrReplaceSheet),
  { ssr: false }
);

const CooksMode = dynamic(
  () => import('@/components/planner/CooksMode').then((mod) => mod.CooksMode),
  { ssr: false }
);
const SkipRecoveryDialog = dynamic(
  () => import('@/components/home/SkipRecoveryDialog').then((mod) => mod.SkipRecoveryDialog),
  { ssr: false }
);
const QuickFindModal = dynamic(
  () => import('@/components/planner/QuickFindModal').then((mod) => mod.QuickFindModal),
  { ssr: false }
);
const PlanningDayChooser = dynamic(
  () => import('@/components/recipes/PlanningDayChooser').then((mod) => mod.PlanningDayChooser),
  { ssr: false }
);
const HostingFindDateSheet = dynamic(
  () => import('@/components/hosting/HostingFindDateSheet').then((mod) => mod.HostingFindDateSheet),
  { ssr: false }
);

interface HomeCommandOverlaysProps {
  showCooksMode: boolean;
  cookingContext: IngredientContext | undefined;
  cookingRecipe: ScheduleRecipeDto | null;
  onCloseCooksMode: () => void;
  showRecovery: boolean;
  hostingContext?: {
    occasionId: string;
    status?: 'open' | 'chosen';
    title: string;
    headlineDishName?: string | null;
    dishCount?: number;
  } | null;
  hostingChangeDishState?: {
    occasionId: string;
    occasionTitle: string;
    currentRecipeId: string | null;
  } | null;
  hostingFindDateState?: {
    occasionId: string;
    occasionTitle: string;
    currentDate: string;
    referenceWeekStartDate: string;
  } | null;
  hostingCancelState?: {
    occasionId: string;
    status: 'open' | 'chosen';
    title: string;
    currentDate: string;
    headcount: number;
    dishes: SupperDish[];
    chosenRecipe: { id: string; name: string; image: string | null } | null;
  } | null;
  onCloseHostingOverlay?: () => void;
  onHostingChanged?: () => Promise<void> | void;
  recoveryPending: boolean;
  recoveryStep: 1 | 2;
  backupIntent: SkipRecoveryBackupIntent | null;
  recoverySource: PlannerSlot | undefined;
  replacementFeedback: ReplacementFeedback | null;
  searchError: string | null;
  onRetrySearch: () => void;
  onRetryReplacement: () => void;
  confirmAbandon: boolean;
  onCancelAbandon: () => void;
  onAbandon: () => void;
  onReviewPlan: () => void;
  onChooseAnotherDay: (() => void) | undefined;
  onCloseRecovery: () => void;
  onBack: () => void;
  onCustomPlan: (customLabel: string) => void;
  onAction: (action: RecoveryAction) => void;
  showQuickFind: boolean;
  actionContext: CalendarContext | null;
  onCloseQuickFind: () => void;
  onSelectQuickFind: (recipe: QuickFindSelection | null | undefined) => void;
  addOrReplaceState?: TonightAddOrReplaceState | null;
  onConfirmAddDish?: () => void;
  onConfirmReplaceMeal?: () => void;
  onOpenAddOrReplaceDay?: () => void;
  onCloseAddOrReplace?: () => void;
  dayChooserState: DayChooserState | null;
  onCloseDayChooser: () => void;
  onSelectDayChooserSlot: (slot: {
    dayIndex: number;
    weekOffset: number;
    referenceWeekStartDate?: string;
  }) => void;
}

export function HomeCommandOverlays({
  showCooksMode,
  cookingContext,
  cookingRecipe,
  onCloseCooksMode,
  showRecovery,
  hostingContext = null,
  hostingChangeDishState = null,
  hostingFindDateState = null,
  hostingCancelState = null,
  onCloseHostingOverlay,
  onHostingChanged,
  recoveryPending,
  recoveryStep,
  backupIntent,
  recoverySource,
  replacementFeedback,
  searchError,
  onRetrySearch,
  onRetryReplacement,
  confirmAbandon,
  onCancelAbandon,
  onAbandon,
  onReviewPlan,
  onChooseAnotherDay,
  onCloseRecovery,
  onBack,
  onCustomPlan,
  onAction,
  showQuickFind,
  actionContext,
  onCloseQuickFind,
  onSelectQuickFind,
  addOrReplaceState,
  onConfirmAddDish,
  onConfirmReplaceMeal,
  onOpenAddOrReplaceDay,
  onCloseAddOrReplace,
  dayChooserState,
  onCloseDayChooser,
  onSelectDayChooserSlot,
}: HomeCommandOverlaysProps) {
  return (
    <>
      <AnimatePresence>
        {showCooksMode && cookingRecipe && cookingRecipe.id && (
          <CooksMode
            ingredientContext={cookingContext}
            recipe={{
              id: cookingRecipe.id,
              name: cookingRecipe.name || null,
              image: cookingRecipe.image || '',
            }}
            onClose={onCloseCooksMode}
          />
        )}
      </AnimatePresence>

      {showRecovery && (
        <SkipRecoveryDialog
          pending={recoveryPending}
          isOpen={showRecovery}
          step={recoveryStep}
          canGoBack={true}
          backupIntent={backupIntent}
          source={recoverySource}
          replacement={replacementFeedback}
          searchError={searchError}
          onRetrySearch={onRetrySearch}
          onRetryReplacement={onRetryReplacement}
          confirmAbandon={confirmAbandon}
          onCancelAbandon={onCancelAbandon}
          onAbandon={onAbandon}
          onReviewPlan={onReviewPlan}
          onChooseAnotherDay={onChooseAnotherDay}
          onClose={onCloseRecovery}
          onBack={onBack}
          onCustomPlan={onCustomPlan}
          hosting={hostingContext}
          onAction={onAction}
        />
      )}

      {hostingChangeDishState && (
        <HostingChangeDishSheet
          occasionId={hostingChangeDishState.occasionId}
          occasionTitle={hostingChangeDishState.occasionTitle}
          currentRecipeId={hostingChangeDishState.currentRecipeId}
          testIdPrefix="home-hosting-change-dish"
          zIndexClass="z-[100]"
          onClose={() => onCloseHostingOverlay?.()}
          onChanged={() => void onHostingChanged?.()}
        />
      )}

      {hostingFindDateState && (
        <HostingFindDateSheet
          isOpen
          occasionId={hostingFindDateState.occasionId}
          occasionTitle={hostingFindDateState.occasionTitle}
          currentDate={hostingFindDateState.currentDate}
          weekOffset={0}
          referenceWeekStartDate={hostingFindDateState.referenceWeekStartDate}
          onClose={() => onCloseHostingOverlay?.()}
          onMoved={() => void onHostingChanged?.()}
        />
      )}

      {hostingCancelState && (
        <HostingCancelConfirmDialog
          isOpen
          dishes={hostingCancelState.dishes}
          overview={{
            id: hostingCancelState.occasionId,
            title: hostingCancelState.title,
            status: hostingCancelState.status,
            supperDate:
              hostingCancelState.currentDate as unknown as HostingOverviewDto['supperDate'],
            chosenRecipeId: hostingCancelState.chosenRecipe?.id ?? null,
            shortlist: hostingCancelState.chosenRecipe
              ? [
                  {
                    recipeId: hostingCancelState.chosenRecipe.id,
                    title: hostingCancelState.chosenRecipe.name,
                    heroUrl: hostingCancelState.chosenRecipe.image ?? null,
                    ingredientLines: [],
                    voteCount: 0,
                  },
                ]
              : [],
            tally: [],
            myVotes: {},
            participants: [],
            headcount: hostingCancelState.headcount,
            portions: hostingCancelState.headcount,
            version: 1,
            canShare: false,
          }}
          onClose={() => onCloseHostingOverlay?.()}
          onCancelled={() => void onHostingChanged?.()}
        />
      )}

      <AnimatePresence>
        {showQuickFind && (
          <QuickFindModal
            onClose={onCloseQuickFind}
            onSelect={onSelectQuickFind}
            dayIndex={actionContext ? calendarDayIndex(actionContext) : null}
            referenceWeekStartDate={actionContext?.referenceWeekStartDate}
          />
        )}
      </AnimatePresence>

      {dayChooserState && (
        <PlanningDayChooser
          reference={dayChooserState.reference}
          weekOffset={0}
          selectedRecipeId={dayChooserState.recipe.id}
          onClose={onCloseDayChooser}
          onSelect={onSelectDayChooserSlot}
        />
      )}

      {addOrReplaceState && (
        <AddOrReplaceSheet
          date={addOrReplaceState.date}
          recipeName={addOrReplaceState.recipe.name ?? ''}
          recipeImage={addOrReplaceState.recipe.image}
          mealSummary={formatMealDishLine(addOrReplaceState.plan)}
          mealImage={headlineDish(addOrReplaceState.plan)?.recipe.image}
          primary={addOrReplaceState.primary}
          canReplace={addOrReplaceState.plan?.kind !== 'hosting'}
          alreadyInMeal={addOrReplaceState.alreadyInMeal}
          submitting={addOrReplaceState.submitting}
          error={addOrReplaceState.error}
          onAdd={() => onConfirmAddDish?.()}
          onReplace={() => onConfirmReplaceMeal?.()}
          onOpenDay={() => onOpenAddOrReplaceDay?.()}
          onClose={() => onCloseAddOrReplace?.()}
        />
      )}
    </>
  );
}
