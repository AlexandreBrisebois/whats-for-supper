import { useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { useRouter } from 'next/navigation';
import type { IngredientContext } from '@/lib/api/recipes';
import type { CalendarContext } from '@/lib/deployment-calendar';
import { selectTodayState, useWeekStore, type WeekState } from '@/store/weekStore';
import { headlineDish, type SupperPlan } from '@/lib/planner/supperPlan';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import { buildPlannerEditUrl, buildTodaySearchUrl, selectCookModeTarget } from './homeNavigation';
import { useActiveGotoSync } from './useActiveGotoSync';
import { useMysteryTakeOutAction } from './useMysteryTakeOutAction';

interface UseHomeTonightActionsParams {
  router: ReturnType<typeof useRouter>;
  calendar: CalendarContext | null | undefined;
  plan: SupperPlan;
  assignRecipe: WeekState['assignTonightRecipe'];
  markOrderedIn: WeekState['markOrderedIn'];
  sync: WeekState['syncToday'];
  startAction: (kind: 'step1' | 'quick_find') => Promise<void>;
  setRetryStart: Dispatch<SetStateAction<(() => void) | null>>;
}

/** Coordinates Tonight's action handlers, cook mode state, GOTO sync, and mystery take-out. */
export function useHomeTonightActions({
  router,
  calendar,
  plan,
  assignRecipe,
  markOrderedIn,
  sync,
  startAction,
  setRetryStart,
}: UseHomeTonightActionsParams) {
  const currentRecipe = headlineDish(plan)?.recipe ?? null;
  const isMysteryNight = plan.kind === 'mystery';

  // ── UI-only state (not domain state) ──────────────────────────────────────
  const [showCooksMode, setShowCooksMode] = useState(false);
  const [cookingContext, setCookingContext] = useState<IngredientContext>();
  const [cookingRecipe, setCookingRecipe] = useState<ScheduleRecipeDto | null>(null);
  const [cookedDismissed, setCookedDismissed] = useState(false);
  const [emptyTakeOutPending, setEmptyTakeOutPending] = useState(false);
  const actionInFlightRef = useRef(false);

  const { hasCheckedActive, gotoDescription, gotoRecipeId, gotoImageUrl, gotoStatus } =
    useActiveGotoSync({ calendar, plan, sync });

  const { takeOutPending, takeOutError, replaceMysteryWithTakeOut } = useMysteryTakeOutAction({
    calendar,
    plan,
    currentRecipe,
    sync,
  });

  const handleCookMode = (targetRecipeId?: string) => {
    const storeState = useWeekStore.getState();
    const saved = selectTodayState(storeState);
    if (saved.calendar && saved.occurrenceId) {
      setCookingContext({
        context: 'assigned',
        supperDate: saved.calendar.today,
        occurrenceId: saved.occurrenceId,
      });
    } else {
      setCookingContext(undefined);
      if (saved.calendar && typeof storeState.syncToday === 'function') {
        void storeState.syncToday({ silent: true });
      }
    }
    setCookingRecipe(selectCookModeTarget(saved.plan, currentRecipe, targetRecipeId));
    setShowCooksMode(true);
  };

  const openTodaySearch = async () => {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    try {
      const context = await useWeekStore.getState().ensureCalendar();
      setRetryStart(null);
      router.push(buildTodaySearchUrl(context));
    } catch {
      // The existing calendar notice retries the same navigation intent.
      setRetryStart(() => () => void openTodaySearch());
    } finally {
      actionInFlightRef.current = false;
    }
  };

  const handleConfirmGoto = () => {
    if (gotoRecipeId) {
      assignRecipe({
        id: gotoRecipeId,
        name: gotoDescription || null,
        image: gotoImageUrl || '',
      });
    } else {
      void startAction('quick_find');
    }
  };

  const handleDiscover = () => {
    if (isMysteryNight) {
      void startAction('quick_find');
      return;
    }
    void openTodaySearch();
  };

  const handleOrderIn = async () => {
    if (isMysteryNight) {
      await replaceMysteryWithTakeOut();
      return;
    }
    if (!currentRecipe) {
      if (actionInFlightRef.current) return;
      actionInFlightRef.current = true;
      setEmptyTakeOutPending(true);
      // B5: No recipe — write status:3 unconditionally via store
      try {
        const state = useWeekStore.getState();
        const context = state.calendarIsFresh() ? state.calendar! : await state.ensureCalendar();
        setRetryStart(null);
        await markOrderedIn(context);
      } catch {
        /* The calendar notice retains the action for retry. */
        setRetryStart(() => () => void handleOrderIn());
      } finally {
        actionInFlightRef.current = false;
        setEmptyTakeOutPending(false);
      }
    } else {
      // B6: Recipe exists — open recovery dialog first
      void startAction('step1');
    }
  };

  const handleEditNonCookingPlan = () => {
    router.push(buildPlannerEditUrl(calendar));
  };

  return {
    showCooksMode,
    cookingContext,
    cookingRecipe,
    cookedDismissed,
    takeOutPending: takeOutPending || emptyTakeOutPending,
    takeOutError,
    hasCheckedActive,
    gotoDescription,
    gotoRecipeId,
    gotoImageUrl,
    gotoStatus,
    handleCookMode,
    closeCooksMode: () => setShowCooksMode(false),
    dismissCookedCelebration: () => setCookedDismissed(true),
    replaceMysteryWithTakeOut,
    handleConfirmGoto,
    handleDiscover,
    handleOrderIn,
    handleEditNonCookingPlan,
  };
}
