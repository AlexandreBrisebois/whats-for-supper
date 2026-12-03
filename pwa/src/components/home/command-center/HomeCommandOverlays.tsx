'use client';

import dynamic from 'next/dynamic';
import { AnimatePresence } from 'framer-motion';
import type {
  ReplacementFeedback,
  SkipRecoveryBackupIntent,
} from '@/components/home/SkipRecoveryDialog';
import type { IngredientContext } from '@/lib/api/recipes';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import type { DayChooserState, QuickFindSelection, RecoveryAction } from './types';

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

interface HomeCommandOverlaysProps {
  showCooksMode: boolean;
  cookingContext: IngredientContext | undefined;
  cookingRecipe: ScheduleRecipeDto | null;
  onCloseCooksMode: () => void;
  showRecovery: boolean;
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
          onAction={onAction}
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
          onClose={onCloseDayChooser}
          onSelect={onSelectDayChooserSlot}
        />
      )}
    </>
  );
}
