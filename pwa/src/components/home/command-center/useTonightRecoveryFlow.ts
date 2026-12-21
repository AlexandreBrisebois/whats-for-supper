import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { useRouter } from 'next/navigation';
import { DateOnly } from '@microsoft/kiota-abstractions';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { selectTodayState, useWeekStore, type WeekState } from '@/store/weekStore';
import { headlineDish, mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';
import { useUiStore } from '@/store/uiStore';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import type { SkipRecoveryBackupIntent } from '@/components/home/SkipRecoveryDialog';
import {
  buildHostingStep1State,
  handleHostingRecoveryAction,
  isHostingRecoveryAction,
  selectHostingOverlayStates,
} from './hostingRecoveryHelpers';
import { executeRecoveryDisposition, runPlannedSearchNavigation } from './recoveryMutations';
import type { RecoveryAction, RecoveryFlowState } from './types';
import { useReplacementSessionController } from './useReplacementSessionController';
import { useTonightQuickFindFlow } from './useTonightQuickFindFlow';

interface UseTonightRecoveryFlowParams {
  router: ReturnType<typeof useRouter>;
  currentRecipe: ScheduleRecipeDto | null;
  assignRecipe: WeekState['assignTonightRecipe'];
  saveRecoveryRecipe: WeekState['saveRecoveryRecipe'];
  markOrderedIn: WeekState['markOrderedIn'];
  sync: WeekState['syncToday'];
  setRetryStart: Dispatch<SetStateAction<(() => void) | null>>;
}

export function useTonightRecoveryFlow({
  router,
  currentRecipe,
  assignRecipe,
  saveRecoveryRecipe,
  markOrderedIn,
  sync,
  setRetryStart,
}: UseTonightRecoveryFlowParams) {
  const { locale } = useLocale();
  const [actionContext, setActionContext] = useState<CalendarContext | null>(null);
  const [actionRecipe, setActionRecipe] = useState<ScheduleRecipeDto | null>(null);
  const actionStatus = useRef<number>(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [recoveryFlow, setRecoveryFlow] = useState<RecoveryFlowState>({ kind: 'closed' });
  const recoverySubmissionRef = useRef(false);
  const openingInFlightRef = useRef(false);
  const openingTokenRef = useRef(0);
  const tomorrowSourceRef = useRef<PlannerSlot | null>(null);
  const [recoveryPending, setRecoveryPending] = useState(false);

  const closeRecoveryFlow = useCallback(() => setRecoveryFlow({ kind: 'closed' }), []);

  const replacement = useReplacementSessionController({
    router,
    saveRecoveryRecipe,
    sync,
    recoverySubmissionRef,
    setRecoveryPending,
    closeRecoveryFlow,
  });

  const quickFind = useTonightQuickFindFlow({
    router,
    actionContext,
    assignRecipe,
    sync,
    recoveryFlow,
    setRecoveryFlow,
  });

  const startAction = useCallback(
    async (kind: 'step1' | 'quick_find') => {
      if (openingInFlightRef.current) return;
      openingInFlightRef.current = true;
      const token = ++openingTokenRef.current;
      try {
        const state = useWeekStore.getState();
        const context = state.calendarIsFresh() ? state.calendar! : await state.ensureCalendar();
        if (token !== openingTokenRef.current) return;
        tomorrowSourceRef.current = null;
        const today = selectTodayState(useWeekStore.getState());
        const capturedRecipe = headlineDish(today.plan)?.recipe ?? null;
        replacement.resetForOpening(kind, context, capturedRecipe);
        setActionContext(context);
        setActionRecipe(capturedRecipe);
        actionStatus.current = today.status;
        setRetryStart(null);
        setSearchError(null);
        if (kind === 'step1' && today.plan.kind === 'hosting') {
          setRecoveryFlow(buildHostingStep1State(today.plan, context, capturedRecipe));
        } else {
          setRecoveryFlow(kind === 'step1' ? { kind } : { kind, intent: null });
        }
      } catch {
        if (token !== openingTokenRef.current) return;
        setRetryStart(() => () => {
          void startAction(kind);
        });
      } finally {
        if (token === openingTokenRef.current) {
          openingInFlightRef.current = false;
        }
      }
    },
    [replacement, setRetryStart]
  );

  const handleSkipTrigger = useCallback(() => {
    void startAction('step1');
  }, [startAction]);

  const openPlannedSearch = useCallback(
    async function openPlannedSearch() {
      if (recoverySubmissionRef.current || !actionContext || !actionRecipe?.id) return;
      recoverySubmissionRef.current = true;
      setRecoveryPending(true);
      setSearchError(null);
      try {
        await runPlannedSearchNavigation({
          actionContext,
          actionRecipe,
          currentRecipe,
          router,
          sync,
          locale,
          onStaleTarget: () => {
            setRecoveryFlow({ kind: 'closed' });
            setActionContext(null);
            setRetryStart(null);
          },
          onSuccess: () => {
            setRetryStart(null);
            setRecoveryFlow({ kind: 'closed' });
          },
        });
      } catch {
        setSearchError(
          t('home.searchCalendarRetry', 'Could not confirm today’s plan. Try again.', locale)
        );
        setRetryStart(() => () => void openPlannedSearch());
      } finally {
        recoverySubmissionRef.current = false;
        setRecoveryPending(false);
      }
    },
    [actionContext, actionRecipe, currentRecipe, locale, router, setRetryStart, sync]
  );

  const handleRecoveryAction = useCallback(
    async (action: RecoveryAction) => {
      if (recoverySubmissionRef.current) return;
      if (isHostingRecoveryAction(action)) {
        handleHostingRecoveryAction({
          action,
          recoveryFlow,
          actionContext,
          router,
          setRecoveryFlow,
        });
        return;
      }
      if (action === 'search') {
        if (recoveryFlow.kind === 'step1') await openPlannedSearch();
        return;
      }
      if (
        recoveryFlow.kind === 'step2' &&
        recoveryFlow.intent === 'pick_else' &&
        (action === 'tomorrow' || action === 'next_week' || action === 'drop')
      ) {
        if (!actionContext || !actionRecipe) return;
        await replacement.startOrContinueReplacement({
          actionContext,
          actionRecipe,
          actionStatus: actionStatus.current,
          pendingRecipe: recoveryFlow.pendingRecipe,
          action,
        });
        return;
      }
      recoverySubmissionRef.current = true;
      setRecoveryPending(true);
      try {
        const context = actionContext;
        if (!context) {
          throw new Error(
            t('home.confirmDateError', "Could not confirm today's date. Try again.", locale)
          );
        }
        const todayStr = context.today;
        const todayDate = DateOnly.parse(todayStr);
        if (!todayDate) return;

        if (action === 'order_in' || action === 'eating_out') {
          const selectedPlan = notCookingPlan({ kind: action, customLabel: null });
          if (!actionRecipe) {
            if (action === 'order_in') {
              markOrderedIn(context);
              useWeekStore
                .getState()
                .applySlotUpdate({ date: todayStr, plan: selectedPlan, status: 3 });
              setRecoveryFlow({ kind: 'closed' });
            }
            return;
          }
          setRecoveryFlow({
            kind: 'step2',
            intent: 'non_cooking',
            plan: selectedPlan,
            pendingRecipe: actionRecipe,
          });
        } else if (action === 'pick_else') {
          setRecoveryFlow({ kind: 'quick_find', intent: 'pick_else' });
        } else {
          await executeRecoveryDisposition({
            action,
            context,
            todayDate,
            actionRecipe,
            recoveryFlow,
            tomorrowSourceRef,
            sync,
            locale,
            setRecoveryFlow,
          });
        }
      } catch (error) {
        console.warn('Recovery action stopped:', error instanceof Error ? error.message : error);
        if (action === 'tomorrow' || action === 'next_week' || action === 'drop') {
          await sync();
        }
        useUiStore.getState().addToast({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : t(
                  'home.moveMealFallbackError',
                  'This meal could not be moved. Please refresh your plan.',
                  locale
                ),
        });
      } finally {
        recoverySubmissionRef.current = false;
        setRecoveryPending(false);
      }
    },
    [
      actionContext,
      actionRecipe,
      locale,
      markOrderedIn,
      openPlannedSearch,
      recoveryFlow,
      replacement,
      router,
      sync,
    ]
  );

  const handleBack = useCallback(() => {
    if (!replacement.hasStartedReplacement() && !recoverySubmissionRef.current) {
      setRecoveryFlow({ kind: 'step1' });
    }
  }, [replacement]);

  const handleCustomPlan = useCallback(
    (customLabel: string) => {
      if (recoverySubmissionRef.current || !actionRecipe) return;
      setRecoveryFlow({
        kind: 'step2',
        intent: 'non_cooking',
        plan: notCookingPlan({ kind: 'custom', customLabel }),
        pendingRecipe: actionRecipe,
      });
    },
    [actionRecipe]
  );

  const backupIntent: SkipRecoveryBackupIntent | null =
    recoveryFlow.kind === 'step2'
      ? recoveryFlow.intent === 'non_cooking'
        ? { kind: 'non_cooking', plan: recoveryFlow.plan }
        : { kind: 'pick_else' }
      : null;

  const recoverySource: PlannerSlot | undefined =
    actionContext && actionRecipe
      ? {
          weekOffset: 0,
          dayIndex: calendarDayIndex(actionContext),
          date: actionContext.today,
          referenceWeekStartDate: actionContext.referenceWeekStartDate,
          plan: mealPlan(actionRecipe),
          recipe: actionRecipe,
        }
      : undefined;

  const onChooseAnotherDay =
    recoveryFlow.kind === 'step2' && recoveryFlow.intent === 'pick_else' && actionContext
      ? () => replacement.chooseAnotherDay(recoveryFlow.pendingRecipe, actionContext)
      : undefined;

  const hostingOverlays = selectHostingOverlayStates(recoveryFlow);

  return {
    showRecovery:
      recoveryFlow.kind === 'step1' ||
      recoveryFlow.kind === 'step2' ||
      recoveryFlow.kind === 'hosting_step1',
    ...hostingOverlays,
    showQuickFind: recoveryFlow.kind === 'quick_find',
    addOrReplaceState: recoveryFlow.kind === 'add_or_replace' ? recoveryFlow.state : null,
    recoveryStep: (recoveryFlow.kind === 'step2' ? 2 : 1) as 1 | 2,
    recoveryPending,
    backupIntent,
    recoverySource,
    searchError,
    actionContext,
    replacementFeedback: replacement.replacementFeedback,
    confirmAbandon: replacement.confirmAbandon,
    dayChooserState: replacement.dayChooserState,
    startAction,
    handleSkipTrigger,
    onRetrySearch: () => void openPlannedSearch(),
    onRetryReplacement: () => void replacement.continueReplacement(),
    onCancelAbandon: replacement.cancelAbandon,
    onAbandon: () => replacement.abandonReplacement(actionContext),
    onReviewPlan: () => replacement.reviewPlan(actionContext),
    onChooseAnotherDay,
    onCloseRecovery: replacement.closeRecovery,
    onBack: handleBack,
    onCustomPlan: handleCustomPlan,
    onAction: handleRecoveryAction,
    onCloseQuickFind: closeRecoveryFlow,
    onSelectQuickFind: quickFind.handleQuickFindSelect,
    onConfirmAddDish: quickFind.handleConfirmAddDish,
    onConfirmReplaceMeal: quickFind.handleConfirmReplaceMeal,
    onOpenAddOrReplaceDay: quickFind.handleOpenAddOrReplaceDay,
    onCloseAddOrReplace: closeRecoveryFlow,
    onCloseHostingOverlay: closeRecoveryFlow,
    onHostingChanged: async () => {
      closeRecoveryFlow();
      await sync();
    },
    onCloseDayChooser: replacement.closeDayChooser,
    onSelectDayChooserSlot: replacement.selectDayChooserSlot,
  };
}
