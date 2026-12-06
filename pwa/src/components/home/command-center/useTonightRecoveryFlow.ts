import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { useRouter } from 'next/navigation';
import { DateOnly } from '@microsoft/kiota-abstractions';
import { buildHostingPlannerReturnUrl } from '@/app/(app)/recipes/experience/recipesSearchHelpers';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import type { AssignmentRecipe, PlannerSlot } from '@/lib/planner/slotAssignment';
import { selectTodayState, useWeekStore, type WeekState } from '@/store/weekStore';
import { upsertSupperDish } from '@/lib/api/planner';
import { decideOccupiedMealPlanning, mealIncludesRecipe } from '@/components/recipes/addOrReplace';
import { headlineDish, mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';
import { displayHostingTitle } from '@/lib/api/hosting';
import { useUiStore } from '@/store/uiStore';
import { t } from '@/locales';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import type { SkipRecoveryBackupIntent } from '@/components/home/SkipRecoveryDialog';
import { executeRecoveryDisposition, runPlannedSearchNavigation } from './recoveryMutations';
import type { QuickFindSelection, RecoveryAction, RecoveryFlowState } from './types';
import { useReplacementSessionController } from './useReplacementSessionController';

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
  const [actionContext, setActionContext] = useState<CalendarContext | null>(null);
  const [actionRecipe, setActionRecipe] = useState<ScheduleRecipeDto | null>(null);
  const actionStatus = useRef<number>(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [recoveryFlow, setRecoveryFlow] = useState<RecoveryFlowState>({ kind: 'closed' });
  const recoverySubmissionRef = useRef(false);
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

  const startAction = useCallback(
    async (kind: 'step1' | 'quick_find') => {
      try {
        const state = useWeekStore.getState();
        const context = state.calendarIsFresh() ? state.calendar! : await state.ensureCalendar();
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
          setRecoveryFlow({
            kind: 'hosting_step1',
            occasionId: today.plan.occasionId,
            status: today.plan.status,
            title: displayHostingTitle(today.plan.title),
            currentDate: context.today,
            currentRecipeId: capturedRecipe?.id ?? null,
            headlineDishName: capturedRecipe?.name ?? null,
            headcount: today.plan.headcount,
            dishes: today.plan.dishes ?? [],
            chosenRecipe: capturedRecipe?.id
              ? {
                  id: String(capturedRecipe.id),
                  name: capturedRecipe.name ?? '',
                  image: capturedRecipe.image ?? null,
                }
              : null,
          });
        } else {
          setRecoveryFlow(kind === 'step1' ? { kind } : { kind, intent: null });
        }
      } catch {
        setRetryStart(() => () => {
          void startAction(kind);
        });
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
        setSearchError(t('home.searchCalendarRetry', 'Could not confirm today’s plan. Try again.'));
        setRetryStart(() => () => void openPlannedSearch());
      } finally {
        recoverySubmissionRef.current = false;
        setRecoveryPending(false);
      }
    },
    [actionContext, actionRecipe, currentRecipe, router, setRetryStart, sync]
  );

  const handleRecoveryAction = useCallback(
    async (action: RecoveryAction) => {
      if (recoverySubmissionRef.current) return;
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
        if (!context) throw new Error("Could not confirm today's date. Try again.");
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
            router,
            setRecoveryFlow,
          });
        }
      } catch (error) {
        console.warn('Recovery action stopped:', error instanceof Error ? error.message : error);
        if (action === 'tomorrow') await sync();
        useUiStore.getState().addToast({
          type: 'error',
          message:
            error instanceof Error
              ? error.message
              : 'This meal could not be moved. Please refresh your plan.',
        });
      } finally {
        recoverySubmissionRef.current = false;
        setRecoveryPending(false);
      }
    },
    [
      actionContext,
      actionRecipe,
      markOrderedIn,
      openPlannedSearch,
      recoveryFlow,
      replacement,
      router,
      sync,
    ]
  );

  const handleQuickFindSelect = useCallback(
    async (recipe: QuickFindSelection | null | undefined) => {
      const quickFindIntent = recoveryFlow.kind === 'quick_find' ? recoveryFlow.intent : null;
      setRecoveryFlow({ kind: 'closed' });
      if (!recipe?.id) return;
      const selectedRecipe: AssignmentRecipe = {
        id: recipe.id,
        name: recipe.name ?? null,
        image: recipe.image ?? '',
      };
      if (quickFindIntent === 'pick_else') {
        const state = useWeekStore.getState();
        const today = selectTodayState(state);
        const todayDate = actionContext?.today ?? state.calendar?.today ?? '';
        const todayDay = state.schedule?.find((d) => String(d.date) === todayDate);
        const occurrenceId = todayDay?.occurrenceId ? String(todayDay.occurrenceId) : null;
        if (today.plan.kind === 'meal' && todayDate) {
          if (mealIncludesRecipe(today.plan, selectedRecipe.id)) {
            setRecoveryFlow({
              kind: 'add_or_replace',
              state: {
                date: todayDate,
                occurrenceId,
                plan: today.plan,
                recipe: selectedRecipe,
                primary: 'add',
                alreadyInMeal: true,
              },
            });
            return;
          }
          const decision = decideOccupiedMealPlanning({
            slot: {
              date: todayDate,
              status: today.status,
              isPast: false,
              preparation: todayDay?.preparation ?? null,
              plan: today.plan,
            },
            recipeId: selectedRecipe.id,
            mealTypes: recipe.mealTypes ?? null,
            origin: 'plannerPick',
            today: todayDate,
          });
          if (decision.kind === 'alreadyInMeal') {
            setRecoveryFlow({
              kind: 'add_or_replace',
              state: {
                date: todayDate,
                occurrenceId,
                plan: today.plan,
                recipe: selectedRecipe,
                primary: 'add',
                alreadyInMeal: true,
              },
            });
            return;
          }
          if (decision.kind === 'choose') {
            setRecoveryFlow({
              kind: 'add_or_replace',
              state: {
                date: todayDate,
                occurrenceId,
                plan: today.plan,
                recipe: selectedRecipe,
                primary: decision.primary,
                alreadyInMeal: false,
              },
            });
            return;
          }
        }
        setRecoveryFlow({
          kind: 'step2',
          intent: 'pick_else',
          pendingRecipe: selectedRecipe,
        });
      } else {
        assignRecipe(selectedRecipe, actionContext ?? undefined);
      }
    },
    [actionContext, assignRecipe, recoveryFlow]
  );

  const handleConfirmAddDish = useCallback(async () => {
    if (recoveryFlow.kind !== 'add_or_replace') return;
    const current = recoveryFlow.state;
    if (current.alreadyInMeal || current.submitting) return;
    if (!current.occurrenceId) {
      setRecoveryFlow({
        kind: 'add_or_replace',
        state: {
          ...current,
          error: t(
            'recipes.addDishFailed',
            'Could not add this dish. Review the selected day in Planner.'
          ),
        },
      });
      return;
    }
    setRecoveryFlow({
      kind: 'add_or_replace',
      state: { ...current, submitting: true, error: null },
    });
    try {
      await upsertSupperDish(current.date, current.recipe.id, {
        occurrenceId: current.occurrenceId,
      });
      await sync();
      setRecoveryFlow({ kind: 'closed' });
    } catch {
      setRecoveryFlow({
        kind: 'add_or_replace',
        state: {
          ...current,
          submitting: false,
          error: t(
            'recipes.addDishFailed',
            'Could not add this dish. Review the selected day in Planner.'
          ),
        },
      });
    }
  }, [recoveryFlow, sync]);

  const handleConfirmReplaceMeal = useCallback(() => {
    if (recoveryFlow.kind !== 'add_or_replace') return;
    const current = recoveryFlow.state;
    if (current.alreadyInMeal || current.submitting) return;
    setRecoveryFlow({
      kind: 'step2',
      intent: 'pick_else',
      pendingRecipe: current.recipe,
    });
  }, [recoveryFlow]);

  const handleOpenAddOrReplaceDay = useCallback(() => {
    setRecoveryFlow({ kind: 'closed' });
    if (!actionContext) {
      router.push('/planner');
      return;
    }
    router.push(
      `/planner?dayIndex=${calendarDayIndex(actionContext)}&weekOffset=0&referenceWeekStartDate=${actionContext.referenceWeekStartDate}`
    );
  }, [actionContext, router]);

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
    showRecovery:
      recoveryFlow.kind === 'step1' ||
      recoveryFlow.kind === 'step2' ||
      recoveryFlow.kind === 'hosting_step1',
    hostingContext,
    hostingChangeDishState,
    hostingFindDateState,
    hostingCancelState,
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
    onSelectQuickFind: handleQuickFindSelect,
    onConfirmAddDish: handleConfirmAddDish,
    onConfirmReplaceMeal: handleConfirmReplaceMeal,
    onOpenAddOrReplaceDay: handleOpenAddOrReplaceDay,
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
