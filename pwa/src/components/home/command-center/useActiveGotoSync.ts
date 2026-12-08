import { useEffect, useState } from 'react';
import type { CalendarContext } from '@/lib/deployment-calendar';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import type { GoToItem } from '@/lib/api/generated/models/index';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { useFamilyStore } from '@/store/familyStore';
import { useGotoStore } from '@/store/gotoStore';
import { useTodayPlan, useWeekStore, type WeekState } from '@/store/weekStore';

interface UseActiveGotoSyncParams {
  calendar: CalendarContext | null | undefined;
  plan: SupperPlan;
  sync: WeekState['syncToday'];
}

/** Synchronizes bootstrap today state, active GOTO loading, and SSE `recipe_ready` updates. */
export function useActiveGotoSync({ calendar, plan, sync }: UseActiveGotoSyncParams) {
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
  const gotoStatus = activeGoto?.status ?? null;
  const gotoReady = useGotoStore((state) =>
    gotoRecipeId ? state.readyRecipeIds.has(gotoRecipeId) : false
  );
  const needsActiveGoto =
    !todayLoading && todayStatus !== 2 && (plan.kind === 'empty' || plan.kind === 'mystery');

  // Reconcile only if shell bootstrap did not populate today.
  useEffect(() => {
    const liveBootstrapStatus = useShellBootstrapStore.getState().status;
    if (bootstrapStatus === 'loading' || liveBootstrapStatus === 'loading') return;
    const hasCalendar = Boolean(calendar ?? useWeekStore.getState?.()?.calendar);
    if (bootstrapStatus === 'error' || liveBootstrapStatus === 'error' || !hasCalendar) {
      void sync();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bootstrapStatus]);

  // Active Go-To read: only when Tonight offers supper choices without a loaded check.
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

  // SSE-driven transition: recipe_ready event re-fetches active GOTO from pending → ready.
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

  return {
    hasCheckedActive,
    gotoDescription,
    gotoRecipeId,
    gotoImageUrl,
    gotoStatus,
  };
}
