import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { useRouter } from 'next/navigation';
import { saveNonCookingDay } from '@/lib/api/planner';
import type { IngredientContext } from '@/lib/api/recipes';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import { ROUTES } from '@/lib/constants/routes';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { useFamilyStore } from '@/store/familyStore';
import { useGotoStore } from '@/store/gotoStore';
import { selectTodayState, useTodayPlan, useWeekStore, type WeekState } from '@/store/weekStore';
import { headlineDish, notCookingPlan, type SupperPlan } from '@/lib/planner/supperPlan';
import type { GoToItem, ScheduleRecipeDto } from '@/lib/api/generated/models/index';
import type { TakeOutSaveError } from './types';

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
  const takeOutSubmission = useRef(false);
  const [takeOutPending, setTakeOutPending] = useState(false);
  const [takeOutError, setTakeOutError] = useState<TakeOutSaveError | null>(null);
  const [cookedDismissed, setCookedDismissed] = useState(false);

  if (
    takeOutError &&
    (takeOutError.date !== calendar?.today ||
      takeOutError.recipe !== currentRecipe ||
      takeOutError.planKind !== plan.kind)
  ) {
    setTakeOutError(null);
  }

  // ── Family / GOTO settings ────────────────────────────────────────────────
  const bootstrapStatus = useShellBootstrapStore((s) => s.status);
  const {
    loadActiveGoTo,
    activeGoto: bootstrapActiveGoto,
    activeGotoChecked: bootstrapActiveGotoChecked,
  } = useFamilyStore();
  const { status: todayStatus, isLoading: todayLoading } = useTodayPlan();
  const [localActiveGoto, setLocalActiveGoto] = useState<GoToItem | null>(null);
  const [localCheckedActive, setLocalCheckedActive] = useState(false);

  const activeGoto = localCheckedActive ? localActiveGoto : (bootstrapActiveGoto ?? null);
  const hasCheckedActive = localCheckedActive || Boolean(bootstrapActiveGotoChecked);

  const gotoDescription = activeGoto?.description ?? null;
  const gotoRecipeId = activeGoto?.recipeId ?? null;
  const gotoImageUrl = activeGoto?.imageUrl ?? null;
  const gotoStatus = hasCheckedActive ? (activeGoto?.status ?? null) : null;
  const gotoReady = useGotoStore((state) =>
    gotoRecipeId ? state.readyRecipeIds.has(gotoRecipeId) : false
  );
  const needsActiveGoto =
    !todayLoading && todayStatus !== 2 && (plan.kind === 'empty' || plan.kind === 'mystery');

  // ── Mount/bootstrap: reconcile only if shell bootstrap did not populate today ─
  useEffect(() => {
    const liveBootstrapStatus = useShellBootstrapStore.getState().status;
    if (bootstrapStatus === 'loading' || liveBootstrapStatus === 'loading') return;
    const hasCalendar = Boolean(calendar ?? useWeekStore.getState?.()?.calendar);
    if (bootstrapStatus === 'error' || liveBootstrapStatus === 'error' || !hasCalendar) {
      void sync();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrapStatus]);

  // ── Active Go-To read: only when Tonight offers supper choices without a loaded check ─
  useEffect(() => {
    const liveBootstrapStatus = useShellBootstrapStore.getState().status;
    if (bootstrapStatus === 'loading' || liveBootstrapStatus === 'loading') return;
    if (!needsActiveGoto || hasCheckedActive) return;
    let active = true;
    void loadActiveGoTo().then((item) => {
      if (!active) return;
      setLocalActiveGoto(item);
      setLocalCheckedActive(true);
    });
    return () => {
      active = false;
    };
  }, [bootstrapStatus, needsActiveGoto, hasCheckedActive, loadActiveGoTo]);

  // ── SSE-driven transition: recipe_ready event ─────────────────────────────
  // Fires when synthesis completes after this page was already loaded.
  // Re-fetches the active GOTO to transition from pending → ready.
  useEffect(() => {
    if (!gotoReady || activeGoto?.status !== 'pending') return;
    let active = true;
    void loadActiveGoTo().then((item) => {
      if (!active) return;
      setLocalActiveGoto(item);
      setLocalCheckedActive(true);
    });
    return () => {
      active = false;
    };
  }, [activeGoto?.status, gotoRecipeId, gotoReady, loadActiveGoTo]);

  const handleCookMode = (targetRecipeId?: string) => {
    const saved = selectTodayState(useWeekStore.getState());
    const dishes = saved.plan.kind === 'meal' ? saved.plan.dishes : [];
    const targetDish =
      (targetRecipeId ? dishes.find((d) => d.recipe.id === targetRecipeId) : undefined) ??
      dishes.find((d) => !d.preparation) ??
      dishes[0];
    setCookingContext(
      saved.calendar
        ? {
            context: 'assigned',
            supperDate: saved.calendar.today,
            occurrenceId: saved.occurrenceId ?? '',
          }
        : undefined
    );
    setCookingRecipe(targetDish?.recipe ?? currentRecipe);
    setShowCooksMode(true);
  };

  const openTodaySearch = async () => {
    try {
      const context = await useWeekStore.getState().ensureCalendar();
      const params = new URLSearchParams({
        focus: 'search',
        addToDay: String(calendarDayIndex(context)),
        weekOffset: '0',
        referenceWeekStartDate: context.referenceWeekStartDate,
      });
      setRetryStart(null);
      router.push(`/recipes?${params}`);
    } catch {
      // The existing calendar notice retries the same navigation intent.
      setRetryStart(() => () => void openTodaySearch());
    }
  };

  const replaceMysteryWithTakeOut = async () => {
    if (takeOutSubmission.current) return;
    const source = selectTodayState(useWeekStore.getState());
    const sourceDate = source.calendar?.today;
    if (source.plan.kind !== 'mystery') return;
    const sameSource = () => {
      const current = selectTodayState(useWeekStore.getState());
      return current.calendar?.today === sourceDate && current.plan.kind === 'mystery';
    };
    takeOutSubmission.current = true;
    setTakeOutPending(true);
    setTakeOutError(null);
    try {
      const context = await useWeekStore.getState().ensureCalendar();
      if (context.today !== sourceDate || !sameSource()) return;
      const nextPlan = notCookingPlan({ kind: 'order_in', customLabel: null });
      await saveNonCookingDay(context.today, nextPlan.notCooking);
      // The captured date is committed. Do not replace a newer local plan or recipe.
      if (!sameSource()) return;
      useWeekStore.getState().applySlotUpdate({ date: context.today, plan: nextPlan, status: 3 });
    } catch {
      if (sameSource()) {
        // A save may have committed before a later publication failure. Reread
        // rather than claiming rollback or falling back to status-only validation.
        await sync();
        if (sameSource())
          setTakeOutError({
            date: sourceDate,
            recipe: headlineDish(source.plan)?.recipe ?? null,
            planKind: source.plan.kind,
          });
      }
    } finally {
      takeOutSubmission.current = false;
      setTakeOutPending(false);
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
      // B5: No recipe — write status:3 unconditionally via store
      try {
        const state = useWeekStore.getState();
        const context = state.calendarIsFresh() ? state.calendar! : await state.ensureCalendar();
        markOrderedIn(context);
      } catch {
        /* The calendar notice retains the action for retry. */
        useWeekStore.getState().markOrderedIn();
      }
    } else {
      // B6: Recipe exists — open recovery dialog first
      void startAction('step1');
    }
  };

  const handleEditNonCookingPlan = () => {
    router.push(
      `${ROUTES.PLANNER}?weekOffset=0&referenceWeekStartDate=${calendar?.referenceWeekStartDate ?? ''}&planDate=${calendar?.today ?? ''}`
    );
  };

  return {
    showCooksMode,
    cookingContext,
    cookingRecipe,
    cookedDismissed,
    takeOutPending,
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
