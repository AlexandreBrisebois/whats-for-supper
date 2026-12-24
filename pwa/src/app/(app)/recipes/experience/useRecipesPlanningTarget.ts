'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { subscribeIngredientProjectionInvalidation } from '@/lib/ingredient-projection-invalidation';
import {
  calendarAnchorIsFresh,
  calendarTime,
  loadCalendarSnapshot,
  type CalendarAnchor,
} from '@/lib/deployment-calendar';
import type { AssignmentRecipe, PlannerSlot } from '@/lib/planner/slotAssignment';
import { isMealFullyPrepared, mealIncludesRecipe } from '@/components/recipes/addOrReplace';
import { resolveDayPlan } from '@/lib/planner/supperPlan';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  readAutomaticCalendarSnapshot,
  resolveTargetSlot,
  type AutomaticCalendarCache,
} from './recipesPlanningTargetResolver';
import { useRecipesUrlPlanningContext } from './useRecipesUrlPlanningContext';

export interface TargetReadState {
  key: string;
  slot?: PlannerSlot;
  error?: string;
  checking?: boolean;
  anchor?: CalendarAnchor;
}

export interface UncertainSlotAssignment {
  key: string;
  slot: PlannerSlot;
  recipe: AssignmentRecipe;
}

export function useRecipesPlanningTarget(searchParams: Pick<URLSearchParams, 'get' | 'has'>) {
  const { locale } = useLocale();
  const urlContext = useRecipesUrlPlanningContext(searchParams);
  const {
    addToDay,
    weekOffset,
    addDishIntent,
    hostingOccasion,
    isHostingAddDish,
    hostingReturnTo,
    hostingOverview,
    setHostingOverview,
    hostingLoadState,
    setHostingLoadState,
    retryHostingOverview,
    hasPlanningTarget,
    entryContext,
    entryContextKey,
    planningCalendar,
    setPlanningCalendar,
    planningCalendarError,
    retryPlanningCalendar,
    targetDay,
    targetWeek,
    suppliedReference,
    validTarget,
    urlPlanningDayLabel,
    openRecipeId,
    sourceGroceryReturn,
    grocerySourceEntry,
    sourcePlanningEntry,
    setSourcePlanningEntry,
    detailRecipeId,
    setDetailRecipeId,
    originalSourceReview,
    handleCardTap,
    handleStackCardTap,
    restoreDetailReturnFocus,
  } = urlContext;

  const [uncertainAssignment, setUncertainAssignment] = useState<UncertainSlotAssignment | null>(
    null
  );
  const [chosenDetailTarget, setChosenDetailTarget] = useState<{
    entry: string;
    slot: PlannerSlot;
  } | null>(null);
  const [targetRead, setTargetRead] = useState<TargetReadState | null>(null);
  const automaticCalendarRead = useRef<AutomaticCalendarCache>(null);

  const readAutomaticCalendar = useCallback(
    () => readAutomaticCalendarSnapshot(automaticCalendarRead),
    []
  );

  const [targetReadAttempt, setTargetReadAttempt] = useState(0);
  const targetReadGeneration = useRef(0);
  const targetSubmissionInFlight = useRef(0);
  const [showDayChooser, setShowDayChooser] = useState<string | null>(null);

  const chosenTarget =
    chosenDetailTarget?.entry === entryContextKey ? chosenDetailTarget.slot : null;
  const detailTargetKeyFor = useCallback(
    (targetSlot: PlannerSlot | null) =>
      JSON.stringify([
        detailRecipeId,
        entryContextKey,
        targetSlot,
        grocerySourceEntry,
        sourcePlanningEntry,
      ]),
    [detailRecipeId, entryContextKey, grocerySourceEntry, sourcePlanningEntry]
  );
  const detailTargetKey = detailTargetKeyFor(chosenTarget);
  const detailContextRef = useRef<string | null>(detailTargetKey);
  useLayoutEffect(() => {
    detailContextRef.current = detailTargetKey;
    return () => {
      detailContextRef.current = null;
    };
  }, [detailTargetKey]);

  const isCurrentDetailContext = useCallback((key: string) => detailContextRef.current === key, []);
  const getTargetReadGeneration = useCallback(() => targetReadGeneration.current, []);
  const bumpTargetReadGeneration = useCallback(() => ++targetReadGeneration.current, []);
  const beginTargetSubmission = useCallback(() => {
    targetSubmissionInFlight.current += 1;
  }, []);
  const endTargetSubmission = useCallback(() => {
    targetSubmissionInFlight.current = Math.max(0, targetSubmissionInFlight.current - 1);
  }, []);

  const assignmentNeedsCheck = uncertainAssignment?.key === detailTargetKey;
  const automaticTarget = !chosenTarget && !hasPlanningTarget;
  const visibleTarget = targetRead?.key === detailTargetKey ? targetRead.slot : undefined;
  const targetReadError = targetRead?.key === detailTargetKey ? targetRead.error : undefined;
  const targetChecking = targetRead?.key === detailTargetKey && Boolean(targetRead.checking);
  const planningDayLabel = visibleTarget
    ? formatSupperPlanDate(visibleTarget.date, locale)
    : urlPlanningDayLabel;
  const targetCompleted =
    !targetChecking && Boolean(visibleTarget && isMealFullyPrepared(visibleTarget));
  const targetVoting = !targetChecking && visibleTarget?.status === 4;
  const targetReview = targetCompleted || targetVoting;
  const targetPlan = visibleTarget ? resolveDayPlan(visibleTarget) : null;
  const identicalTarget = mealIncludesRecipe(targetPlan, detailRecipeId);
  const confirmedPlannedTarget =
    identicalTarget &&
    !targetChecking &&
    !targetReadError &&
    !assignmentNeedsCheck &&
    !targetReview &&
    (visibleTarget?.status === 0 || visibleTarget?.status === 1);
  const targetReferenceForChooser =
    chosenTarget?.referenceWeekStartDate ??
    suppliedReference ??
    planningCalendar?.referenceWeekStartDate;
  const visibleTargetDate = visibleTarget?.date;

  const refreshDetailTarget = useCallback(() => {
    targetReadGeneration.current += 1;
    setTargetRead((current) =>
      current?.key === detailTargetKey
        ? { ...current, checking: true, error: undefined, anchor: undefined }
        : current
    );
    setTargetReadAttempt((attempt) => attempt + 1);
  }, [detailTargetKey, setTargetRead, setTargetReadAttempt]);

  const handleBackgroundInvalidation = useCallback(() => {
    if (targetSubmissionInFlight.current > 0) return;
    refreshDetailTarget();
  }, [refreshDetailTarget]);

  useEffect(() => {
    if (!detailRecipeId || originalSourceReview || assignmentNeedsCheck || !visibleTargetDate)
      return;
    return subscribeIngredientProjectionInvalidation(
      !automaticTarget ? { context: 'proposed', supperDate: visibleTargetDate } : undefined,
      handleBackgroundInvalidation
    );
  }, [
    detailRecipeId,
    originalSourceReview,
    assignmentNeedsCheck,
    automaticTarget,
    visibleTargetDate,
    handleBackgroundInvalidation,
  ]);

  const automaticAnchor =
    automaticTarget && targetRead?.key === detailTargetKey ? targetRead.anchor : undefined;
  useEffect(() => {
    if (!automaticAnchor || assignmentNeedsCheck) return;
    const remaining =
      automaticAnchor.expiresAfterMs - (calendarTime.elapsed() - automaticAnchor.receivedAtElapsed);
    const timer = window.setTimeout(refreshDetailTarget, Math.max(0, Math.ceil(remaining)));
    return () => window.clearTimeout(timer);
  }, [automaticAnchor, assignmentNeedsCheck, refreshDetailTarget]);

  useEffect(() => {
    if (!detailRecipeId || originalSourceReview || isHostingAddDish) return;
    if (targetSubmissionInFlight.current > 0) return;
    let active = true;
    const generation = ++targetReadGeneration.current;
    const key = detailTargetKey;
    const current = () =>
      active && targetReadGeneration.current === generation && detailContextRef.current === key;
    void (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const snapshot = await (automaticTarget ? readAutomaticCalendar() : loadCalendarSnapshot());
        if (!current()) return;
        const { calendar, anchor } = snapshot;
        setPlanningCalendar(calendar);
        const slot = await resolveTargetSlot({
          chosenTarget,
          hasPlanningTarget,
          validTarget,
          targetWeek,
          targetDay,
          suppliedReference,
          referenceWeekStartDate: calendar.referenceWeekStartDate,
          locale,
        });
        if (!current()) return;
        if (automaticTarget && (!calendarAnchorIsFresh(anchor) || slot.date < calendar.today))
          continue;
        setTargetRead({ key, slot, ...(automaticTarget ? { anchor } : {}) });
        return;
      }
      throw new Error(
        t(
          'recipes.checkPlanFailed',
          'Could not confirm this meal. Retry check before saving.',
          locale
        )
      );
    })().catch((error) => {
      if (current())
        setTargetRead((previous) => ({
          key,
          slot: previous?.key === key ? previous.slot : undefined,
          error:
            error instanceof Error
              ? error.message
              : t(
                  'recipes.weekReadFailed',
                  'Could not read this week. Retry before choosing a day.',
                  locale
                ),
        }));
    });
    return () => {
      active = false;
    };
  }, [
    detailRecipeId,
    originalSourceReview,
    detailTargetKey,
    chosenTarget,
    hasPlanningTarget,
    validTarget,
    targetWeek,
    targetDay,
    suppliedReference,
    targetReadAttempt,
    automaticTarget,
    isHostingAddDish,
    locale,
    readAutomaticCalendar,
    setPlanningCalendar,
  ]);

  return {
    addToDay,
    weekOffset,
    addDishIntent,
    hostingOccasion,
    isHostingAddDish,
    hostingReturnTo,
    hostingOverview,
    setHostingOverview,
    hostingLoadState,
    setHostingLoadState,
    retryHostingOverview,
    suppliedReference,
    hasPlanningTarget,
    chosenTarget,
    entryContext,
    entryContextKey,
    planningCalendarError,
    retryPlanningCalendar,
    validTarget,
    targetWeek,
    urlPlanningDayLabel,
    openRecipeId,
    sourceGroceryReturn,
    grocerySourceEntry,
    setSourcePlanningEntry,
    detailRecipeId,
    setDetailRecipeId,
    originalSourceReview,
    handleCardTap,
    handleStackCardTap,
    restoreDetailReturnFocus,
    setChosenDetailTarget,
    targetRead,
    setTargetRead,
    setTargetReadAttempt,
    readAutomaticCalendar,
    showDayChooser,
    setShowDayChooser,
    uncertainAssignment,
    setUncertainAssignment,
    detailTargetKey,
    detailTargetKeyFor,
    isCurrentDetailContext,
    getTargetReadGeneration,
    bumpTargetReadGeneration,
    beginTargetSubmission,
    endTargetSubmission,
    assignmentNeedsCheck,
    automaticTarget,
    visibleTarget,
    targetReadError,
    targetChecking,
    planningDayLabel,
    targetCompleted,
    targetVoting,
    targetReview,
    identicalTarget,
    confirmedPlannedTarget,
    targetReferenceForChooser,
    refreshDetailTarget,
  };
}
