'use client';

import { useCallback, useEffect, useRef } from 'react';
import { displayHostingTitle } from '@/lib/api/hosting';
import type { HostingFindDateRequest } from '@/lib/planner/plannerOverlay';
import { headlineDish, resolveDayPlan } from '@/lib/planner/supperPlan';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';

export function usePlannerDaySlotMove(
  dayUiId: string | undefined,
  onOpenHostingFindDate?: (request: HostingFindDateRequest) => void
) {
  const focusFrame = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    []
  );

  return useCallback(
    (direction: -1 | 1) => {
      if (usePlannerStore.getState().isDragActive) return;
      const weekState = useWeekStore.getState();
      const snapshot = weekState.schedule;
      const from = snapshot.findIndex((item) => item._uiId === dayUiId);
      const to = from + direction;
      const fromDay = snapshot[from];
      const toDay = snapshot[to];
      const fromPlan = fromDay ? (fromDay.plan ?? resolveDayPlan(fromDay)) : null;
      const toPlan = toDay ? (toDay.plan ?? resolveDayPlan(toDay)) : null;
      const today = weekState.calendar?.today ?? null;
      if (from < 0 || to < 0 || to >= snapshot.length || !toDay) return;
      // Hosting days are never drop targets for meals or other hosting occasions.
      if (toPlan?.kind === 'hosting') return;
      if (fromPlan?.kind === 'hosting') {
        if (
          !fromDay?.date ||
          !toDay.date ||
          (today && ((fromDay.date && fromDay.date < today) || toDay.date < today))
        ) {
          return;
        }
        onOpenHostingFindDate?.({
          occasionId: fromPlan.occasionId,
          occasionTitle: displayHostingTitle(fromPlan.title),
          currentDate: fromDay.date,
          targetDate: toDay.date,
        });
        return;
      }
      if (fromPlan?.kind !== 'meal' || !headlineDish(fromPlan)?.recipe?.id) return;
      const focusOwner = document.activeElement;
      weekState.reorderLocally(from, to, snapshot);
      weekState.commitMove(from, to, snapshot);
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
      focusFrame.current = requestAnimationFrame(() => {
        focusFrame.current = null;
        // A removed source handle leaves focus on body. Otherwise a newer focus
        // choice belongs to the user and must not be overridden by this move.
        if (
          document.activeElement !== focusOwner &&
          (focusOwner?.isConnected || document.activeElement !== document.body)
        )
          return;
        document
          .querySelector<HTMLElement>(
            `[data-testid="day-card-${to}"] [data-testid="planner-drag-handle"]`
          )
          ?.focus();
      });
    },
    [dayUiId, onOpenHostingFindDate]
  );
}
