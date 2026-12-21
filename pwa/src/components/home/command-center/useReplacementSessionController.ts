import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { useRouter } from 'next/navigation';
import { buildHostingPlannerReturnUrl } from '@/app/(app)/recipes/experience/recipesSearchHelpers';
import { getSchedule } from '@/lib/api/planner';
import { headlineDish, mealPlan, resolveDayPlan, type SupperPlan } from '@/lib/planner/supperPlan';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import {
  disposeReplacementOriginal,
  getPlannerSlot,
  type AssignmentRecipe,
  type PlannerSlot,
} from '@/lib/planner/slotAssignment';
import {
  continueReplacementSession,
  createReplacementSession,
  type ReplacementAction,
  type ReplacementFeedback,
  type ReplacementSession,
} from '@/lib/planner/replacementSession';
import { rememberPlanningResult } from '@/lib/planner/planningResult';
import { useWeekStore } from '@/store/weekStore';
import { useUiStore } from '@/store/uiStore';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { ROUTES } from '@/lib/constants/routes';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import { needsAbandonConfirm, type DayChooserState } from './types';

interface UseReplacementSessionControllerParams {
  router: ReturnType<typeof useRouter>;
  saveRecoveryRecipe: (
    recipe: { id: string; name: string | null; image: string },
    capturedCalendar: CalendarContext
  ) => Promise<void>;
  sync: () => Promise<void>;
  recoverySubmissionRef: MutableRefObject<boolean>;
  setRecoveryPending: (pending: boolean) => void;
  closeRecoveryFlow: () => void;
}

export function useReplacementSessionController({
  router,
  saveRecoveryRecipe,
  sync,
  recoverySubmissionRef,
  setRecoveryPending,
  closeRecoveryFlow,
}: UseReplacementSessionControllerParams) {
  const { locale } = useLocale();
  const openingSlot = useRef<Promise<PlannerSlot | null> | null>(null);
  const replacementSession = useRef<(ReplacementSession & { context: CalendarContext }) | null>(
    null
  );
  const [replacementFeedback, setReplacementFeedback] = useState<ReplacementFeedback | null>(null);
  const reviewOnAbandon = useRef(false);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [dayChooserState, setDayChooserState] = useState<DayChooserState | null>(null);

  useEffect(
    () => () => {
      replacementSession.current = null;
    },
    []
  );

  const resetForOpening = useCallback(
    (
      kind: 'step1' | 'quick_find',
      context: CalendarContext,
      capturedRecipe: ScheduleRecipeDto | null
    ) => {
      replacementSession.current = null;
      setReplacementFeedback(null);
      openingSlot.current =
        kind === 'step1' && capturedRecipe?.id
          ? getPlannerSlot(0, calendarDayIndex(context), context.referenceWeekStartDate).catch(
              () => null
            )
          : null;
    },
    []
  );

  const continueReplacement = useCallback(async () => {
    const session = replacementSession.current;
    if (!session || recoverySubmissionRef.current) return;
    recoverySubmissionRef.current = true;
    setRecoveryPending(true);
    const active = () => replacementSession.current === session;
    const { context, recipe, slot } = session;
    const read = async () => {
      const snapshot = await getSchedule(slot.weekOffset, slot.referenceWeekStartDate, true);
      const day = snapshot?.days?.find((entry) => entry.date === slot.date);
      if (!day) throw new Error('Plan refresh failed');
      return day;
    };
    const observed = (day: Awaited<ReturnType<typeof read>>) => {
      useWeekStore.getState().applySlotUpdate({
        date: slot.date,
        plan: resolveDayPlan(day),
        status: day.status ?? 0,
        occurrenceId: day.occurrenceId ?? null,
      });
    };
    try {
      const ready = await continueReplacementSession(session, {
        active,
        read,
        observed,
        feedback: setReplacementFeedback,
        dispose: async () => {
          if (session.action === 'drop') {
            const original = await openingSlot.current;
            if (!active()) throw new Error('Recovery closed.');
            const originalRecipeId = original
              ? headlineDish(resolveDayPlan(original))?.recipe.id
              : undefined;
            const slotRecipeId = headlineDish(resolveDayPlan(slot))?.recipe.id;
            if (
              !original?.removalToken ||
              originalRecipeId !== slotRecipeId ||
              original.status !== slot.status
            )
              throw Object.assign(
                new Error(
                  t(
                    'home.originalSupperChanged',
                    'The original supper changed. Review your plan.',
                    locale
                  )
                ),
                {
                  responseStatusCode: 409,
                }
              );
            slot.removalToken = original.removalToken;
          }
          return disposeReplacementOriginal(slot, session.action);
        },
        save: () => saveRecoveryRecipe(recipe, context),
      });
      if (!ready || !active()) return;
      if (session.saveReconciled)
        useUiStore.getState().addToast({
          type: 'error',
          message: t(
            'planning.replacement.reconciled',
            'Your new meal is saved. Some plan updates could not be confirmed. Refresh your plan if needed.',
            locale
          ),
        });
      const day = await read();
      if (!active()) return;
      observed(day);
      if (
        !useWeekStore.getState().weekStartDate ||
        useWeekStore.getState().weekStartDate === context.currentWeekStartDate
      )
        await useWeekStore.getState().init(0, context.referenceWeekStartDate);
      if (!active()) return;
      rememberPlanningResult({
        weekOffset: slot.weekOffset,
        dayIndex: slot.dayIndex,
        referenceWeekStartDate: context.referenceWeekStartDate,
        date: slot.date,
        recipeId: recipe.id,
        recipeName: recipe.name ?? '',
        original: session.disposition,
      });
      closeRecoveryFlow();
      setReplacementFeedback(null);
      replacementSession.current = null;
      void sync();
      router.push(
        `${ROUTES.PLANNER}?success=1&dayIndex=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${context.referenceWeekStartDate}`
      );
    } catch {
      if (active())
        setReplacementFeedback({
          phase: 'refresh',
          original: session.disposition,
          message: t(
            'planning.replacement.refresh',
            'Your new meal is saved, but your plan could not refresh.',
            locale
          ),
          recipeName: recipe.name,
        });
    } finally {
      if (active() || replacementSession.current === null) {
        recoverySubmissionRef.current = false;
        setRecoveryPending(false);
      }
    }
  }, [
    closeRecoveryFlow,
    locale,
    recoverySubmissionRef,
    router,
    saveRecoveryRecipe,
    setRecoveryPending,
    sync,
  ]);

  const startOrContinueReplacement = useCallback(
    async (params: {
      actionContext: CalendarContext;
      actionRecipe: ScheduleRecipeDto;
      actionStatus: number;
      pendingRecipe: AssignmentRecipe;
      action: ReplacementAction;
    }) => {
      const { actionContext, actionRecipe, actionStatus, pendingRecipe, action } = params;
      replacementSession.current ??= {
        ...createReplacementSession(
          {
            weekOffset: 0,
            dayIndex: calendarDayIndex(actionContext),
            date: actionContext.today,
            referenceWeekStartDate: actionContext.referenceWeekStartDate,
            plan: mealPlan(actionRecipe),
            recipe: actionRecipe,
            status: actionStatus,
          },
          pendingRecipe,
          action
        ),
        context: actionContext,
      };
      await continueReplacement();
    },
    [continueReplacement]
  );

  const closeRecovery = useCallback(() => {
    reviewOnAbandon.current = false;
    if (recoverySubmissionRef.current) return;
    if (replacementSession.current?.saved) {
      replacementSession.current = null;
      setReplacementFeedback(null);
      void sync();
    }
    if (needsAbandonConfirm(replacementSession.current)) {
      setConfirmAbandon(true);
      return;
    }
    replacementSession.current = null;
    setReplacementFeedback(null);
    closeRecoveryFlow();
  }, [closeRecoveryFlow, recoverySubmissionRef, sync]);

  const abandonReplacement = useCallback(
    (actionContext: CalendarContext | null) => {
      replacementSession.current = null;
      setConfirmAbandon(false);
      setReplacementFeedback(null);
      closeRecoveryFlow();
      void sync();
      if (reviewOnAbandon.current) {
        const dayIndexParam = actionContext ? `dayIndex=${calendarDayIndex(actionContext)}&` : '';
        router.push(
          `${ROUTES.PLANNER}?${dayIndexParam}weekOffset=0&referenceWeekStartDate=${actionContext?.referenceWeekStartDate ?? ''}`
        );
      }
      reviewOnAbandon.current = false;
    },
    [closeRecoveryFlow, router, sync]
  );

  const cancelAbandon = useCallback(() => {
    reviewOnAbandon.current = false;
    setConfirmAbandon(false);
  }, []);

  const reviewPlan = useCallback(
    (actionContext: CalendarContext | null) => {
      if (needsAbandonConfirm(replacementSession.current)) {
        reviewOnAbandon.current = true;
        setConfirmAbandon(true);
        return;
      }
      const dayIndexParam = actionContext ? `dayIndex=${calendarDayIndex(actionContext)}&` : '';
      const refParam = actionContext?.referenceWeekStartDate ?? '';
      replacementSession.current = null;
      setReplacementFeedback(null);
      closeRecoveryFlow();
      router.push(
        `${ROUTES.PLANNER}?${dayIndexParam}weekOffset=0&referenceWeekStartDate=${refParam}`
      );
    },
    [closeRecoveryFlow, router]
  );

  const chooseAnotherDay = useCallback(
    (pendingRecipe: AssignmentRecipe, actionContext: CalendarContext) => {
      const retained: AssignmentRecipe = {
        id: pendingRecipe.id,
        name: pendingRecipe.name ?? null,
        image: pendingRecipe.image ?? '',
      };
      const reference = actionContext.referenceWeekStartDate;
      replacementSession.current = null;
      setReplacementFeedback(null);
      setConfirmAbandon(false);
      closeRecoveryFlow();
      setDayChooserState({ recipe: retained, reference });
    },
    [closeRecoveryFlow]
  );

  const hasStartedReplacement = useCallback(() => replacementSession.current !== null, []);

  const closeDayChooser = useCallback(() => setDayChooserState(null), []);

  const selectDayChooserSlot = useCallback(
    (slot: {
      dayIndex: number;
      weekOffset: number;
      referenceWeekStartDate?: string;
      plan?: SupperPlan;
    }) => {
      if (!dayChooserState) return;
      const recipeId = dayChooserState.recipe.id;
      const fallbackReference = dayChooserState.reference;
      setDayChooserState(null);
      if (slot.plan?.kind === 'hosting' && slot.plan.status === 'open') {
        router.push(
          buildHostingPlannerReturnUrl({
            occasionId: slot.plan.occasionId,
            returnTo: 'overview',
            weekOffset: String(slot.weekOffset),
            referenceWeekStartDate: slot.referenceWeekStartDate ?? fallbackReference,
          })
        );
        return;
      }
      router.push(
        `/recipes?open=${encodeURIComponent(recipeId)}&addToDay=${slot.dayIndex}&weekOffset=${slot.weekOffset}&referenceWeekStartDate=${slot.referenceWeekStartDate ?? fallbackReference}`
      );
    },
    [dayChooserState, router]
  );

  return {
    replacementFeedback,
    confirmAbandon,
    dayChooserState,
    resetForOpening,
    continueReplacement,
    startOrContinueReplacement,
    closeRecovery,
    abandonReplacement,
    cancelAbandon,
    reviewPlan,
    chooseAnotherDay,
    hasStartedReplacement,
    closeDayChooser,
    selectDayChooserSlot,
  };
}
